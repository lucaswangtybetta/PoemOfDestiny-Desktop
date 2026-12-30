// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createReaderOptions } from '../src/agy/codex-reader.js';
import { CompanionWebManager, discoverLanIpv4Addresses } from '../src/agy/companion-web.js';
import { isLanAddress, isLanRequest, isPhoneAction, phonePayload, ReaderLan } from '../src/agy/reader-lan.js';
import { computeCompanionAuthProof, decryptCompanionJson, deriveCompanionKeys, encryptCompanionJson } from '../src/core/companion-crypto.js';
import { TavernStorage } from '../src/core/storage.js';
import { welcomeMedia } from '../src/core/welcome-media.js';
import { useMediaFixture } from './fixtures/welcome-files.js';

useMediaFixture();

const domains = () => ({ resourceDomains: [], frameDomains: [], connectDomains: [] });
afterEach(() => { vi.restoreAllMocks(); });

describe('局域网设置', () => {
  it('limits direct connections to a private network and the advertised origin', () => {
    expect(['10.0.0.1', '172.16.0.2', '172.31.35.6', '192.168.2.4'].every(isLanAddress)).toBe(true);
    for (const ip of ['127.0.0.1', '0.0.0.0', '172.15.1.1', '172.32.1.1', '192.168.2.999',
      '198.18.0.1', '100.64.0.1', '169.254.0.8', '203.0.113.33', '::1']) expect(isLanAddress(ip)).toBe(false);
    const phone = { address: '192.168.2.4', domains };
    const host = phone.address + ':18767';
    const allowed = (origin: string, remoteAddress = '192.168.2.11', target = host) => isLanRequest({
      headers: { host: target, origin }, method: 'POST', socket: { remoteAddress, localPort: 18767 },
    } as IncomingMessage, phone);
    expect(allowed('http://' + host)).toBe(true);
    expect(allowed('')).toBe(false);
    expect(allowed('http://localhost')).toBe(false);
    expect(allowed('http://' + host, '203.0.113.44')).toBe(false);
    expect(allowed('http://' + host, undefined, '127.0.0.1:18766')).toBe(false);
  });

  it('ignores virtual adapters and stays off without a usable LAN', async () => {
    const entry = (address: string) => [{ address, family: 'IPv4', internal: false }] as os.NetworkInterfaceInfo[];
    vi.spyOn(os, 'networkInterfaces').mockReturnValue({
      'vEthernet (WSL)': entry('172.17.0.1'), 'WireGuard': entry('10.0.0.5'),
      'NodeBabyLink': entry('10.2.0.1'), 'WLAN': entry('192.168.8.15'),
    });
    expect(discoverLanIpv4Addresses(true)).toEqual(['192.168.8.15']);
    const create = vi.fn(() => { throw Error('unexpected bind'); });
    const lan = new ReaderLan(18767, () => ['100.64.1.4', '127.0.0.1'], create);
    expect(await lan.control('status')).toEqual({ running: false, connectedClients: 0 });
    expect((await lan.control('start')).error).toContain('局域网地址');
    expect(create).not.toHaveBeenCalled();
  });

  it('keeps desktop controls and provider administration out of game sessions', () => {
    const selection = { fromSaveList: true, slotId: 'two', expectedStoryKey: 'hero__slot_two', expectedRevision: 'r2' };
    expect(isPhoneAction('story_app_delete_chat_slot', selection)).toBe(true);
    expect(isPhoneAction('story_app_delete_chat_slot', { ...selection, expectedRevision: undefined })).toBe(false);
    expect(isPhoneAction('story_app_delete_chat_slot', { ...selection, fromSaveList: false })).toBe(false);
    for (const action of ['reader_lan', 'set_reader_provider', 'probe_reader_api', 'proxy_chat_api',
      'set_breakline_api', 'probe_breakline_api',
      'floor_art', 'update_companion_web', 'rotate_companion_secret', 'delete_chat_slot', 'upload_chunk',
      'save_export', 'update_im_bridge', 'install_update', 'unknown_future_action']) {
      expect(isPhoneAction('story_app_' + action)).toBe(false);
    }
    for (const action of ['bootstrap', 'new_chat_slot', 'switch_chat_slot', 'stage_director_input', 'stage_breakline_input',
      'get_reader_choice', 'choose_reader_reply', 'cancel_submission']) expect(isPhoneAction('story_app_' + action)).toBe(true);
    const art = (op: string, enabled = true) => isPhoneAction('story_app_floor_art', {
      request: { op, cardId: 'hero', chatSlot: 'default' },
    }, enabled);
    for (const op of ['build','plan','render','renderAll','buildCharacter','renderAvatar','saveHeroProfile']) {
      expect(art(op)).toBe(true);
      expect(art(op, false)).toBe(false);
    }
    for (const op of ['gallery','list','asset','libraryAsset','wardrobe','portraitRoster','imageLibrary','chatCharacters'])
      expect(art(op, false)).toBe(true);
    for (const op of ['open','settings','save','reset','comfyList','models','catalog','saveCard','removeCard','deleteImages'])
      expect(art(op)).toBe(false);
    expect(isPhoneAction('story_app_floor_art', {request:{op:'build'}})).toBe(false);
    const original = { dataDir: '/local', companionWebStatus: { pairUrl: 'private' }, imBridgeStatus: {},
      breaklineSettings: { revision: 'r1', api: { contextTokens: 8000, apiKey: 'private', baseUrl: 'http://127.0.0.1:9000/v1', model: 'private' } },
      managedExtensions: ['local'], config: { companionWeb: {}, imBridge: {}, userName: '旅人', allowExternalApiProxy: true } };
    expect(phonePayload(original)).toEqual({
      phoneBreakline: { configured: true, revision: 'r1', contextTokens: 8000 },
      config: { userName: '旅人', allowExternalApiProxy: false }, managedExtensions: [] });
    expect(original.config.allowExternalApiProxy).toBe(true);
  });

  // Explicitly opt in to an actual LAN socket. Never expose the production library in a test.
  it.runIf(process.env.TAVERN_VERIFY_LAN === '1')('pairs a temporary reader, revokes sessions, and closes the socket', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-verify-lan-'));
    const reader = createReaderOptions(dir, domains);
    const manager = new CompanionWebManager({
      reader, storage: new TavernStorage(dir), getRuntimeVersion: () => 'test',
      loadAppHtml: () => '<html><head></head></html>', loadIconSvg: () => '<svg/>',
      getStoryRevision: () => 'test',
      dispatchAppAction: async (action, params) => ({ content: [], structuredContent: { action, params } }),
    });
    const lan = manager.lan!;
    try {
      expect(lan.active).toBeUndefined();
      const [first, second] = await Promise.all([lan.control('start'), lan.control('start')]);
      expect(first.running, first.error).toBe(true);
      expect(first.qrSvg).toContain('<svg');
      expect(second.qrSvg === first.qrSvg).toBe(true);
      const origin = first.address!;
      const phone = lan.active!.getStatus();
      expect(phone.publicTunnelEnabled).toBe(false);
      expect(phone.host).toEqual(new URL(origin).hostname);
      expect(phone.pairUrl!.startsWith(origin + '/#pair=')).toBe(true);
      const code = phone.pairUrl!.split('#pair=')[1];
      const page = await fetch(origin);
      expect(page.headers.get('set-cookie')).toBeNull();
      const html = await page.text();
      expect(html).toContain('"lanReader":true');
      expect(html).toContain('"authenticated":false');
      expect(html.includes(code) || html.includes('readerKey')).toBe(false);
      expect(html).toContain('rel="apple-touch-icon" sizes="180x180" href="/pod/sigil-180.png"');
      expect(html).toContain('property="og:image" content="' + origin + '/pod/sigil-512.png"');
      const icon = await fetch(origin + '/apple-touch-icon.png');
      const bytes = Buffer.from(await icon.arrayBuffer());
      expect(icon.headers.get('content-type')).toBe('image/png');
      expect(bytes.readUInt32BE(16)).toBe(180);
      expect(bytes.readUInt32BE(20)).toBe(180);
      const iconSource = fs.readFileSync(new URL('../plugin/assets/pod/pod.svg', import.meta.url), 'utf8');
      expect((await (await fetch(origin + '/icon.svg')).text()).trim()).toBe(iconSource.trim());
      const manifest = await (await fetch(origin + '/manifest.webmanifest')).json() as { icons: { src: string }[] };
      expect(manifest.icons.map(icon => icon.src)).toContain('/pod/sigil-512.png');
      expect((await fetch(origin + '/api/status')).status).toBe(401);
      expect((await fetch(origin + welcomeMedia.video, { method: 'HEAD' })).status).toBe(401);
      expect((await fetch(origin + welcomeMedia.lyrics)).status).toBe(401);
      const auth = async () => {
        const { nonce } = await (await fetch(origin + '/api/challenge')).json() as { nonce: string };
        return fetch(origin + '/api/auth', {
          method: 'POST', headers: { origin, 'content-type': 'application/json' },
          body: JSON.stringify({ nonce, proof: computeCompanionAuthProof(code, nonce) }),
        });
      };
      const login = await auth();
      expect(login.status).toEqual(200);
      const cookie = login.headers.get('set-cookie')!.split(';')[0];
      const clip = await fetch(origin + welcomeMedia.video, { headers: { cookie, range: 'bytes=0-15' } });
      expect(clip.status).toBe(206);
      expect((await clip.arrayBuffer()).byteLength).toBe(16);
      const captions = await fetch(origin + welcomeMedia.lyrics, { headers: { cookie } });
      expect((await captions.text()).startsWith('WEBVTT')).toBe(true);
      const { encKey } = deriveCompanionKeys(code);
      const rpc = (action: string, params = {}) => fetch(origin + '/api/rpc', {
        method: 'POST', headers: { origin, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ e2e: encryptCompanionJson(encKey, { action, params }, 'rpc:req') }),
      });
      expect((await rpc('story_app_reader_lan')).status).toBe(403);
      const request = await rpc('story_app_update_config', { proseFontSize: 16, allowExternalApiProxy: true, activeCardId: 'other' });
      const { e2e } = await request.json() as { e2e: string };
      expect(decryptCompanionJson(encKey, e2e, 'rpc:res')).toMatchObject({ structuredContent: { params: { proseFontSize: 16 } } });
      expect(JSON.stringify(decryptCompanionJson(encKey, e2e, 'rpc:res'))).not.toMatch(/activeCardId|allowExternalApiProxy/);
      const events = await fetch(origin + '/api/events', { headers: { cookie } });
      expect((await lan.control('status')).connectedClients).toBe(1);
      const rotated = await lan.control('rotate');
      expect(rotated.qrSvg === first.qrSvg).toBe(false);
      expect(await events.text()).toContain('"logout"');
      expect((await fetch(origin + '/api/status', { headers: { cookie } })).status).toBe(401);
      expect((await fetch(origin + welcomeMedia.video, { method: 'HEAD', headers: { cookie } })).status).toBe(401);
      expect((await auth()).status).toBe(403);
      expect(fs.existsSync(path.join(dir, 'companion-secret.json'))).toBe(false);
      expect((await lan.control('stop')).running).toBe(false);
      expect(lan.active).toBeUndefined();
      await expect(fetch(origin, { signal: AbortSignal.timeout(2500) })).rejects.toThrow();
    } finally {
      await manager.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 15000);
});
