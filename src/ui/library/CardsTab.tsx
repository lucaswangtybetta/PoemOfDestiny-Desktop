import React, { useCallback, useRef, useState } from 'react';
import { callAppTool } from '../app-rpc';
import { CharacterCardLibrary } from '../CharacterCardLibrary';
import { unpackCharacterCardPng } from '../png-unpack';
import type { BootstrapData, CardSummary } from '../app-model';
import type { LibraryActions, useScriptLibrary } from './useScriptLibrary';

export function useCardLibrary(appRef: LibraryActions['appRef']) {
  const [cardLibraryEpoch, setCardLibraryEpoch] = useState(0);
  const [cardAvatarRefresh, setCardAvatarRefresh] = useState(0);
  const loadCardAvatars = useCallback(async (ids: string[], signal: AbortSignal) => {
    const app = appRef.current;
    if (!app) return [];
    const response = await callAppTool(app, 'story_app_card_avatars', { ids }, { signal });
    const result = response.structuredContent as { avatars?: Array<{ id: string; dataUrl: string }> } | undefined;
    return response.isError ? [] : result?.avatars ?? [];
  }, []);
  // A player can leave the card tab before a star write returns. Make the
  // reopened shelf wait for that write rather than displaying an old snapshot.
  const favoriteWriteTail = useRef<Promise<void>>(Promise.resolve());
  const requestCardFavorites = useCallback((change?: { id: string; favorite: boolean }, signal?: AbortSignal) => {
    const work = favoriteWriteTail.current.then(async () => {
      signal?.throwIfAborted();
      const app = appRef.current;
      if (!app) throw new Error('插件尚未连接');
      const response = await callAppTool(app, 'story_app_card_favorites', change ? { change } : {}, { signal });
      const data = response.structuredContent as { favoriteIds?: string[] } | undefined;
      if (response.isError || !Array.isArray(data?.favoriteIds)) {
        throw new Error(response.content.find((item) => item.type === 'text')?.text || '无法读取角色卡收藏');
      }
      return data.favoriteIds;
    });
    if (change) favoriteWriteTail.current = work.then(() => undefined, () => undefined);
    return work;
  }, []);
  const [showCardHelperList, setShowCardHelperList] = useState<boolean>(false);
  return {
    cardLibraryEpoch, setCardLibraryEpoch, cardAvatarRefresh, setCardAvatarRefresh,
    loadCardAvatars, requestCardFavorites, showCardHelperList, setShowCardHelperList,
  };
}

interface CardsProps {
  localReader?: boolean;
  actions: LibraryActions;
  library: ReturnType<typeof useCardLibrary>;
  scripts: ReturnType<typeof useScriptLibrary>;
  data: BootstrapData;
  activeCard: CardSummary | null;
  busy: boolean;
}

export function CardsTab({ actions, library, scripts, data, activeCard, busy, localReader }: CardsProps) {
  const { callTool, setStatusMsg, stageUploadText } = actions;
  const {
    cardLibraryEpoch, setCardLibraryEpoch, cardAvatarRefresh, setCardAvatarRefresh,
    loadCardAvatars, requestCardFavorites, showCardHelperList, setShowCardHelperList,
  } = library;
  const { renderRegexManager } = scripts;
  async function uploadCardFile(file: File, replaceTarget?: { id: string; name: string }) {
    const actionLabel = replaceTarget ? `更新角色卡「${replaceTarget.name}」` : `导入角色卡 ${file.name}`;
    setStatusMsg(`正在解析 ${file.name}...`);
    try {
      const isPng = file.name.toLowerCase().endsWith('.png');
      let jsonText: string;
      let avatarDataUrl: string | undefined;
      if (isPng) {
        const unpacked = await unpackCharacterCardPng(file);
        jsonText = unpacked.jsonText;
        avatarDataUrl = unpacked.avatarDataUrl;
      } else {
        jsonText = await file.text();
        JSON.parse(jsonText);
      }
      const staged = await stageUploadText(jsonText, `角色卡 ${file.name}`);
      if (!staged) return;
      setStatusMsg(`正在保存 ${file.name}...`);
      const ok = await callTool('story_app_import_card', {
        filename: file.name,
        ...staged,
        avatarDataUrl,
        isPng: false,
        setActive: replaceTarget ? false : true,
        ...(replaceTarget ? { replaceCardId: replaceTarget.id } : {}),
      });
      if (ok) {
        if (replaceTarget) {
          setCardAvatarRefresh((rev) => rev + 1);
          setStatusMsg(`已更新角色卡「${replaceTarget.name}」（原聊天记录与存档已保留）`);
        } else {
          setCardLibraryEpoch((rev) => rev + 1);
          setStatusMsg(`已导入并启用角色卡: ${file.name}`);
        }
      }
    } catch (err) {
      setStatusMsg(`${actionLabel}失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function handleCardUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await uploadCardFile(file);
    } finally {
      e.target.value = '';
    }
  }

  async function handleCardReplace(id: string, name: string, file: File) {
    await uploadCardFile(file, { id, name });
  }

  return (
    <div className="card-box">
      <div className="row">
        <strong>{localReader ? '角色卡库' : '角色卡库（PNG V2/V3 & JSON）'}</strong>
        <label className="btn btn-primary">
          {localReader ? '+ 导入 PNG / JSON' : '+ 导入'}
          <input type="file" accept=".png,.json" hidden onChange={handleCardUpload} />
        </label>
      </div>
      {!localReader && <div className="muted">
        💡 在对话中发送 <code>/pod</code> 即可绑定单窗口导演模式（也可选择{' '}
        <strong>story-director</strong>
        ），在此一键切卡即刻生效。
      </div>}
      <CharacterCardLibrary
        key={cardLibraryEpoch}
        cards={data.cards}
        avatarRefresh={cardAvatarRefresh}
        activeId={data.config.activeCardId}
        activateDisabled={busy}
        deleteDisabled={busy}
        replaceDisabled={busy}
        loadAvatars={loadCardAvatars}
        requestFavorites={requestCardFavorites}
        onSelect={(id) => void callTool('story_app_update_config', { activeCardId: id })}
        onReplace={(id, name, file) => void handleCardReplace(id, name, file)}
        onDelete={(id) => void callTool('story_app_delete_asset', { kind: 'card', id })}
      />

      {activeCard && renderRegexManager(
        `角色卡正则脚本（${activeCard.name}）`,
        { scope: 'card', targetId: activeCard.id },
        activeCard.regexRevision,
        activeCard.regexScripts,
      )}

      {activeCard && activeCard.helperScripts && activeCard.helperScripts.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div
            className="section-header"
            onClick={() => setShowCardHelperList((v) => !v)}
          >
            <span>
              {showCardHelperList ? '▾' : '▸'} 角色卡助手脚本（{activeCard.name}）
            </span>
            <span className="muted">
              {activeCard.helperScripts.filter((s) => s.enabled).length}/{activeCard.helperScripts.length}
            </span>
          </div>
          {showCardHelperList && (
            <div className="st-prompt-list">
              {activeCard.helperScripts.map((s) => (
                <div
                  key={s.index}
                  className={`st-prompt-row ${s.enabled ? '' : 'disabled'}`}
                >
                  <div className="st-prompt-left">
                    <span className="st-star">⚙</span>
                    <span className="st-prompt-name" title={s.name}>
                      {s.name}
                    </span>
                    <span className="badge">{Math.max(1, Math.round(s.charLength / 1024))} KB</span>
                  </div>
                  <div className="st-prompt-right">
                    <label className="st-switch">
                      <input
                        type="checkbox"
                        checked={s.enabled}
                        onChange={(e) =>
                          callTool('story_app_toggle_card_helper', {
                            cardId: activeCard.id,
                            index: s.index,
                            enabled: e.target.checked,
                          })
                        }
                      />
                      <span className="st-slider" />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
