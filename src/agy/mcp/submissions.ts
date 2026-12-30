// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { z } from 'zod';
import { reconcileReaderMacros } from '../../core/managed-preset.js';
import type { WriterTarget } from '../../core/reader-writer.js';
import type { ReaderWriter } from '../codex-writer.js';
import { listWriterModels, writeWithApi } from '../openai-writer.js';
import { probeInput, probeWriterSettings, providerInput } from '../reader-writer-settings.js';
import { clearStagedSubmission, clearTurnHandoff } from '../../core/story-turn-handoff.js';
import { matchesPromptSnapshot } from '../submission-scope.js';
import { DEFAULT_SESSION_ID, getActiveStoryKey, type ActionContext } from './context.js';
import { APP_ONLY_META } from './registry.js';

type Dependencies = Pick<ActionContext, 'registerAppAction' | 'buildBootstrapPayload' | 'storage' | 'storyLog' | 'getHeavySubsystems'> & {readerMode?: boolean; writer?: ReaderWriter};

// The local reader dispatches the stored submission to its selected writer.
export function registerSubmissionActions(deps: Dependencies) {
  const { registerAppAction, storage, storyLog, getHeavySubsystems } = deps;

  // Distinct action names make older backends reject the pink button instead
  // of silently ignoring a new optional flag and sending to the default writer.
  const registerInput = (target: WriterTarget) => registerAppAction(
    target === 'breakline' ? 'story_app_stage_breakline_input' : 'story_app_stage_director_input',
    {
      title: target === 'breakline' ? 'Send one action to the breakline API' : 'Stage Real User Input for Director Mode',
      description: target === 'breakline'
        ? 'Send this turn only to the configured breakline API. The primary writer stays selected for ordinary sends.'
        : 'Stages the real user turn text and any pre-generation helper-script prompt injections locally so the side-pane reader can send only a minimal floor-trigger signal to the main director chat.',
      inputSchema: {
        text: z.string().optional(),
        sendToWriter: target === 'breakline' ? z.literal(true) : z.boolean().optional(),
        writerRevision: z.string().max(64).optional(),
        presetMacros: z.object({
          presetId: z.string().min(1).max(256),
          values: z.array(z.tuple([z.string().max(164), z.string().max(256000)])).max(512),
          variables: z.array(z.tuple([z.string().max(160), z.string().max(256000)])).max(256),
        }).optional(),
        submissionId: z.string().uuid().optional(),
        expected: z.object({
          cardId: z.string(), chatSlot: z.string(), turnId: z.string().nullable(),
        }).optional(),
        paneId: z.string().optional(),
        companionId: z.string().optional(),
        promptsOnly: z.boolean().optional(),
        source: z.enum(['ui', 'im']).optional(),
        imTarget: z.object({
          provider: z.enum(['telegram', 'feishu', 'discord', 'matrix']),
          chatId: z.string(),
          receiveIdType: z.enum(['chat_id', 'open_id']).optional(),
          replyToMessageId: z.string().optional(),
        }).optional(),
        injectedPrompts: z.array(z.object({
          id: z.string(),
          content: z.string(),
          native: z.boolean().optional(),
          preserveOrder: z.boolean().optional(),
          position: z.string().optional(),
          depth: z.number().optional(),
          role: z.enum(['system', 'user', 'assistant']).optional(),
          should_scan: z.boolean().optional(),
        })).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ text, sendToWriter, writerRevision, submissionId, expected, paneId, companionId, promptsOnly, source, imTarget, injectedPrompts, presetMacros }) => {
      if (target === 'breakline' && storage.getConfig().readerBreaklineEnabled === false) {
        return { isError: true, content: [{ type: 'text', text: '破线发送已关闭，请先在电脑端启用。' }] };
      }
      const trimmed = (text ?? '').trim();
      if (presetMacros && (!deps.readerMode || presetMacros.presetId !== storage.getConfig().activePresetId ||
          JSON.stringify(presetMacros).length > 512000)) {
        return { isError:true, content:[{type:'text',text:'预设已切换或本轮助手设置过长，请核对预设后重试。'}] };
      }
      const cleanedPrompts = (injectedPrompts ?? []).filter((p) => p && typeof p.content === 'string' && p.content.trim().length > 0);
      if ((deps.readerMode || expected || cleanedPrompts.some(p => p.native)) &&
          (!expected || !submissionId || !trimmed || !matchesPromptSnapshot(storage.getConfig(), storyLog, expected))) {
        return { isError: true, content: [{ type: 'text', text: '本轮提交信息不完整，或楼层、存档已切换，已取消暂存。' }] };
      }
      const now = Date.now();
      const session = storage.getSession(DEFAULT_SESSION_ID);
      if (sendToWriter && (!deps.writer || !deps.readerMode || source !== 'ui' || !submissionId || !storage.getConfig().enabled)) {
        return { isError:true, content:[{ type:'text', text:'请先在酒馆中启用演绎再发送。' }] };
      }
      if (deps.readerMode && (promptsOnly || session.stagedSubmissionId)) {
        return { isError:true, content:[{ type:'text', text:'已有待处理行动，请先核对写手状态。' }] };
      }
      // Stage ONLY into stagedSidePaneInput (never pendingDirectorInput directly) so unbound / failed sends
      // can never hijack unrelated sessions or subagents; PreInvocation promotes it only after verifying rpModeActive.
      if (!promptsOnly) {
        session.stagedSidePaneInput = trimmed || undefined;
        session.stagedSidePaneInputAt = trimmed ? now : undefined;
        session.stagedSubmissionId = trimmed ? submissionId : undefined;
        session.readerWriterId = sendToWriter ? submissionId : undefined;
        session.readerWriterTarget = sendToWriter ? target : undefined;
        session.stagedPaneId = trimmed ? paneId?.trim() || undefined : undefined;
        session.stagedCompanionId = trimmed ? companionId?.trim() || undefined : undefined;
        session.lastTurnSource = source ?? 'ui';
        session.lastTurnImTarget = source === 'im' ? imTarget : undefined;
      }
      if (sendToWriter && presetMacros && expected) {
        const config = storage.getConfig();
        const preset = storage.getPreset(presetMacros.presetId);
        if (preset) presetMacros = reconcileReaderMacros(presetMacros,preset,{
          user:config.userName || 'User',char:storage.getCard(expected.cardId)?.name ?? '',vars:session.variables,
        },session.scopedVariables,getActiveStoryKey(config));
      }
      session.stagedScriptPromptScope = (cleanedPrompts.length > 0 || deps.readerMode) && expected && submissionId
        ? { ...expected, submissionId, text: trimmed, ...(presetMacros ? {presetMacros} : {}) }
        : undefined;
      session.stagedScriptPrompts = cleanedPrompts.length > 0 ? cleanedPrompts : undefined;
      session.stagedScriptPromptsAt = cleanedPrompts.length > 0 ? now : undefined;
      storage.saveSession(session);
      if (deps.writer && sendToWriter && submissionId) {
        try {
          const status = deps.writer.send(submissionId, writerRevision, target);
          return {content:[{type:'text',text:'writer started'}], structuredContent:{ok:true,readerWriter:status}};
        } catch (error) {
          clearStagedSubmission(session);
          storage.saveSession(session);
          throw error;
        }
      }
      // The side pane only holds the latest 200 turns, so it cannot number the next floor on its own.
      // Count the whole log here so its trigger signal matches the index the next commit will get.
      const nextTurnIndex = promptsOnly ? undefined : storyLog.readTurns(getActiveStoryKey(storage.getConfig())).length + 1;
      // IM process output (relay / sidebar path): post the quiet "正在构思…" placeholder for this floor.
      if (!promptsOnly && source === 'im' && imTarget) {
        void getHeavySubsystems().imProgress.emitImProcessStage(storage, 'started', { target: imTarget, ...(nextTurnIndex ? { floor: nextTurnIndex } : {}) }).catch(
          () => undefined,
        );
      }
      return {
        content: [{ type: 'text', text: 'staged' }],
        structuredContent: {
          ok: true,
          promptCount: cleanedPrompts.length,
          ...(nextTurnIndex !== undefined ? { nextTurnIndex } : {}),
        },
      };
    },
  );

  registerInput('primary');
  if (deps.writer) {
    registerInput('breakline');
    const writer = deps.writer;
    registerAppAction(
      'story_app_get_writer_trace',
      {title:'查看反重力本轮收发',inputSchema:{submissionId:z.string().uuid()},_meta:APP_ONLY_META},
      ({submissionId}) => ({content:[],structuredContent:{...writer.readTrace(submissionId)}}),
    );
    const choice = {submissionId:z.string().uuid(), index:z.number().int().nonnegative()};
    registerAppAction(
      'story_app_get_reader_choice',
      {title:'Preview an uncommitted API reply', inputSchema:choice, _meta:APP_ONLY_META},
      ({submissionId,index}) => ({
        content:[], structuredContent:{text:writer.previewChoice(submissionId,index)},
      }),
    );
    registerAppAction(
      'story_app_choose_reader_reply',
      {title:'Save the selected story reply', inputSchema:choice, _meta:APP_ONLY_META},
      async ({submissionId,index}) => {
        await writer.choose(submissionId,index);
        return {content:[], structuredContent:deps.buildBootstrapPayload()};
      },
    );
    registerAppAction(
      'story_app_select_saved_writer',
      {title: '选择已配置的正文写手', inputSchema: {
        provider: providerInput.provider, revision: providerInput.revision,
      }, _meta: APP_ONLY_META},
      ({ provider, revision }) => {
        writer.selectSavedProvider(provider, revision);
        return { content: [], structuredContent: deps.buildBootstrapPayload() };
      },
    );
    for (const target of ['primary', 'breakline'] as const) {
      registerAppAction(
        target === 'breakline' ? 'story_app_set_breakline_api' : 'story_app_set_reader_provider',
        {title:'Save the local reader writer', inputSchema:providerInput, _meta:APP_ONLY_META},
        input => {
          writer.configure(input, target);
          return {content:[], structuredContent:deps.buildBootstrapPayload()};
        },
      );
      registerAppAction(
        target === 'breakline' ? 'story_app_probe_breakline_api' : 'story_app_probe_reader_api',
        {title:'Check reader API without story data', inputSchema:probeInput, _meta:APP_ONLY_META},
        async (input, {signal}) => {
          const connection = probeWriterSettings(storage.rootDir, input, target);
          const timeout = AbortSignal.any([signal, AbortSignal.timeout(input.probe === 'models' ? 30_000 : 60_000)]);
          if (input.probe === 'models') {
            const models = await listWriterModels(connection, timeout);
            return {content:[], structuredContent:{models}};
          }
          await writeWithApi(connection, null, timeout);
          return {content:[], structuredContent:{ok:true}};
        },
      );
    }
    registerAppAction(
      'story_app_get_reader_models',
      {title:'List local writer models', inputSchema:{provider:z.enum(['codex','antigravity']).optional()}, _meta:APP_ONLY_META},
      async ({provider}) => ({content:[], structuredContent:{...await writer.models(provider)}}),
    );
    registerAppAction(
      'story_app_set_reader_model',
      {title:'Choose a model and effort for the reader writer', inputSchema:{
        model:z.string().max(200), effort:z.string().max(64),
        provider:z.enum(['codex','antigravity']).optional(), revision:providerInput.revision.optional(),
      }, _meta:APP_ONLY_META},
      async ({model,effort,provider,revision}) => {
        await writer.selectModel(model,effort,provider,revision);
        return {content:[{type:'text',text:'writer settings saved'}],structuredContent:deps.buildBootstrapPayload()};
      },
    );
  }

  if (deps.writer) registerAppAction(
    'story_app_reset_reader_writer',
    {title:'Forget the current Codex writer', inputSchema:{}, _meta:APP_ONLY_META},
    () => {
      deps.writer!.reset();
      return {content:[{type:'text',text:'writer reset'}],structuredContent:deps.buildBootstrapPayload()};
    },
  );

  registerAppAction(
    'story_app_cancel_submission',
    {
      title: 'Cancel precisely one sidebar submission',
      inputSchema: { submissionId: z.string().uuid() },
      _meta: APP_ONLY_META,
    },
    async ({ submissionId }) => {
      const session = storage.getSession(DEFAULT_SESSION_ID);
      const activeMatches = submissionId === session.activeSubmissionId;
      const stagedId = session.stagedScriptPromptScope?.submissionId ?? session.stagedSubmissionId;
      const stagedMatches = submissionId === stagedId;
      // An old pane or a delayed click must not invalidate a newer/other turn.
      const canceled = (activeMatches && (!stagedId || stagedMatches)) ||
        (stagedMatches && (!session.activeSubmissionId || activeMatches || Boolean(session.stagedScriptPromptScope)));
      if (canceled) {
        if (!activeMatches && session.stagedScriptPromptScope) clearStagedSubmission(session);
        else clearTurnHandoff(session);
        storage.saveSession(session);
        deps.writer?.cancel(submissionId);
      }
      return {
        content: [{ type: 'text', text: canceled ? 'submission canceled' : 'submission no longer active' }],
        structuredContent: { canceled },
      };
    },
  );
}
