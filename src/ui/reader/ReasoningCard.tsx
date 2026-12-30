import React from 'react';
import type { readReasoningMarkup } from '../../core/regex-engine';

interface Props {
  value: NonNullable<ReturnType<typeof readReasoningMarkup>>;
  title: string;
}

export function ReasoningCard({ value, title }: Props) {
  const lines = [['time', '时间', value.time], ['location', '地点', value.location], ['weather', '天象', value.weather]];
  return (
    <details className="mes_reasoning_details" data-state="done">
      <summary className="mes_reasoning_summary">
        <div className="mes_reasoning_header_block">
          <div className="mes_reasoning_header" data-state="done">
            <span className="mes_reasoning_header_title" data-custom-title={title}>{title}</span>
            <div className="mes_reasoning_arrow" aria-hidden="true" title="展开或收起">
              <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor"
                strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false">
                <path d="m4 13 6-6 6 6" />
              </svg>
            </div>
            {lines.some(row => row[2]) && <div className="qqz_reasoning_tp_meta">
              {lines.map(([key, label, content]) => content && (
                <div key={key} className={'qqz_reasoning_tp_line qqz_reasoning_tp_line--' + key}>
                  <span className="qqz_reasoning_tp_label">{label}</span>
                  <span className="qqz_reasoning_tp_value">{content}</span>
                </div>
              ))}
            </div>}
          </div>
        </div>
      </summary>
      <div className="mes_reasoning" hidden>{value.text}</div>
      <div className="qqz_reasoning_stream" style={{whiteSpace: 'pre-wrap'}}>{value.text}</div>
    </details>
  );
}
