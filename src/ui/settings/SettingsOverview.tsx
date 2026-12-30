import React from 'react';
import { MvuTreeView } from '../MvuTreeView';
import type { BootstrapData } from '../app-model';

interface OverviewProps {
  data: Pick<BootstrapData, 'statData' | 'sessionState'>;
  mvuSchemaCount: number;
  scriptErrors: Array<{ scriptName: string; message: string; detail?: string; at: string }>;
  onClearErrors: () => void;
  needsFrontend: boolean;
  onRetry: () => void;
  children: React.ReactNode;
}

export function SettingsOverview({
  data, mvuSchemaCount, scriptErrors, onClearErrors, needsFrontend, onRetry, children,
}: OverviewProps) {
  return (
    <>
      {needsFrontend && (children || (
        <div className="card-box">
          <div className="row">
            <div>
              <strong>正在加载前端资源与助手脚本</strong>
              <div className="muted">如果长时间没有响应，可重新加载。</div>
            </div>
            <button className="btn btn-primary" onClick={onRetry}>
              重新加载
            </button>
          </div>
        </div>
      ))}

      {scriptErrors.length > 0 && (
        <div className="card-box">
          <details>
            <summary className="row" style={{ cursor: 'pointer' }}>
              <strong>⚠️ 助手脚本运行异常 ({scriptErrors.length})</strong>
              <button
                className="btn btn-xs"
                onClick={(e) => {
                  e.preventDefault();
                  onClearErrors();
                }}
              >
                清空
              </button>
            </summary>
            <div className="muted" style={{ marginTop: 6, fontSize: 12, lineHeight: 1.5 }}>
              {scriptErrors.map((err, idx) => (
                <div key={idx} style={{ marginBottom: 4, wordBreak: 'break-word' }}>
                  <code>[{err.at}] {err.scriptName}</code>：{err.message}
                  {err.detail && (
                    <pre style={{ margin: '2px 0 0', padding: '4px 6px', fontSize: 11, opacity: 0.85, whiteSpace: 'pre-wrap', wordBreak: 'break-all', background: 'rgba(0,0,0,0.2)', borderRadius: 4 }}>
                      {err.detail}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          </details>
        </div>
      )}

      <div className="card-box">
        <div className="row">
          <strong>MVU 变量树（stat_data）</strong>
          {mvuSchemaCount > 0 && (
            <span className="badge">MVU Zod Schema 已就绪 ({mvuSchemaCount})</span>
          )}
        </div>
        <MvuTreeView data={data.statData ?? {}} />
      </div>

      <div className="card-box">
        <strong>基础状态栏</strong>
        <div className="muted">时辰：{data.sessionState.timeOfDay || '未记录'} · 地点：{data.sessionState.location || '未记录'}</div>
        <div className="muted">情绪：{data.sessionState.mood || '未记录'} · 好感：{data.sessionState.affection}</div>
        <div className="muted">衣着：{data.sessionState.outfit || '未记录'}</div>
        {data.sessionState.inventory.length > 0 && (
          <div className="muted">背包：{data.sessionState.inventory.join('、')}</div>
        )}
        {data.sessionState.summary && (
          <div className="muted">摘要：{data.sessionState.summary}</div>
        )}
      </div>
    </>
  );
}
