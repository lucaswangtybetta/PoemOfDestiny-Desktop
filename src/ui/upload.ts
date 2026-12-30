import { callAppTool, type AppRpcClient } from './app-rpc';
import type { BootstrapData } from './app-model';

// 面板导入分块与底层 RPC 的透明分片用途不同。文件可跨多次 RPC 暂存，最终动作只提交 uploadId。
export const UPLOAD_CHUNK_SIZE = 64 * 1024;
export const UPLOAD_CHUNK_CONCURRENCY = 4;
export const MAX_UPLOAD_TOTAL_BYTES = 384 * 1024 * 1024;
export const CHAT_HISTORY_IMPORT_TIMEOUT_MS = 600_000;

function computeUtf8ByteLengthZeroCopy(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
        continue;
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function normalizeAppToolTimeout(timeout?: number): { timeout: number } | undefined {
  return typeof timeout === 'number' && Number.isFinite(timeout) && timeout > 0
    ? { timeout }
    : undefined;
}

export function resolveImportedChatTurnCount(
  ok: Pick<BootstrapData, 'activeChatSlot' | 'chatSlots' | 'storyTurns'>,
): number {
  const activeSlotId = ok.activeChatSlot || 'default';
  const activeSlot = ok.chatSlots?.find((slot) => slot.slotId === activeSlotId);
  return activeSlot?.turnCount ?? ok.storyTurns?.length ?? 0;
}

/**
 * Splits a string into UTF-16 index ranges of at most `chunkSize` code units without
 * splitting valid UTF-16 surrogate pairs across chunk boundaries (which would otherwise be
 * corrupted to U+FFFD by UTF-8 JSON intermediaries such as Go's `encoding/json`).
 */
export function buildUploadChunkRanges(
  text: string,
  chunkSize = UPLOAD_CHUNK_SIZE,
): Array<[number, number]> {
  const safeSize = Math.max(1, Math.floor(chunkSize));
  const ranges: Array<[number, number]> = [];
  for (let offset = 0; offset < text.length; ) {
    let end = Math.min(offset + safeSize, text.length);
    if (end - offset > 1 && end < text.length) {
      const lastCode = text.charCodeAt(end - 1);
      const nextCode = text.charCodeAt(end);
      if (lastCode >= 0xd800 && lastCode <= 0xdbff && nextCode >= 0xdc00 && nextCode <= 0xdfff) {
        end -= 1;
      }
    }
    ranges.push([offset, end]);
    offset = end;
  }
  return ranges;
}

export async function stageUploadTextWithApp(
  app: AppRpcClient,
  text: string,
  label: string,
  onStatus: (msg: string) => void,
  opts?: { chunkSize?: number; concurrency?: number; uploadId?: string; maxBytes?: number },
): Promise<{ jsonText?: string; uploadId?: string } | null> {
  const maxBytes = opts?.maxBytes ?? MAX_UPLOAD_TOTAL_BYTES;
  if (typeof maxBytes === 'number' && Number.isFinite(maxBytes) && maxBytes > 0) {
    // Fast-path: UTF-8 byte length is always in [text.length, text.length * 3], so only
    // scan when the file could actually exceed `maxBytes` (zero extra buffer allocation).
    const exceeds =
      text.length > maxBytes ||
      (text.length * 3 > maxBytes && computeUtf8ByteLengthZeroCopy(text) > maxBytes);
    if (exceeds) {
      const limitMiB = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
      onStatus(`上传失败: ${label}超过 ${limitMiB} MiB 安全上限，请拆分后再导入`);
      return null;
    }
  }
  const chunkSize = Math.max(1, Math.floor(opts?.chunkSize ?? UPLOAD_CHUNK_SIZE));
  if (text.length <= chunkSize) {
    return { jsonText: text };
  }
  const ranges = buildUploadChunkRanges(text, chunkSize);
  const totalChunks = ranges.length;
  const uploadId =
    opts?.uploadId ?? `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const concurrency = Math.max(
    1,
    Math.min(Math.floor(opts?.concurrency ?? UPLOAD_CHUNK_CONCURRENCY), totalChunks),
  );
  let nextIndex = 0;
  let completedChunks = 0;
  let failureMessage: string | null = null;
  // Track only currently in-flight chunk controllers: MCP SDK's Protocol.request never removes
  // abort listeners on completion, so sharing a single AbortController across thousands of chunks
  // leaks every chunk closure and blasts spurious `notifications/cancelled` frames on error.
  const inFlightControllers = new Set<AbortController>();

  const abortInFlight = () => {
    for (const controller of inFlightControllers) {
      controller.abort();
    }
    inFlightControllers.clear();
  };

  onStatus(`正在分片上传${label} (0/${totalChunks})...`);

  const uploadWorker = async (): Promise<void> => {
    while (!failureMessage) {
      const chunkIndex = nextIndex++;
      if (chunkIndex >= totalChunks) return;
      const [start, end] = ranges[chunkIndex];
      const slice = text.slice(start, end);
      const chunkController = new AbortController();
      inFlightControllers.add(chunkController);
      try {
        const res = await callAppTool(
          app,
          'story_app_upload_chunk',
          {
            uploadId,
            chunkIndex,
            totalChunks,
            data: slice,
          },
          { signal: chunkController.signal },
        );
        inFlightControllers.delete(chunkController);
        if (res?.isError) {
          const errText =
            (res.content ?? [])
              .map((c) => ('text' in c && typeof c.text === 'string' ? c.text : ''))
              .filter(Boolean)
              .join(' ') || '分片上传失败';
          if (!failureMessage) {
            failureMessage = `上传失败: ${errText}`;
            abortInFlight();
          }
          return;
        }
        completedChunks += 1;
        if (!failureMessage) {
          onStatus(`正在分片上传${label} (${completedChunks}/${totalChunks})...`);
        }
      } catch (err) {
        inFlightControllers.delete(chunkController);
        if (!failureMessage) {
          failureMessage = `分片上传失败 (${chunkIndex + 1}/${totalChunks}): ${String(err)}`;
          abortInFlight();
        }
        return;
      } finally {
        inFlightControllers.delete(chunkController);
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => uploadWorker()));
  if (failureMessage) {
    onStatus(failureMessage);
    return null;
  }
  return { uploadId };
}

export type StageUpload = (text: string, label: string) => ReturnType<typeof stageUploadTextWithApp>;
