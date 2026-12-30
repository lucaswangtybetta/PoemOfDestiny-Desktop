// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { z } from 'zod';
import { authorizeRelayPane } from '../../core/relay-lease.js';
import { resolveCompanionWebConfig } from '../../core/types.js';
import { DEFAULT_SESSION_ID, type ActionContext } from './context.js';
import { APP_ONLY_META } from './registry.js';

type Dependencies = Pick<ActionContext, 'registerAppAction' | 'storage' | 'getHeavySubsystems' | 'buildBootstrapPayload'>;

// 中转回执和待消费输入属于当前服务实例。轮询前先验证窗口租约，避免其他侧栏抢走消息。
export function registerCompanionActions(deps: Dependencies, readerMode = false) {
  const { registerAppAction, storage, getHeavySubsystems, buildBootstrapPayload } = deps;

  if (readerMode) {
    registerAppAction(
      'story_app_reader_lan',
      {
        title: '局域网手机配对',
        inputSchema: { command: z.enum(['status', 'start', 'stop', 'rotate', 'code']).default('status') },
        _meta: APP_ONLY_META,
      },
      async ({ command }) => {
        const lan = getHeavySubsystems().companionWebManager.lan;
        if (!lan) throw new Error('请在电脑端阅读器中开启手机访问。');
        return { content: [], structuredContent: { lan: await lan.control(command) } };
      },
    );
  }

  registerAppAction(
    'story_app_update_companion_web',
    {
      title: 'Update Companion Web PWA Server Settings',
      description: 'Enable/disable or reconfigure the optional Companion PWA web server and public HTTPS tunnel.',
      inputSchema: {
        enabled: z.boolean().optional(),
        bindMode: z.enum(['lan', 'loopback']).optional(),
        port: z.number().int().min(1024).max(65535).optional(),
        publicTunnel: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ enabled, bindMode, port, publicTunnel }) => {
      const current = resolveCompanionWebConfig(storage.getConfig().companionWeb);
      const next = resolveCompanionWebConfig({
        ...current,
        ...(enabled !== undefined ? { enabled } : {}),
        ...(bindMode !== undefined ? { bindMode } : {}),
        ...(port !== undefined ? { port } : {}),
        ...(publicTunnel !== undefined ? { publicTunnel } : {}),
      });
      storage.saveConfig({ companionWeb: next });
      await getHeavySubsystems().companionWebManager.syncFromConfig(next);
      return {
        content: [{ type: 'text', text: next.enabled ? 'Companion web enabled' : 'Companion web disabled' }],
        structuredContent: buildBootstrapPayload(),
      };
    },
  );

  registerAppAction(
    'story_app_rotate_companion_secret',
    {
      title: 'Rotate Companion Web Pairing Code',
      description: 'Generate a new pairing code and invalidate all existing paired phone sessions.',
      inputSchema: {},
      _meta: APP_ONLY_META,
    },
    async () => {
      const companionWebStatus = getHeavySubsystems().companionWebManager.rotateSecret();
      return {
        content: [{ type: 'text', text: 'rotated' }],
        structuredContent: { companionWebStatus },
      };
    },
  );

  let lastReportedRejectedCompanionId = '';

  registerAppAction(
    'story_app_companion_poll_inbox',
    {
      title: 'Poll Companion Web Inbound Queue',
      description:
        'Refreshes desktop sidebar heartbeat for Companion Web and pops the next queued phone turn only for the active /pod window.',
      inputSchema: {
        takeMessage: z.boolean().default(false),
        heartbeat: z.boolean().default(true),
        paneId: z.string().optional(),
        rpRelayToken: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ takeMessage, heartbeat, paneId, rpRelayToken }) => {
      const shared = storage.getSession(DEFAULT_SESSION_ID);
      if (
        shared.lastRejectedCompanionSend &&
        shared.lastRejectedCompanionSend.id !== lastReportedRejectedCompanionId
      ) {
        lastReportedRejectedCompanionId = shared.lastRejectedCompanionSend.id;
        getHeavySubsystems().companionWebManager.reportDesktopSendOutcome(
          shared.lastRejectedCompanionSend.id,
          false,
          shared.lastRejectedCompanionSend.error,
        );
      }
      const auth = authorizeRelayPane(shared, storage.getConfig(), { paneId, rpRelayToken });
      if (auth.sessionDirty) {
        storage.saveSession(shared);
      }
      if (auth.authorized && heartbeat) {
        getHeavySubsystems().companionWebManager.recordDesktopRelayHeartbeat();
      } else if (!auth.authorized && auth.reason === 'rp_not_bound') {
        getHeavySubsystems().companionWebManager.clearDesktopRelayHeartbeat();
      }
      const message =
        auth.authorized && takeMessage && heartbeat
          ? getHeavySubsystems().companionWebManager.popNextPendingInput()
          : null;
      return {
        content: [{ type: 'text', text: message ? 'message' : 'empty' }],
        structuredContent: {
          message,
          relayAuthorized: auth.authorized,
          ...(auth.reason ? { relayReason: auth.reason } : {}),
          companionWebStatus: getHeavySubsystems().companionWebManager.getStatus(),
        },
      };
    },
  );

  registerAppAction(
    'story_app_companion_report_result',
    {
      title: 'Report Companion Turn Relay Outcome',
      description: 'Reports desktop delivery failure back to the paired mobile PWA so it can unblock its composer.',
      inputSchema: {
        id: z.string(),
        ok: z.boolean(),
        error: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ id, ok, error }) => {
      getHeavySubsystems().companionWebManager.reportDesktopSendOutcome(id, ok, error);
      return {
        content: [{ type: 'text', text: ok ? 'ok' : 'reported_error' }],
        structuredContent: { ok: true },
      };
    },
  );
}
