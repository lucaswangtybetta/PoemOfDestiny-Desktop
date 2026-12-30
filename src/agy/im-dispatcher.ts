import type { TavernStorage } from '../core/storage.js';
import { resolveImBridgeConfig } from '../core/types.js';
import { ImInboundListener } from './im-channels.js';
import { enqueueInboundImMessage, hasImProviderCredentials, isSidecarAlive } from './im-delivery.js';
import {
  handleDiscordComponentInteraction,
  markDiscordInboundAccepted,
  tryHandleImSlashCommand,
} from './im-commands.js';

// 保留旧的入口供宿主和现有调用方使用。命令处理器直接依赖投递模块，避免与监听器互相加载。
export * from './im-delivery.js';

/**
 * Manages the in-process IM inbound listener inside mcp-server.ts as the Sidebar Relay fallback.
 * Automatically yields to the external Sidecar whenever a fresh sidecar heartbeat is detected in `auto` mode.
 */
export class ImRelayManager {
  private readonly listener: ImInboundListener;
  private syncTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly storage: TavernStorage) {
    this.listener = new ImInboundListener({
      onMessage: async (msg) => {
        if (await tryHandleImSlashCommand(this.storage, msg)) return;
        const res = enqueueInboundImMessage(this.storage, msg);
        if (res.accepted) {
          void markDiscordInboundAccepted(this.storage, msg);
        }
      },
      onDiscordInteraction: async (interaction) => {
        await handleDiscordComponentInteraction(this.storage, interaction);
      },
      onStateChange: (state, error) => {
        this.storage.updateImRuntime((cur) => ({
          ...cur,
          activeInboundOwner: state === 'idle' ? (isSidecarAlive(cur) ? 'sidecar' : 'none') : 'relay',
          connectionState: state,
          connectionError: error,
        }));
      },
      onTelegramOffset: (updateId) => {
        this.storage.updateImRuntime((cur) => ({
          ...cur,
          telegramLastUpdateId: Math.max(cur.telegramLastUpdateId ?? 0, updateId),
        }));
      },
      onMatrixNextBatch: (nextBatch) => {
        this.storage.updateImRuntime((cur) => ({
          ...cur,
          matrixNextBatch: nextBatch,
        }));
      },
    });
  }

  startWatchLoop(): void {
    if (this.syncTimer) return;
    this.syncNow();
    this.syncTimer = setInterval(() => this.syncNow(), 5_000);
    this.syncTimer.unref?.();
  }

  stop(): void {
    if (this.syncTimer) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.listener.isRunning()) {
      this.listener.stop();
    }
  }

  syncNow(): void {
    const config = resolveImBridgeConfig(this.storage.getConfig().imBridge);
    if (!config.enabled || !config.inboundEnabled || config.inboundMode === 'outbound_only') {
      if (this.listener.isRunning()) {
        this.listener.stop();
      }
      return;
    }

    const runtime = this.storage.getImRuntime();
    const secrets = this.storage.getImSecrets();
    const sidecarOnline = isSidecarAlive(runtime);

    const shouldRunRelay =
      config.inboundMode === 'relay' || (config.inboundMode === 'auto' && !sidecarOnline);

    if (!shouldRunRelay) {
      if (this.listener.isRunning()) {
        this.listener.stop();
      }
      return;
    }

    if (!hasImProviderCredentials(config, secrets)) {
      if (this.listener.isRunning()) this.listener.stop();
      return;
    }

    this.listener.start(config, secrets, {
      telegramLastUpdateId: runtime.telegramLastUpdateId ?? 0,
      matrixNextBatch: runtime.matrixNextBatch,
    });
  }
}
