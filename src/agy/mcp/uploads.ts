import { z } from 'zod';
import { APP_ONLY_META, type RegisterAppAction } from './registry.js';

const MAX_UPLOAD_CHUNK_CHARS = 512 * 1024;
const MAX_UPLOAD_TOTAL_BYTES = 384 * 1024 * 1024;
const MAX_UPLOAD_GLOBAL_BYTES = 512 * 1024 * 1024;
const MAX_PENDING_UPLOADS = 16;

export function assertJsonTextByteLimit(raw: string): string {
  if (Buffer.byteLength(raw, 'utf8') > MAX_UPLOAD_TOTAL_BYTES) {
    throw new Error(
      `JSON payload exceeds safe byte limit of ${Math.round(MAX_UPLOAD_TOTAL_BYTES / (1024 * 1024))} MiB`,
    );
  }
  return raw;
}

export function parseJsonText(raw: string): unknown {
  assertJsonTextByteLimit(raw);
  return JSON.parse(raw.replace(/^\uFEFF/, ''));
}

export type ConsumeUpload = (uploadId: string) => string;

// 上传分片只归当前 MCP 会话。各导入动作共用一次性读取入口，不能分别维护各自的上传池。
export function registerUploadActions(registerAppAction: RegisterAppAction): ConsumeUpload {
  const pendingUploads = new Map<
    string,
    {
      chunks: Map<number, string>;
      chunkBytes: Map<number, number>;
      totalBytes: number;
      total: number;
      createdAt: number;
      updatedAt: number;
    }
  >();

  const abortedUploadIds = new Map<string, number>();
  const ABORTED_UPLOAD_TTL_MS = 60_000;

  let pendingUploadSweepTimer: NodeJS.Timeout | null = null;

  function syncPendingUploadSweepTimer(): void {
    if (pendingUploads.size === 0 && abortedUploadIds.size === 0) {
      if (pendingUploadSweepTimer) {
        clearInterval(pendingUploadSweepTimer);
        pendingUploadSweepTimer = null;
      }
      return;
    }
    if (!pendingUploadSweepTimer) {
      pendingUploadSweepTimer = setInterval(() => {
        cleanupExpiredUploads();
      }, 60_000);
      pendingUploadSweepTimer.unref?.();
    }
  }

  function cleanupExpiredUploads(): void {
    const now = Date.now();
    const cutoff = now - 5 * 60_000;
    for (const [id, rec] of pendingUploads.entries()) {
      if (rec.updatedAt < cutoff) pendingUploads.delete(id);
    }
    for (const [id, expiresAt] of abortedUploadIds.entries()) {
      if (expiresAt <= now) abortedUploadIds.delete(id);
    }
    syncPendingUploadSweepTimer();
  }

  function consumeUploadPayload(uploadId: string): string {
    cleanupExpiredUploads();
    const rec = pendingUploads.get(uploadId);
    if (!rec) {
      throw new Error(`Upload session not found or expired: ${uploadId}`);
    }
    if (rec.chunks.size < rec.total) {
      for (let i = 0; i < rec.total; i += 1) {
        if (!rec.chunks.has(i)) {
          throw new Error(`Upload incomplete: missing chunk ${i + 1}/${rec.total}`);
        }
      }
    }
    const ordered = new Array<string>(rec.total);
    for (let i = 0; i < rec.total; i += 1) {
      const part = rec.chunks.get(i);
      if (typeof part !== 'string') {
        throw new Error(`Upload incomplete: missing chunk ${i + 1}/${rec.total}`);
      }
      ordered[i] = part;
    }
    pendingUploads.delete(uploadId);
    syncPendingUploadSweepTimer();
    return ordered.join('');
  }

  registerAppAction(
    'story_app_upload_chunk',
    {
      title: 'Upload Asset Chunk',
      description: 'Upload a single chunk of a large card, preset, lorebook, chat history, or regex payload.',
      inputSchema: {
        uploadId: z.string(),
        chunkIndex: z.number().int().min(0),
        totalChunks: z.number().int().min(1),
        data: z.string(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ uploadId, chunkIndex, totalChunks, data }) => {
      if (!uploadId.trim()) {
        throw new Error('Upload ID cannot be empty');
      }
      if (chunkIndex >= totalChunks) {
        throw new Error(`Invalid chunk index ${chunkIndex} for total ${totalChunks}`);
      }
      if (data.length > MAX_UPLOAD_CHUNK_CHARS) {
        throw new Error(`Upload chunk exceeds limit of ${MAX_UPLOAD_CHUNK_CHARS} characters`);
      }
      cleanupExpiredUploads();
      const abortedUntil = abortedUploadIds.get(uploadId);
      if (abortedUntil && abortedUntil > Date.now()) {
        throw new Error(`Upload session ${uploadId} was aborted due to exceeding safe byte limit`);
      }
      const existing = pendingUploads.get(uploadId);
      if (!existing && pendingUploads.size >= MAX_PENDING_UPLOADS) {
        throw new Error(`Too many active upload sessions (max ${MAX_PENDING_UPLOADS})`);
      }

      const incomingBytes = Buffer.byteLength(data, 'utf8');
      let currentGlobalBytes = 0;
      for (const r of pendingUploads.values()) currentGlobalBytes += r.totalBytes;

      const now = Date.now();
      const resetSession = !existing || existing.total !== totalChunks;
      const removedBytes = resetSession
        ? (existing?.totalBytes ?? 0)
        : (existing.chunkBytes.get(chunkIndex) ?? 0);
      const nextSessionBytes = (resetSession ? 0 : existing.totalBytes - removedBytes) + incomingBytes;
      const nextGlobalBytes = currentGlobalBytes - removedBytes + incomingBytes;
      if (nextSessionBytes > MAX_UPLOAD_TOTAL_BYTES || nextGlobalBytes > MAX_UPLOAD_GLOBAL_BYTES) {
        if (existing && existing.chunks.size < existing.total) {
          pendingUploads.delete(uploadId);
        }
        abortedUploadIds.set(uploadId, now + ABORTED_UPLOAD_TTL_MS);
        syncPendingUploadSweepTimer();
        const limitMiB = Math.round(
          (nextSessionBytes > MAX_UPLOAD_TOTAL_BYTES ? MAX_UPLOAD_TOTAL_BYTES : MAX_UPLOAD_GLOBAL_BYTES) /
            (1024 * 1024),
        );
        throw new Error(`Upload payload exceeds safe byte limit of ${limitMiB} MiB`);
      }

      let rec = existing;
      if (!rec || resetSession) {
        rec = {
          chunks: new Map<number, string>(),
          chunkBytes: new Map<number, number>(),
          totalBytes: 0,
          total: totalChunks,
          createdAt: now,
          updatedAt: now,
        };
        pendingUploads.set(uploadId, rec);
      } else {
        rec.updatedAt = now;
      }
      rec.totalBytes = nextSessionBytes;
      rec.chunkBytes.set(chunkIndex, incomingBytes);
      rec.chunks.set(chunkIndex, data);
      syncPendingUploadSweepTimer();
      return {
        content: [{ type: 'text', text: `chunk ${chunkIndex + 1}/${totalChunks}` }],
        structuredContent: { uploadId, received: rec.chunks.size, totalChunks },
      };
    },
  );

  return consumeUploadPayload;
}
