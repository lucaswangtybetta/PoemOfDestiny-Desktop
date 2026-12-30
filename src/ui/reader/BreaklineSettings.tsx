import React from 'react';
import { FeatureNotice } from './FeatureNotice';
import { ReaderIcon } from '../ReaderMenu';
import { ReaderWriterControls } from './ReaderWriterControls';

type Props = React.ComponentProps<typeof ReaderWriterControls>;

export function BreaklineSettings(props: Props) {
  return <section className="card-box breakline-settings" aria-label="破线发送设置">
    <h2><ReaderIcon name="breakline" />独立的 OpenAI 兼容 API</h2>
    <p>只有粉色「破线发送」使用此接口。普通「发送」和回车仍使用正文写手。两种发送共用同一份故事进度。</p>
    {props.returnAfterSave && <p className="breakline-draft-hint">保存后会带着草稿返回正文。再点一次「破线发送」才会发送。</p>}
    <FeatureNotice feature="breakline" config={props.config} callTool={props.callTool} disabled={props.disabled} />
    <ReaderWriterControls {...props} breakline />
  </section>;
}
