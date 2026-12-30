import { z } from 'zod';
import { fieldKinds } from '../../core/floor-fields.js';
import type { CharacterCard, Lorebook, StoryTurn } from '../../core/types.js';
import { updateFloorField } from '../floor-field-update.js';
import { DEFAULT_SESSION_ID, getActiveStoryKey, type ActionContext } from './context.js';
import { APP_ONLY_META } from './registry.js';

type Dependencies = Pick<
  ActionContext,
  'registerAppAction' | 'storyLog' | 'storage' | 'getHeavySubsystems' | 'buildBootstrapPayload'
> & {
  initCardMvuIfEmpty: (
    card: CharacterCard,
    user: string,
    index: number,
    books: Lorebook[],
  ) => Record<string, unknown>;
};

export function registerFloorFieldActions({
  registerAppAction,
  storyLog,
  storage,
  getHeavySubsystems,
  buildBootstrapPayload,
  initCardMvuIfEmpty,
}: Dependencies) {
  registerAppAction(
    'story_app_edit_floor_field',
    {
      title: '编辑本楼原文字段',
      inputSchema: {
        turnId: z.string().min(1),
        kind: z.enum(fieldKinds),
        ordinal: z.number().int().nonnegative(),
        original: z.string(),
        raw: z.string(),
        expected: z.object({
          cardId: z.string().min(1),
          chatSlot: z.string().min(1),
          index: z.number().int().positive(),
          revision: z.string().min(1),
        }),
      },
      _meta: APP_ONLY_META,
    },
    ({ turnId, expected, ...edit }) => {
      const { cardId, chatSlot, revision } = expected;
      const config = storage.getConfig();
      const key = getActiveStoryKey(config);
      const changed = () => new Error('存档或楼层已变化，未覆盖新版。请保留草稿，重新打开原文。');
      function checkScope() {
        const current = storage.getConfig();
        if (
          current.activeCardId !== cardId ||
          (current.activeChatSlots?.[cardId] || 'default') !== chatSlot ||
          storyLog.getFileRevision(key)?.revision !== revision
        )
          throw changed();
        const session = storage.getSession(DEFAULT_SESSION_ID);
        if (
          session.readerWriterId ||
          session.stagedSidePaneInput ||
          getHeavySubsystems().imDispatcher.isDirectorBusy(storage)
        ) {
          throw new Error('写手正在处理本轮，请等回复结束或取消发送后再保存。');
        }
        return session;
      }
      checkScope();
      const turns = storyLog.readTurns(key, true);
      const matching = turns.filter((t) => t.turnId === turnId);
      const turn = matching[0];
      if (
        matching.length !== 1 ||
        turn.userOnly ||
        turn.index !== expected.index ||
        storyLog.pendingSwipe(key, turns)
      )
        throw changed();
      const latest = turn === turns.at(-1);
      const card = storage.getCard(cardId);
      const user = turn.userName || config.userName || 'User';
      let base: StoryTurn['statData'];
      if (edit.kind === 'status') {
        for (let i = turns.indexOf(turn) - 1; i >= 0; i--) {
          const prev = turns[i];
          if (prev.statData && (prev.statDataReplaced || Object.keys(prev.statData).length)) {
            base = prev.statData;
            break;
          }
        }
        if (!base && card)
          base = initCardMvuIfEmpty(
            card,
            user,
            config.activeGreetingIndices?.[key] ?? 0,
            (config.activeLorebookIds ?? [])
              .map((id) => storage.getLorebook(id))
              .filter((b): b is Lorebook => !!b),
          );
      }
      const session = checkScope();
      const result = updateFloorField(turn, edit, base ?? {}, latest ? session.statData : undefined, {
        userName: user,
        charName: card?.name,
      });
      const { updated } = result;
      if (updated !== turn) {
        // Only a change on the current reply moves the live clock. Earlier snapshots remain independent.
        if (latest && result.live) {
          session.statData = result.live;
          session.lastCommittedMvuSignature = cardId + '#' + chatSlot + '|' + result.signature;
        }
        session.storyContextEpoch = (session.storyContextEpoch ?? 0) + 1;
        session.writerLease = undefined;
        checkScope();
        storyLog.saveFloorEdit(key, updated, revision);
        const written = storyLog.getFileRevision(key)?.revision;
        try {
          storage.saveSession(session);
        } catch (error) {
          if (written) storyLog.saveFloorEdit(key, turn, written);
          throw error;
        }
      }
      const { statData: _stats, mvuCommands: _commands, ...editedFloor } = updated;
      return {
        content: [{ type: 'text', text: '已保存第 #' + turn.index + ' 楼' }],
        structuredContent: { ...buildBootstrapPayload(), saved: true, editedFloor },
      };
    },
  );
}
