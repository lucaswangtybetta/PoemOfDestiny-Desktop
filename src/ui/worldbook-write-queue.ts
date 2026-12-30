export interface WorldbookWriteBatch<TEntry = unknown> {
  bookName: string;
  entries: TEntry[];
  allowEmpty: boolean;
  cardId: string;
}

export interface WorldbookWriteQueue<TEntry = unknown> {
  enqueue: (batch: WorldbookWriteBatch<TEntry>) => void;
  flush: () => void;
  flushAndWait: () => Promise<void>;
  dispose: () => void;
}

/**
 * Serializes worldbook replace RPCs and coalesces rapid bursts (such as card
 * scripts updating dozens of entries inside a tight `for` loop) into a single
 * latest-state write per `(cardId, bookName)` key, preventing MCP concurrency
 * overload (`Too many concurrent tool calls`) and redundant disk rewrites.
 */
export function createWorldbookWriteQueue<TEntry>(
  persist: (batch: WorldbookWriteBatch<TEntry>) => Promise<void>,
  coalesceMs = 16,
): WorldbookWriteQueue<TEntry> {
  const pending = new Map<string, WorldbookWriteBatch<TEntry>>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = false;
  let disposed = false;
  const waiters: Array<{ resolve: () => void; reject: (error: unknown) => void }> = [];

  const drain = async () => {
    if (inFlight) return;
    inFlight = true;
    let failure: { error: unknown } | undefined;
    try {
      while (pending.size > 0) {
        const nextEntry = pending.entries().next().value as [string, WorldbookWriteBatch<TEntry>] | undefined;
        if (!nextEntry) break;
        const [key, batch] = nextEntry;
        pending.delete(key);
        try {
          await persist(batch);
        } catch (error) {
          // 一次失败不能堵住其余书的保存，但等待切卡的调用方必须知道发生过失败。
          failure ??= { error };
        }
      }
    } finally {
      inFlight = false;
      for (const waiter of waiters.splice(0)) {
        if (failure) waiter.reject(failure.error);
        else waiter.resolve();
      }
      if (pending.size > 0 && !timer && !disposed) {
        void drain();
      }
    }
  };

  const enqueue = (batch: WorldbookWriteBatch<TEntry>) => {
    if (disposed) return;
    const key = `${batch.cardId}\0${batch.bookName}`;
    pending.set(key, batch);
    if (inFlight) return;
    if (!timer) {
      timer = setTimeout(() => {
        timer = null;
        void drain();
      }, coalesceMs);
    }
  };

  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (pending.size > 0 && !inFlight) {
      void drain();
    }
  };

  const dispose = () => {
    disposed = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (pending.size > 0 && !inFlight) {
      void drain();
    }
  };

  // 在切卡 RPC 前等到旧卡的写入回执。切卡成功后 MCP 会拒绝旧卡的写入。
  const flushAndWait = () => {
    if (!inFlight && !pending.size) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      waiters.push({ resolve, reject });
      flush();
    });
  };

  return { enqueue, flush, flushAndWait, dispose };
}
