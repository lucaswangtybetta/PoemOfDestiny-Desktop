import { describe, it, expect } from 'vitest';
import client from 'secure-remote-password/client.js';
import { randomBytes } from 'node:crypto';
import { ReaderPairCode } from '../src/agy/reader-pair-code.js';
import { phonePairIdentity } from '../src/core/reader-lan.js';
import { decryptCompanionJson, hexToBytes } from '../src/core/companion-crypto.js';

const ip = '192.168.1.6';
const key = randomBytes(32);
function login(service: ReaderPairCode, digits: string, now: number) {
  const { id, salt, serverPublic } = service.begin(ip, now)!;
  const ephemeral = client.generateEphemeral();
  const session = client.deriveSession(ephemeral.secret, serverPublic, salt, phonePairIdentity,
    client.derivePrivateKey(salt, phonePairIdentity, digits));
  const params = { id, clientPublic: ephemeral.public, proof: session.proof };
  return { params, session, ephemeral };
}

describe('paired phone from a home screen app', () => {
  it('pairs from the current LAN device only and consumes outstanding challenges atomically', () => {
    const service = new ReaderPairCode();
    expect(service.begin(ip, 1)).toBeUndefined();
    const offer = service.desktop(true, 100)!;
    expect(offer.digits).toMatch(/^\d{8}$/);
    const first = login(service, offer.digits, 105);
    const other = login(service, offer.digits, 120);
    expect(service.finish('192.168.1.7', first.params, key, 140)).toBeUndefined();
    const reply = service.finish(ip, first.params, key, 145)!;
    client.verifySession(first.ephemeral.public, first.session, reply.proof);
    expect(decryptCompanionJson(hexToBytes(first.session.key)!, reply.payload, 'phone-pair:' + first.params.id))
      .toEqual({key:key.toString('hex')});
    expect(service.finish(ip, first.params, key, 152)).toBeUndefined();
    expect(service.finish(ip, other.params, key, 155)).toBeUndefined();
    expect(service.desktop(false, 156)).toBeUndefined();
  });
  it('expires after five minutes, on renewal or when the listener closes', () => {
    const service = new ReaderPairCode();
    const initial = service.desktop(true, 0)!;
    expect(service.desktop(false, 120000)?.seconds).toBe(180);
    const a = login(service, initial.digits, 299000);
    expect(service.finish(ip, a.params, key, 300000)).toBeUndefined();
    const second = service.desktop(true, 310000)!;
    const b = login(service, second.digits, 310001);
    service.desktop(true, 310002);
    expect(service.finish(ip, b.params, key, 310003)).toBeUndefined();
    service.clear();
    expect(service.begin(ip, 310005)).toBeUndefined();
  });
  it('expires spent attempts independently of normal QR pairing', () => {
    const service = new ReaderPairCode();
    const offer = service.desktop(true, 100)!;
    const typo = offer.digits === '00000000' ? '00000001' : '00000000';
    for (let n=0;n<5;n++) {
      const {params} = login(service, typo, 105);
      expect(service.finish(ip, params, key, 110)).toBeUndefined();
    }
    expect(service.desktop(false, 111)).toBeUndefined();
  });
});
