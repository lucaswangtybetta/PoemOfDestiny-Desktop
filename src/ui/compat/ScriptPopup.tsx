import React, {useCallback, useEffect, useRef, useState} from 'react';
import { extractPopupMessageText } from '../host-compat';
import { ST_POPUP_TYPE as Type, ST_POPUP_RESULT as Result } from './st-runtime';

type Answer = number | string | null;
interface Button { text: string; result: number }
interface Options {
  okButton?: string | boolean;
  cancelButton?: string | boolean;
  customButtons?: (string | Partial<Button>)[];
  placeholder?: string;
}
interface Question {
  title: string;
  message: string;
  input: boolean;
  initial: string;
  ok: string;
  cancel: string;
  buttons: Button[];
  placeholder?: string;
  resolve: (answer: Answer) => void;
}

function buttonText(option: unknown, fallback: string, standard = true) {
  if (typeof option === 'string' && option.trim()) return option;
  return option === true || (option !== false && standard) ? fallback : '';
}

// Render plain text in a top-layer dialog. No native modals or HTML supplied by scripts.
export function useScriptPopup(disabled: boolean) {
  const [popup, setPopup] = useState<Question | null>(null);
  const pending = useRef<Question | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const finish = useCallback((answer: Answer) => {
    const active = pending.current;
    if (!active) return;
    pending.current = null;
    setPopup(null);
    active.resolve(answer);
  }, []);

  useEffect(() => () => {
    pending.current?.resolve(Result.CANCELLED);
    pending.current = null;
  }, []);
  useEffect(() => {
    const node = dialog.current;
    if (!popup || !node) return;
    if (!node.open) {
      if (typeof node.showModal === 'function') node.showModal();
      else node.setAttribute('open', '');
    }
    if (inputRef.current) {
      inputRef.current.value = popup.initial;
      inputRef.current.focus();
    }
  }, [popup]);

  const callGenericPopup = useCallback(async (content: unknown, type?: number, inputValue?: string, options?: Options) => {
    const input = type === Type.INPUT;
    const confirm = type === Type.CONFIRM;
    if (disabled) return input ? Result.CANCELLED : Result.NEGATIVE;
    const buttons: Button[] = [];
    if (Array.isArray(options?.customButtons)) {
      for (const [index, raw] of options.customButtons.entries()) {
        const label = typeof raw === 'string' ? raw : raw?.text;
        if (typeof label !== 'string' || !label.trim()) continue;
        const result = typeof raw === 'object' && typeof raw?.result === 'number' ? raw.result : index + 2;
        buttons.push({text:label, result});
      }
    }
    // Replacing or dismissing a question must never grant the affirmative action.
    pending.current?.resolve(Result.CANCELLED);
    return new Promise<Answer>(resolve => {
      const next = {
        title: input ? '脚本输入提示' : confirm ? '脚本操作确认' : '脚本提示',
        message: extractPopupMessageText(content),
        initial: String(inputValue ?? ''),
        ok: buttonText(options?.okButton, input ? '确定' : confirm ? '确认执行' : '关闭', type !== Type.DISPLAY),
        cancel: buttonText(options?.cancelButton, '取消', confirm || input),
        input, buttons, resolve, placeholder: options?.placeholder,
      };
      pending.current = next;
      setPopup(next);
    });
  }, [disabled]);

  const accept = () => finish(popup?.input ? inputRef.current?.value ?? '' : Result.AFFIRMATIVE);
  const element = popup && (
    <dialog className="card-box helper-notice" ref={dialog} aria-label={popup.title}
      onCancel={event => {event.preventDefault(); finish(Result.CANCELLED);}}
      onClose={() => { if (pending.current === popup) finish(Result.CANCELLED); }}>
      <strong>{popup.title}</strong>
      <p style={{lineHeight:1.6}}>{popup.message}</p>
      {popup.input && <input className="input" ref={inputRef} placeholder={popup.placeholder}
        style={{width:'100%', marginBottom:12}} onKeyDown={e => {
          if (popup.ok && e.key === 'Enter' && !e.nativeEvent.isComposing) accept();
        }} />}
      <div className="row" style={{justifyContent:'flex-end', flexWrap:'wrap', gap:8}}>
        {popup.buttons.map((b, i) => <button type="button" className="btn" key={i}
          onClick={() => finish(b.result)}>{b.text}</button>)}
        {popup.cancel && <button type="button" className="btn"
          onClick={() => finish(popup.input ? Result.CANCELLED : Result.NEGATIVE)}>{popup.cancel}</button>}
        {popup.ok && <button type="button" className="btn btn-primary" onClick={accept}>{popup.ok}</button>}
        {!popup.ok && !popup.cancel && <button type="button" className="btn" onClick={() => finish(Result.CANCELLED)}>关闭</button>}
      </div>
    </dialog>
  );
  return {callGenericPopup, element};
}
