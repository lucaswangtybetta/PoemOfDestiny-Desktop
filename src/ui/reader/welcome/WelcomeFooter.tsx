// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { panelMovie } from '../../pod-panel-client';
import { getCompanionBootMeta } from '../../companion-client';
import { welcomeMedia } from '../../../core/welcome-media';
import { readerEnglishName, readerFullName } from '../reader-brand';
import { local } from '../../compat/embedded/resources';
import sigil from './sigil.svg';
import './welcome-media.css';

const song = '半步之外的星图';

export function WelcomeFooter({ home }: { home: boolean }) {
  const cover = local.movieCover ? 'data:image/webp;base64,' + local.movieCover : '';
  const [watching, setWatching] = useState(false);
  if (!home) return (
    <span className="welcome-caption">{readerFullName}<small lang="en">{readerEnglishName}</small></span>
  );
  return (
    <footer className="welcome-media">
      {cover && <button type="button" className="welcome-mv" aria-haspopup="dialog" onClick={() => setWatching(true)}
        aria-label={`播放 MV《${song}》`} title={`播放《${song}》 · 中日双语歌词`}>
        <span className="welcome-mv-cover">
          <img src={cover} alt="" width="512" height="288" />
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <circle cx="16" cy="16" r="15" fill="#091125b8" stroke="currentColor" />
            <path fill="currentColor" d="M13 10.5 22 16l-9 5.5Z" />
          </svg>
        </span>
        <span className="welcome-mv-label">
          <span className="welcome-mv-meta">MV <i /> 04:45</span>
          <span className="welcome-mv-title">{song}</span>
        </span>
      </button>}
      <a className="welcome-site" href="https://poem-of-destiny.com/" target="_blank" rel="noopener noreferrer">
        <img src={sigil} alt="" width="20" height="20" />
        官方网站 <span>poem-of-destiny.com</span>
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
          <path d="M3 13 13 3M4 3h9v9" />
        </svg>
      </a>
      {watching && <MovieDialog cover={cover} close={() => setWatching(false)} />}
    </footer>
  );
}

function MovieDialog({ close, cover }: { close: () => void; cover: string }) {
  const embedded = getCompanionBootMeta()?.podPanel;
  const [media,setMedia] = useState<{video:string;lyrics:string}|undefined>(embedded ? undefined : welcomeMedia);
  const [progress,setProgress] = useState(0);
  const [attempt,retry] = useState(0);
  const popup = useRef<HTMLDialogElement>(null);
  const movie = useRef<HTMLVideoElement>(null);
  const lyrics = useRef<HTMLTrackElement>(null);
  const [showLyrics, setShowLyrics] = useState(true);
  const [trackError, setTrackError] = useState(false);
  const [failed, setFailed] = useState(false);
  React.useEffect(()=>{
    if(!embedded)return;
    const job=new AbortController();
    let urls:typeof media;
    setMedia(undefined);
    setProgress(0);
    void panelMovie(job.signal,setProgress).then(files=>{
      if(job.signal.aborted)return;
      urls={video:URL.createObjectURL(files.video), lyrics:URL.createObjectURL(files.lyrics)};
      setMedia(urls);
    }).catch(()=>{if(!job.signal.aborted){setFailed(true);job.abort();}});
    return ()=>{
      job.abort();
      if(urls)for(const url of Object.values(urls))URL.revokeObjectURL(url);
    };
  },[embedded,attempt]);
  useLayoutEffect(() => {
    const dialog = popup.current!;
    const player = movie.current!;
    const track = lyrics.current!.track;
    dialog.showModal();
    // Let the browser time both lines, including after a seek and in native fullscreen.
    track.mode = 'showing';
    const sync = () => setShowLyrics(track.mode === 'showing');
    player.textTracks.addEventListener('change', sync);
    return () => {
      player.textTracks.removeEventListener('change', sync);
      player.pause();
      dialog.close();
    };
  }, []);

  return (
    <dialog ref={popup} className="welcome-player" aria-labelledby="welcome-mv-heading"
      onClick={e => { if (e.target === e.currentTarget) close(); }}
      onCancel={e => { e.preventDefault(); close(); }}>
      <header>
        <h2 id="welcome-mv-heading">
          <span lang="en">MV</span>
          <span>{song}<small>{readerFullName}</small></span>
        </h2>
        <button type="button" className="mv-lyrics" aria-pressed={showLyrics} disabled={trackError || !media}
          title={showLyrics ? '隐藏中日双语歌词' : '显示中日双语歌词'}
          onClick={() => { lyrics.current!.track.mode = showLyrics ? 'disabled' : 'showing'; }}>
          {trackError ? '歌词加载失败' : '双语歌词'}
        </button>
        <button type="button" className="mv-close" aria-label="关闭 MV" onClick={close}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="m5 5 14 14M19 5 5 19" />
          </svg>
        </button>
      </header>
      <div className="mv-stage">
        <video ref={movie} controls autoPlay playsInline poster={cover} src={media?.video}
          aria-label={song} onError={() => setFailed(true)}>
          <track ref={lyrics} kind="subtitles" srcLang="zh-CN" label="中日双语歌词" src={media?.lyrics}
            default onError={() => setTrackError(true)} />
        </video>
        {!media && !failed && <div className="mv-error" role="status">正在读取内置 MV · {progress}%</div>}
        {failed && <div role="alert" className="mv-error">
          无法播放 MV，请检查阅读器连接。
          <button type="button" onClick={() => {
            setFailed(false);
            setTrackError(false);
            if(embedded)retry(x=>x+1);
            else movie.current?.load();
          }}>重新加载</button>
        </div>}
      </div>
    </dialog>
  );
}
