// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { isIPv4 } from 'node:net';
import type { IncomingMessage } from 'node:http';
import type { ReaderLanCommand, ReaderLanStatus } from '../core/reader-lan.js';
import type { CompanionWebManager } from './companion-web.js';
import type { ReaderOptions } from './codex-reader.js';

export interface ReaderPhone {
  address: string;
  domains: ReaderOptions['domains'];
}

// Pairing grants access to the game. Desktop administration, provider settings,
// file transfers and the shared MCP chunk store stay on the computer.
const gameActions = new Set([
  'bootstrap', 'card_avatars', 'get_card_frontend', 'get_earlier_turns', 'get_turn_stat_data',
  'get_preset_full', 'get_preset_prompt', 'get_worldbook', 'get_regex', 'get_regexes',
  'toggle_preset_prompt', 'select_greeting', 'new_chat_slot', 'switch_chat_slot',
  'set_chat_variables', 'set_scoped_vars', 'set_stat_data', 'edit_floor_field', 'edit_greeting',
  'edit_turn', 'edit_turn_summary', 'rollback_turn', 'swipe_reply', 'prepare_fork',
  'stage_director_input', 'stage_breakline_input', 'cancel_submission', 'get_reader_choice', 'choose_reader_reply',
  'user_personas', 'update_config', 'select_saved_writer', 'get_reader_models', 'set_reader_model', 'reset_reader_writer',
  'reader_plugin', 'reader_font',
].map(name => 'story_app_' + name));

// Only scoped game operations. Configuration, workflow paths and bulk deletion stay on the computer.
const phoneArtRead = new Set(['list', 'asset', 'gallery', 'wardrobe', 'chatCharacters', 'sheetCharacters', 'portraitRoster', 'imageLibrary', 'libraryAsset']);
const phoneArtWrite = new Set(['build', 'plan', 'render', 'renderAll', 'buildCharacter', 'saveHeroProfile', 'renderAvatar']);

export function isPhoneAction(action: string, params?: unknown, artEnabled = true) {
  if (action === 'story_app_restore_builtin') return (params as {whenEmpty?:unknown}|undefined)?.whenEmpty === true;
  if (action === 'story_app_floor_art') {
    const req = (params as { request?: Record<string, unknown> } | undefined)?.request;
    return !!req && typeof req.cardId === 'string' && typeof req.chatSlot === 'string' && typeof req.op === 'string'
      && (phoneArtRead.has(req.op) || (artEnabled && phoneArtWrite.has(req.op)));
  }
  if (action !== 'story_app_delete_chat_slot') return gameActions.has(action);
  // Only accept a specific, versioned save selected in the Continue screen.
  const request = params as Record<string, unknown> | undefined;
  return request?.fromSaveList === true && typeof request.slotId === 'string' &&
    typeof request.expectedStoryKey === 'string' && typeof request.expectedRevision === 'string';
}
export const phoneSettings = new Set([
  'enabled', 'uiScale', 'uiTheme', 'proseFontSize', 'readerTypography', 'proseLineHeight', 'maxReadingWidth',
  'scrollToReplyStart', 'enableRegexBeautify', 'unknownTagMode', 'visibleFloorLimit',
  'statelessPerTurn', 'writerLeaseMaxTurns', 'writerLeaseMaxContextTokens',
  'authorsNote', 'authorsNoteEnabled', 'userName', 'userPersona', 'cooldownTurns',
]);

export function phonePayload(result: Record<string, unknown> | undefined) {
  if (!result?.config) return result;
  const { dataDir, imBridgeStatus, companionWebStatus, versionInfo, analyzerStatus, breaklineSettings, readerWriterSettings, ...game } = result;
  const { imBridge, companionWeb, managedExtensions, ...config } = game.config as Record<string, unknown>;
  // 手机需要版本号来防止误用刚切换的接口。地址、模型和密钥只在电脑端管理。
  const settings = breaklineSettings as import('../core/reader-writer.js').ReaderWriterSettings | undefined;
  const phoneBreakline = settings && {
    configured: Boolean(settings.api), revision: settings.revision, contextTokens: settings.api?.contextTokens,
  };
  const writer = readerWriterSettings as import('../core/reader-writer.js').ReaderWriterSettings | undefined;
  const phoneWriter = writer && {
    provider: writer.provider, revision: writer.revision, hasApiKey: false, codexOnline: writer.codexOnline,
    antigravityOnline: writer.antigravityOnline,
    apiReady: !!writer.api, apiContextTokens: writer.api?.contextTokens,
  };
  return { ...game, phoneBreakline, readerWriterSettings: phoneWriter, config: { ...config, allowExternalApiProxy: false }, managedExtensions: [] };
}

export function isLanAddress(ip: string): boolean {
  return isIPv4(ip) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip);
}

// The phone listener is a different origin from the privileged reader. Never
// accept forwarded hosts or tunnel traffic, even with an existing session.
export function isLanRequest(req: IncomingMessage, phone: ReaderPhone): boolean {
  const host = phone.address + ':' + req.socket.localPort;
  if (Object.keys(req.headers).some(key => /^(?:forwarded$|x-forwarded-|cf-connecting-ip$)/.test(key))) return false;
  return req.headers.host === host && isLanAddress(req.socket.remoteAddress ?? '') &&
    (!req.headers.origin || req.headers.origin === 'http://' + host) &&
    (req.method !== 'POST' || req.headers.origin === 'http://' + host);
}

/** One independently paired listener per running desktop reader. No saved enable flag. */
export class ReaderLan {
  private server?: CompanionWebManager;
  private queue: Promise<unknown> = Promise.resolve();
  private failure?: string;

  constructor(
    private readonly port: number,
    private readonly addresses: () => string[],
    private readonly createPhone: (ip: string) => CompanionWebManager,
  ) {}

  get active() { return this.server; }

  // A double click or a second settings window must not leave an orphan server.
  control(command: ReaderLanCommand): Promise<ReaderLanStatus> {
    const next = this.queue.then(() => this.apply(command));
    this.queue = next.catch(() => {});
    return next;
  }

  private async apply(command: ReaderLanCommand): Promise<ReaderLanStatus> {
    const starting = command === 'start' && !this.server;
    if (command !== 'status') this.failure = undefined;
    if (this.server && (command === 'stop' || !this.addresses().includes(this.server.getStatus().host))) {
      await this.server.stop();
      this.server = undefined;
      if (command !== 'stop') this.failure = '电脑的局域网地址已变更，请重新开启手机访问。';
    }
    if (command === 'start' && !this.server) {
      const address = this.addresses().find(isLanAddress);
      if (!address) {
        this.failure = '没有找到可用的局域网地址。请让电脑接入 Wi-Fi 或有线局域网后重试。';
      } else {
        const phone = this.createPhone(address);
        const status = await phone.syncFromConfig({
          enabled: true, bindMode: 'lan', port: this.port, publicTunnel: false,
        });
        if (status.running && status.qrSvg) {
          this.server = phone;
          this.failure = undefined;
        } else {
          await phone.stop();
          this.failure = status.lastError || '未能生成登录二维码，请重新开启。';
        }
      }
    }
    if (command === 'rotate') this.server?.rotateSecret();
    const status = this.server?.getStatus();
    if (!status?.running) return { running: false, connectedClients: 0, error: this.failure };
    return {
      running: true, connectedClients: status.connectedClients,
      address: status.lanUrls[0], qrSvg: status.qrSvg ?? undefined,
      passcode: this.server?.desktopPairCode(starting || command === 'code' || command === 'rotate'),
    };
  }
}
