// ST 文件路由和扩展模块共用编码。浏览器和 Node 对 Uint8Array 与 Buffer 的支持不同。

export function encodeUtf8ToBase64(text: string): string {
  const g = globalThis as {
    Buffer?: { from(input: string, encoding: string): { toString(enc: string): string } };
  };
  if (g.Buffer) {
    return g.Buffer.from(text, 'utf8').toString('base64');
  }
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

export function base64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const clean = b64.replace(/^data:[^;]+;base64,/, '');
  if (typeof atob === 'function') {
    const bin = atob(clean);
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  const g = globalThis as { Buffer?: { from(input: string, encoding: string): Uint8Array } };
  if (g.Buffer) {
    const buf = g.Buffer.from(clean, 'base64');
    const out = new Uint8Array(new ArrayBuffer(buf.byteLength));
    out.set(buf);
    return out;
  }
  return new Uint8Array(new ArrayBuffer(0));
}
