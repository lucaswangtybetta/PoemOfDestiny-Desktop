import { CodexWriterThread } from '../agy/codex-writer-client.js';

// Handles are local to a single pipe. There is no way for an MCP call to
// choose a thread ID, access the user's main conversation, or dispatch tools.
export class CodexSessions {
  private threads = new Map<string, CodexWriterThread>();
  private queries = new Set<CodexWriterThread>();
  private closed = false;

  receive = async (method: string, input: unknown, report: (value: unknown) => void) => {
    if (this.closed) throw new Error('本次连接已关闭。');
    if (method === 'writer/models') {
      const query = new CodexWriterThread();
      this.queries.add(query);
      try { return await query.listModels(); }
      finally { this.queries.delete(query); query.close(); }
    }
    const { handle, prompt, settings } = input as {
      handle: string; prompt?: string; settings?: { model: string; effort: string };
    };
    if (typeof handle !== 'string' || !/^[0-9a-f-]{36}$/.test(handle)) throw new Error('本轮写手标识无效。');
    if (method === 'writer/start') {
      if (this.threads.has(handle)) throw new Error('本轮写手已创建。');
      const thread = new CodexWriterThread();
      this.threads.set(handle, thread);
      try {
        await thread.start();
        if (!thread.alive || this.closed) throw new Error('写手启动已取消。');
        return { id:thread.id, model:thread.model };
      } catch (e) {
        this.threads.delete(handle);
        thread.close();
        throw e;
      }
    }
    const thread = this.threads.get(handle);
    if (method === 'writer/close') {
      this.threads.delete(handle);
      thread?.close();
      return true;
    }
    if (method !== 'writer/write' || !thread?.alive || typeof prompt !== 'string' ||
        typeof settings?.model !== 'string' || typeof settings.effort !== 'string') {
      throw new Error('本轮写手不可用，请恢复输入后重试。');
    }
    return thread.write(prompt, report, settings);
  };

  close() {
    this.closed = true;
    for (const thread of this.threads.values()) thread.close();
    for (const thread of this.queries) thread.close();
    this.threads.clear();
    this.queries.clear();
  }
}
