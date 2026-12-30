import React, { useState } from 'react';
import jsQR from 'jsqr';

// Web apps launched from the Home Screen may have separate browser storage.
// Decode a camera photo entirely on the device and authenticate to this PC
// only. The QR image and the link must not go to an image service or a log.
async function readPhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const photo = new Image();
    photo.src = url;
    await photo.decode();
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1440 / Math.max(photo.naturalWidth, photo.naturalHeight));
    canvas.width = Math.round(photo.naturalWidth * scale);
    canvas.height = Math.round(photo.naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error();
    ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })?.data || '';
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function PhonePair({ pair }: { pair: (code: string) => void }) {
  const [error, setError] = useState('');
  const [digits, setDigits] = useState('');
  const [scanning, setScanning] = useState(false);
  function accept(value: string) {
    try {
      const url = new URL(value.trim());
      if (url.origin !== location.origin || url.pathname !== '/' || url.search || url.username || url.password) {
        setError('请使用这台电脑在当前地址显示的二维码。');
        return;
      }
      const match = /^#pair=([a-f0-9]{32})$/i.exec(url.hash);
      if (!match) throw new Error();
      setError('');
      pair(match[1]);
    } catch {
      setError('未识别到登录二维码，请正对电脑屏幕拍照，或粘贴扫码链接。');
    }
  }
  return <div className="phone-pair">
    <form className="phone-code-form" onSubmit={e => {
      e.preventDefault();
      if (digits.length === 8 && !scanning) pair(digits);
    }}>
      <input type="text" aria-label="8 位配对码" inputMode="numeric" autoComplete="one-time-code" spellCheck={false}
        placeholder="8 位配对码" pattern="[0-9]{8}" value={digits}
        onChange={e => setDigits(e.currentTarget.value.replace(/\D/g, '').slice(0, 8))} />
      <button type="submit" disabled={digits.length !== 8 || scanning}>配对</button>
    </form>
    <label className="welcome-choice primary">
      {scanning ? '正在识别…' : '拍摄电脑二维码'}
      <input type="file" accept="image/*" capture="environment" disabled={scanning} aria-label="拍摄电脑二维码"
        onChange={async e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setScanning(true);
          try { accept(await readPhoto(file)); } catch { setError('无法读取照片，请重拍或粘贴扫码链接。'); }
          finally { setScanning(false); }
        }} />
    </label>
    <details><summary>粘贴扫码链接</summary>
      <form onSubmit={event => {
        event.preventDefault();
        const input = event.currentTarget.querySelector('input')!;
        const link = input.value;
        input.value = '';
        accept(link);
      }}>
        <input type="password" placeholder="粘贴完整扫码链接" aria-label="扫码链接" autoComplete="off" spellCheck={false} />
        <button type="submit" className="btn" disabled={scanning}>登录</button>
      </form>
    </details>
    {error && <div role="alert">{error}</div>}
  </div>;
}
