import { z } from 'zod';
import { authorizeRelayPane } from '../../core/relay-lease.js';
import { resolveImBridgeConfig, type ImBridgeConfig } from '../../core/types.js';
import { DEFAULT_SESSION_ID, type ActionContext } from './context.js';
import { APP_ONLY_META } from './registry.js';

type Dependencies = Pick<ActionContext, 'registerAppAction' | 'storage' | 'getHeavySubsystems' | 'buildBootstrapPayload'>;

export function registerImActions(deps: Dependencies) {
  const { registerAppAction, storage, getHeavySubsystems, buildBootstrapPayload } = deps;

  registerAppAction(
    'story_app_update_im_bridge',
    {
      title: 'Update External IM Bridge Config & Secrets',
      description:
        'Persist external IM two-way bridge settings (Telegram/Feishu/Discord/Matrix) in config.json and isolate tokens/secrets in im-secrets.json.',
      inputSchema: {
        imBridge: z.object({
          enabled: z.boolean().optional(),
          provider: z.enum(['telegram', 'feishu', 'discord', 'matrix']).optional(),
          inboundMode: z.enum(['auto', 'sidecar', 'relay', 'outbound_only']).optional(),
          inboundEnabled: z.boolean().optional(),
          outboundEnabled: z.boolean().optional(),
          onlyReplyToImTurns: z.boolean().optional(),
          processOutput: z.boolean().optional(),
          outputFormat: z.object({
            mode: z.enum(['clean', 'raw', 'summary']).optional(),
            includeThinking: z.boolean().optional(),
            includeHeader: z.boolean().optional(),
            includeStats: z.boolean().optional(),
            statsDetail: z.enum(['mvu', 'basic']).optional(),
            includeOptions: z.boolean().optional(),
            includeSummary: z.boolean().optional(),
            stripHtmlWidgets: z.boolean().optional(),
            stripCustomTags: z.boolean().optional(),
            maxChunkChars: z.number().int().min(500).max(4096).optional(),
          }).optional(),
          telegram: z.object({
            apiBaseUrl: z.string().optional(),
            defaultChatId: z.string().optional(),
            allowedChatIds: z.array(z.string()).optional(),
            pollTimeoutSec: z.number().int().min(5).max(50).optional(),
          }).optional(),
          feishu: z.object({
            domain: z.enum(['feishu', 'lark']).optional(),
            appId: z.string().optional(),
            defaultChatId: z.string().optional(),
            defaultReceiveIdType: z.enum(['chat_id', 'open_id']).optional(),
            allowedChatIds: z.array(z.string()).optional(),
          }).optional(),
          discord: z.object({
            apiBaseUrl: z.string().optional(),
            gatewayUrl: z.string().optional(),
            defaultChannelId: z.string().optional(),
            allowedChannelIds: z.array(z.string()).optional(),
            allowedUserIds: z.array(z.string()).optional(),
            displayStyle: z.enum(['prose', 'embed', 'plain']).optional(),
            useEmbeds: z.boolean().optional(),
            quoteDialogue: z.boolean().optional(),
            spoilerThinking: z.boolean().optional(),
            attachAvatar: z.boolean().optional(),
            enableButtons: z.boolean().optional(),
            enableTypingFeedback: z.boolean().optional(),
            embedColor: z.number().int().min(0).max(0xffffff).optional(),
          }).optional(),
          matrix: z.object({
            homeserverUrl: z.string().optional(),
            botUserId: z.string().optional(),
            defaultRoomId: z.string().optional(),
            allowedRoomIds: z.array(z.string()).optional(),
            allowedSenderIds: z.array(z.string()).optional(),
            syncTimeoutMs: z.number().int().min(5000).max(50000).optional(),
          }).optional(),
        }).optional(),
        telegramBotToken: z.string().optional(),
        clearTelegramBotToken: z.boolean().optional(),
        feishuAppSecret: z.string().optional(),
        clearFeishuAppSecret: z.boolean().optional(),
        discordBotToken: z.string().optional(),
        clearDiscordBotToken: z.boolean().optional(),
        matrixAccessToken: z.string().optional(),
        clearMatrixAccessToken: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({
      imBridge,
      telegramBotToken,
      clearTelegramBotToken,
      feishuAppSecret,
      clearFeishuAppSecret,
      discordBotToken,
      clearDiscordBotToken,
      matrixAccessToken,
      clearMatrixAccessToken,
    }) => {
      if (imBridge) {
        const current = resolveImBridgeConfig(storage.getConfig().imBridge);
        const merged: ImBridgeConfig = resolveImBridgeConfig({
          ...current,
          ...imBridge,
          outputFormat: { ...current.outputFormat, ...(imBridge.outputFormat ?? {}) },
          telegram: { ...current.telegram, ...(imBridge.telegram ?? {}) },
          feishu: { ...current.feishu, ...(imBridge.feishu ?? {}) },
          discord: { ...current.discord, ...(imBridge.discord ?? {}) },
          matrix: { ...current.matrix, ...(imBridge.matrix ?? {}) },
        });
        storage.saveConfig({ imBridge: merged });
      }
      if (clearTelegramBotToken) {
        storage.saveImSecrets({ telegramBotToken: '' });
      } else if (telegramBotToken !== undefined && telegramBotToken.trim().length > 0) {
        storage.saveImSecrets({ telegramBotToken: telegramBotToken.trim() });
      }
      if (clearFeishuAppSecret) {
        storage.saveImSecrets({ feishuAppSecret: '' });
      } else if (feishuAppSecret !== undefined && feishuAppSecret.trim().length > 0) {
        storage.saveImSecrets({ feishuAppSecret: feishuAppSecret.trim() });
      }
      if (clearDiscordBotToken) {
        storage.saveImSecrets({ discordBotToken: '' });
      } else if (discordBotToken !== undefined && discordBotToken.trim().length > 0) {
        storage.saveImSecrets({ discordBotToken: discordBotToken.trim() });
      }
      if (clearMatrixAccessToken) {
        storage.saveImSecrets({ matrixAccessToken: '' });
      } else if (matrixAccessToken !== undefined && matrixAccessToken.trim().length > 0) {
        storage.saveImSecrets({ matrixAccessToken: matrixAccessToken.trim() });
      }
      getHeavySubsystems().imRelayManager.syncNow();
      return {
        content: [{ type: 'text', text: 'im bridge updated' }],
        structuredContent: buildBootstrapPayload(),
      };
    },
  );

  registerAppAction(
    'story_app_im_test_send',
    {
      title: 'Send External IM Connectivity Test',
      description: 'Send a test message to the configured Telegram/Feishu/Discord/Matrix target and return the delivery result.',
      inputSchema: {},
      _meta: APP_ONLY_META,
    },
    async () => {
      const result = await getHeavySubsystems().imDispatcher.sendImTestMessage(storage);
      return {
        content: [{ type: 'text', text: result.detail }],
        structuredContent: {
          ok: result.ok,
          detail: result.detail,
          chunksSent: result.chunksSent,
          imBridgeStatus: getHeavySubsystems().imDispatcher.buildSanitizedImBridgeStatus(storage),
        },
        ...(result.ok ? {} : { isError: true }),
      };
    },
  );

  registerAppAction(
    'story_app_im_poll_inbox',
    {
      title: 'Poll External IM Inbound Relay Queue',
      description:
        'Refreshes sidebar relay heartbeat; pops the next queued inbound only when the sidebar belongs to the active /pod window and is ready.',
      inputSchema: {
        takeMessage: z.boolean().default(false),
        paneId: z.string().optional(),
        rpRelayToken: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ takeMessage, paneId, rpRelayToken }) => {
      const shared = storage.getSession(DEFAULT_SESSION_ID);
      const auth = authorizeRelayPane(shared, storage.getConfig(), { paneId, rpRelayToken });
      if (auth.sessionDirty) {
        storage.saveSession(shared);
      }
      if (auth.authorized) {
        storage.updateImRuntime((cur) => ({
          ...cur,
          relayHeartbeatAt: Date.now(),
        }));
      }
      getHeavySubsystems().imRelayManager.syncNow();
      // Mirror the story-director's latest playful progress note onto the IM progress line (relay poll tick).
      await getHeavySubsystems().imProgress.syncImProgressFromTranscript(storage).catch(() => undefined);
      const status = getHeavySubsystems().imDispatcher.buildSanitizedImBridgeStatus(storage);
      const shouldPopForRelay = auth.authorized && takeMessage && status.effectiveOwner === 'relay';
      const message = shouldPopForRelay ? getHeavySubsystems().imDispatcher.popNextReadyInboundMessage(storage) : null;
      return {
        content: [{ type: 'text', text: message ? 'message' : 'empty' }],
        structuredContent: {
          message,
          relayAuthorized: auth.authorized,
          ...(auth.reason ? { relayReason: auth.reason } : {}),
          imBridgeStatus: getHeavySubsystems().imDispatcher.buildSanitizedImBridgeStatus(storage),
        },
      };
    },
  );
}
