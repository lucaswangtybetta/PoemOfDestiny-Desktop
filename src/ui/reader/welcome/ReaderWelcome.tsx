// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useEffect, useRef, useState } from 'react';
import { ReaderIcon } from '../../ReaderMenu';
import { readerSettingsFor } from '../reader-settings';
import { readerEnglishName, readerFullName } from '../reader-brand';
import { isReaderPhone } from '../../companion-client';
import { useNewGame, type WelcomeProps } from './useNewGame';
import { SavedGames } from './SavedGames';
import { QuickSetup, SetupInvitation } from './QuickSetup';
import { WelcomeFooter } from './WelcomeFooter';
import sigil from './sigil.svg';
import './welcome.css';

type Page = 'home' | 'saves' | 'settings';
const chapters = { home: 'The Prologue', saves: 'Saved Games', settings: 'Settings' };

export function ReaderWelcome(props: WelcomeProps) {
  const { data, blocked, onEnter, callTool, status } = props;
  const [page, setPage] = useState<Page>('home');
  const [saveBusy, setSaveBusy] = useState(false);
  const [repair,setRepair] = useState('');
  const [startRestored,setStartRestored] = useState(false);
  const game = useNewGame(props);
  const { step } = game;
  const heading = useRef<HTMLHeadingElement>(null);
  const card = data?.config.activeCardId;
  const phone = isReaderPhone();
  const loading = !data;
  const failedConnection = loading && !status.startsWith('正在连接');
  const opening = step?.phase === 'creating';
  const failed = step?.phase === 'failed';
  const home = page === 'home' && !opening && !failed;
  const canRestore = !!data?.readerBuiltin;
  async function restore(start:boolean) {
    if (!canRestore || saveBusy || blocked) return;
    setSaveBusy(true);
    setRepair('');
    try {
      const next = await callTool('story_app_restore_builtin',{whenEmpty:start},{throwOnError:true});
      if (!next?.config || start && !next.config.activeCardId) throw Error('未能加载内置内容，请重新打开桌面。');
      if (start) setStartRestored(true);
      else setRepair('已补齐缺少的角色卡和预设，保留原有修改。');
    } catch (e) {
      setRepair(e instanceof Error ? e.message : '请刷新后重试。');
    } finally {setSaveBusy(false);}
  }
  useEffect(() => {
    if (startRestored && card && !blocked) {
      setStartRestored(false);
      game.start();
    }
  },[startRestored,card,blocked,game]);
  const back = () => {
    setRepair('');
    game.reset();
    setPage('home');
  };

  useEffect(() => {
    if (page !== 'home' || step?.phase === 'failed') heading.current?.focus({ preventScroll: true });
  }, [page, step?.phase]);

  return (
    <main className="reader-welcome" data-page={page} data-start={step?.phase} aria-label="命定之诗欢迎页"
      onKeyDown={event => {
        if (event.key === 'Escape' && !saveBusy && !opening && (page !== 'home' || failed)) back();
      }}>
      <div className="welcome-brand">
        <img src={sigil} alt="" />
        <span>{home ? readerFullName : '命定之诗'}<small lang="en">{readerEnglishName}</small></span>
      </div>

      {opening ? (
        <div className="welcome-pending" role="status">
          <img src={sigil} alt="" />正在创建新存档…
        </div>
      ) : (
        <section className="welcome-content">
          <div className="welcome-chapter" aria-hidden="true">{chapters[page]}</div>
          <h1 ref={heading} tabIndex={-1}>
            {failed ? '开始新游戏' : page === 'home' ? <>旅人，<br />还想听吗？</> : page === 'saves' ? '继续游戏' : '设置'}
          </h1>
          {step?.phase === 'failed' ? (
            <div className="welcome-options">
              <p role="alert">{step.message}</p>
              <button className="welcome-choice" onClick={() => { game.reset(); setPage('settings'); }}>设置</button>
            </div>
          ) : page === 'home' ? (
            <nav className="welcome-options" aria-label="游戏菜单" aria-busy={loading}>
              <button className="welcome-choice primary" disabled={loading || blocked || saveBusy || (!card && phone && !canRestore)}
                onClick={() => card ? game.start() : canRestore ? void restore(true) : onEnter('cards')}>
                <ReaderIcon name="writer" />开始新游戏
              </button>
              <button className="welcome-choice" disabled={loading} onClick={() => setPage('saves')}>
                <ReaderIcon name="chat" />继续游戏
              </button>
              {!phone && <>
                <button type="button" className="welcome-choice" disabled={loading} onClick={() => onEnter('lan')}
                  title="打开局域网设置，用手机扫码登录">
                  <ReaderIcon name="lan" />手机快连
                </button>
                <button className="welcome-choice" disabled={loading || blocked} onClick={game.setup}>
                  <ReaderIcon name="appearance" />快速设置
                </button>
              </>}
              <button className="welcome-choice" disabled={loading} onClick={() => setPage('settings')}>
                <ReaderIcon name="settings" />设置
              </button>
              {failedConnection && <p role="alert">{status} <button className="welcome-back" onClick={() => window.location.reload()}>重连</button></p>}
              {data && !card && <p>{canRestore ? '开始新游戏将启用内置的命定之诗角色卡和预设。' :
                phone ? '请先在电脑上选择角色卡。' : '开始新游戏前，请选择一张角色卡。'}</p>}
              {repair && <p role="alert">{repair}</p>}
              {data && blocked && <p>当前存档还有未完成的操作，可从「继续游戏」返回。</p>}
            </nav>
          ) : page === 'settings' ? (
            <nav className="welcome-settings" aria-label="设置菜单">
              {readerSettingsFor().map(([key, label]) => (
                <button key={key} className="welcome-choice" onClick={() => onEnter(key)}>
                  <ReaderIcon name={key} />{label}
                </button>
              ))}
              {!phone && canRestore && <button type="button" className="welcome-choice"
                disabled={blocked || saveBusy} onClick={() => void restore(false)}>
                <ReaderIcon name="cards" />恢复缺少的内置内容
              </button>}
              {repair && <p role="status">{repair}</p>}
            </nav>
          ) : (
            <SavedGames data={data} blocked={blocked} onEnter={onEnter} callTool={callTool}
              setBusy={setSaveBusy} onDeleted={() => heading.current?.focus({ preventScroll: true })} />
          )}
          {(page !== 'home' || failed) && (
            <button type="button" className="welcome-back" disabled={saveBusy} onClick={back}>
              <ReaderIcon name="back" />返回
            </button>
          )}
        </section>
      )}
      {step?.phase === 'ask' && <SetupInvitation close={game.reset} start={game.finish} setup={game.setup} />}
      {step?.phase === 'setup' && data && <QuickSetup data={data} appRef={props.appRef} callTool={callTool}
        blocked={blocked || step.session.cardId !== (card || '') || step.session.slotId !== (data.activeChatSlot || 'default')}
        launchers={props.launchers} readScript={props.readScript} play={step.play} close={game.reset} finish={game.finish} />}
      <WelcomeFooter home={home} />
    </main>
  );
}
