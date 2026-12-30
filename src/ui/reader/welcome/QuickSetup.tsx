// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { quickSetupValues } from '../../../core/quick-setup';
import { ReaderIcon } from '../../ReaderMenu';
import { ReaderWriterControls } from '../ReaderWriterControls';
import { ArtSettingsPanel } from '../../illustration/ArtSettingsPanel';
import { PresetStep, type PresetState } from './PresetStep';
import type { WelcomeProps } from './useNewGame';
import type { SetupForm } from './setup-form';
import sigil from './sigil.svg';
import './quick-setup.css';

const steps = [
  ['writer', '写手 API', '填写 API，或直接选择 Codex、Antigravity 连接写手。'],
  ['illustration', '生图 API', '为故事添加插图。先用提示词模型提取画面，再交给 ComfyUI 或 NovelAI 出图。'],
  ['breakline', '破线发送 API', '为粉色的「破线发送」单独指定写手。普通发送和回车仍使用第一步的设置。'],
  ['daily', '日常调整', '回复摘要默认开启。可在下方调整篇幅、对白比例和人称。'],
  ['style', '文风与表达', '为故事选择合适的行文风格和表达习惯。'],
  ['custom-settings', '自定义设定', '补充希望写手遵守的设定。没有额外要求时可以留空。'],
] as const;

type ModalProps = { close: () => void; locked?: boolean; children: React.ReactNode; prompt?: boolean };
function SetupDialog({ children, close, locked, prompt }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={'quick-setup is-codex ' + (prompt ? 'qs-ask' : 'qs-guide')}
    aria-label={prompt ? '是否进行快速设置？' : '快速设置'}
    onCancel={e => { e.preventDefault(); if (!locked) close(); }}
    onKeyDown={e => { if (e.key === 'Escape') e.stopPropagation(); }}>
    <button type="button" className="qs-close" aria-label="关闭快速设置" disabled={locked} onClick={close}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M6 6 18 18M18 6 6 18"/></svg>
    </button>
    {children}
  </dialog>;
}

export function SetupInvitation({ close, start, setup }: { close: () => void; start: () => void; setup: () => void }) {
  return <SetupDialog close={close} prompt>
    <img className="qs-seal" src={sigil} alt="" />
    <div className="qs-kicker">初次启程</div>
    <h2>是否进行快速设置？</h2>
    <p>先选择写手，再按需开启生图和破线发送，最后调整故事的文风与设定。</p>
    <div className="qs-choices">
      <button type="button" className="qs-quiet" onClick={start}>直接开始</button>
      <button type="button" className="qs-primary" onClick={setup}><ReaderIcon name="appearance" />快速设置</button>
    </div>
    <small>直接开始会沿用当前设置。以后可从欢迎页重新设置。</small>
  </SetupDialog>;
}

type WizardProps = Pick<WelcomeProps, 'callTool' | 'launchers' | 'appRef' | 'blocked' | 'readScript'> & {
  data: NonNullable<WelcomeProps['data']>;
  play: boolean;
  close: () => void;
  finish: () => Promise<void>;
};

export function QuickSetup({ data, appRef, callTool, launchers, blocked, readScript, play, close, finish }: WizardProps) {
  const [index, setIndex] = useState(0);
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [presetState, setPresetState] = useState<PresetState>('waiting');
  const [error, setError] = useState('');
  const [features, setFeatures] = useState({
    illustration: data.config.readerIllustrationEnabled ?? false,
    breakline: data.config.readerBreaklineEnabled ?? !!data.breaklineSettings?.api,
  });
  const [key, title, hint] = steps[index];
  const optional = key === 'illustration' || key === 'breakline';
  const preset = !optional && key !== 'writer';
  const off = optional && !features[key];
  const last = index === steps.length - 1;
  const locked = busy || writing || (preset && presetState === 'saving');
  const canProceed = !locked && !blocked && (!preset || !['invalid', 'waiting'].includes(presetState));
  const saving = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<{ save: () => Promise<boolean> }>(null);
  const setup = useMemo<SetupForm>(() => ({ ref: form, busy: setBusy }), []);
  const endLabel = play ? '完成并开始游戏' : '完成设置';
  const nextLabel = last ? endLabel : off ? '不开启，跳过' : '下一步';

  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [index]);

  function go(target: number) {
    setError('');
    setIndex(target);
  }

  async function next(skipPreset = false) {
    if (saving.current || blocked || locked || (!skipPreset && !canProceed)) return;
    saving.current = true;
    setWriting(true);
    setError('');
    try {
      if (!preset && !off) {
        if (!form.current) throw Error('设置尚未就绪，请稍后重试。');
        if (!(await form.current.save())) {
          requestAnimationFrame(() => body.current?.querySelector('[role=alert], :invalid')
            ?.scrollIntoView({ block: 'nearest' }));
          return;
        }
      }
      if (optional) {
        const field = key === 'illustration' ? 'readerIllustrationEnabled' : 'readerBreaklineEnabled';
        if (data.config[field] !== features[key]) {
          const saved = await callTool('story_app_update_config', { [field]: features[key] }, { throwOnError: true });
          if (saved?.config[field] !== features[key]) throw Error('功能开关未保存，请重试。');
        }
      }
      if (last || skipPreset) {
        // Read the helper's live values. The normal per-chat write may still
        // be queued and cannot initialize a different, newly allocated slot.
        const scriptId = body.current?.querySelector<HTMLElement>('[data-quick-helper]')?.dataset.scriptId;
        const values = scriptId && quickSetupValues(readScript?.(scriptId));
        if (scriptId && data.config.activePresetId && values) {
          const result = await callTool('story_app_save_setup_defaults', {
            cardId: data.config.activeCardId || '', slotId: data.activeChatSlot || 'default',
            presetId: data.config.activePresetId, scriptId, values,
          }, { throwOnError: true });
          if (!result?.saved) throw Error('未能保存新游戏的预设偏好，请重试。');
        }
        await finish();
      } else go(index + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试。');
    } finally {
      saving.current = false;
      setWriting(false);
    }
  }

  return <SetupDialog close={close} locked={locked}>
    <aside className="qs-rail">
      <div className="qs-brand"><img src={sigil} alt="" /><h2>快速设置</h2></div>
      <nav aria-label="设置步骤">
        {steps.map(([id, label], i) => <React.Fragment key={id}>
          {(i === 0 || i === 3) && <div className="qs-group">{i ? '预设助手' : 'API 设置'}</div>}
          <button type="button" disabled={i > index || locked}
            aria-current={index === i ? 'step' : undefined} onClick={() => go(i)}
            className={i < index ? 'qs-done' : ''}>
            <span>{i < index ? <ReaderIcon name="check" /> : String(i + 1).padStart(2, '0')}</span>
            {label}
          </button>
        </React.Fragment>)}
      </nav>
      <div className="qs-track" aria-hidden="true">{steps.map(([id], i) =>
        <i key={id} data-complete={i <= index} />)}</div>
    </aside>
    <section className="qs-main" data-step={key} data-preset-state={preset ? presetState : undefined}>
      <header>
        <div className="qs-kicker">{preset ? '预设助手' : 'API 设置'} <span>{index + 1} / {steps.length}</span></div>
        <h2 ref={heading} tabIndex={-1}>{title}{optional && <small>可选</small>}</h2>
        <p>{hint}</p>
      </header>
      <div className={'qs-body' + (preset ? ' with-preset' : '')} ref={body}>
        {optional && <div className="qs-feature">
          <div className="qs-feature-icon"><ReaderIcon name={key} /></div>
          <div><strong>{key === 'illustration' ? '开启生图' : '开启破线发送'}</strong>
            <p>{!off ? '云端模型请填写密钥，使用免密的本机模型时可留空。' : key === 'illustration'
              ? '关闭后隐藏生图入口，已生成的图片和角色档案会保留。'
              : '关闭后隐藏破线按钮，已保存的独立 API 仍会保留。'}</p></div>
          <button type="button" role="switch" aria-checked={!off} disabled={locked || blocked}
            aria-label={key === 'illustration' ? '开启生图' : '开启破线发送'}
            onClick={() => { setError(''); setFeatures({ ...features, [key]: off }); }}><i /></button>
        </div>}
        {off && <div className="qs-info">
          <h3>开启后需要什么？</h3>
          {key === 'illustration' ? <ul>
            <li><strong>提示词模型</strong>选择服务商，填写密钥后获取并选择模型。</li>
            <li><strong>出图渠道</strong>检测本机 ComfyUI 地址并选择工作流，或选用 NovelAI 绘图模型。</li>
          </ul> : <ul>
            <li><strong>独立接口</strong>选择服务商，填写独立密钥后读取并选择模型。</li>
            <li><strong>使用方式</strong>写好行动后点击「破线发送」，继续同一个故事。</li>
          </ul>}
        </div>}
        {(key === 'writer' || (key === 'breakline' && !off)) && <ReaderWriterControls key={key}
          settings={key === 'writer' ? data.readerWriterSettings : data.breaklineSettings}
          appRef={appRef} config={data.config} callTool={callTool} disabled={blocked}
          setStatusMsg={() => {}} breakline={key === 'breakline'} setup={setup} />}
        {key === 'illustration' && !off && appRef.current && <ArtSettingsPanel app={appRef.current} setup={setup} />}
        {preset && <PresetStep page={key} launchers={launchers} state={setPresetState} />}
      </div>
      {blocked || error || (preset && presetState === 'invalid') ? <p className="qs-error" role="alert">
        {blocked ? '当前存档正在处理，请稍后再试。' : error || '有选项未能保存，请检查本页的提示。'}
      </p> : null}
      <footer className="qs-actions">
        <button type="button" className="qs-quiet" disabled={locked} onClick={() => index ? go(index - 1) : close()}>
          {index ? <><ReaderIcon name="back" />上一步</> : '退出设置'}
        </button>
        {preset && (presetState === 'missing' || presetState === 'waiting') && !last ?
          <button type="button" disabled={locked || blocked} className="qs-skip" onClick={() => void next(true)}>跳过预设助手</button>
          : <small>{off ? '稍后可重新开启' : preset ? '修改自动保存' : '逐步保存设置'}</small>}
        <button type="button" className="qs-primary" disabled={!canProceed} onClick={() => void next()}>
          {writing || (preset && presetState === 'saving') ? '保存中…' : nextLabel}
          <ReaderIcon name={last ? 'check' : 'back'} />
        </button>
      </footer>
    </section>
  </SetupDialog>;
}
