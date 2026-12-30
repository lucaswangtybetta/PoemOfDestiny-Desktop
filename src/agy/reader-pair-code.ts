import { randomInt, randomUUID } from 'node:crypto';
import client from 'secure-remote-password/client.js';
import server from 'secure-remote-password/server.js';
import { bytesToHex, encryptCompanionJson, hexToBytes } from '../core/companion-crypto.js';
import { phonePairIdentity } from '../core/reader-lan.js';

type Offer = { code: string; expires: number; salt: string; verifier: string; attempts: number };
type Challenge = { ip: string; secret: string; expires: number };

// The 8-digit passcode authorizes one device only. It never becomes the
// long-lived reader secret. SRP authenticates both ends before handing off
// the existing transport key. The QR login and other devices remain valid.
export class ReaderPairCode {
  private offer?: Offer;
  private readonly challenges = new Map<string, Challenge>();

  clear() {
    this.offer = undefined;
    this.challenges.clear();
  }

  private current(now: number) {
    if (this.offer && now >= this.offer.expires) this.clear();
    return this.offer;
  }

  // Only the local, authenticated LAN settings action calls this method.
  desktop(renew: boolean, now = Date.now()) {
    if (renew) {
      this.clear();
      const code = String(randomInt(100_000_000)).padStart(8, '0');
      const salt = client.generateSalt();
      const verifier = client.deriveVerifier(client.derivePrivateKey(salt, phonePairIdentity, code));
      this.offer = { code, salt, verifier, expires: now + 300_000, attempts: 0 };
    }
    const current = this.current(now);
    return current && { digits: current.code, seconds: Math.ceil((current.expires - now) / 1000) };
  }

  begin(ip: string, now = Date.now()) {
    const offer = this.current(now);
    if (!offer) return;
    for (const [id, entry] of this.challenges) {
      if (entry.expires <= now) this.challenges.delete(id);
    }
    if (this.challenges.size >= 12) return;
    const id = randomUUID();
    const ephemeral = server.generateEphemeral(offer.verifier);
    this.challenges.set(id, { ip, secret: ephemeral.secret, expires: now + 45_000 });
    return { id, salt: offer.salt, serverPublic: ephemeral.public };
  }

  finish(ip: string, input: Record<string, unknown>, transportKey: Uint8Array, now = Date.now()) {
    const offer = this.current(now);
    const { id, clientPublic, proof } = input;
    if (!offer || typeof id !== 'string') return;
    const entry = this.challenges.get(id);
    if (!entry || entry.ip !== ip) return;
    this.challenges.delete(id);
    if (entry.expires <= now || typeof clientPublic !== 'string' || !/^[a-f0-9]{512}$/i.test(clientPublic)
      || typeof proof !== 'string' || !/^[a-f0-9]{64}$/i.test(proof)) return;
    try {
      const session = server.deriveSession(entry.secret, clientPublic, offer.salt, phonePairIdentity, offer.verifier, proof);
      const key = hexToBytes(session.key);
      if (!key || key.length !== 32) return;
      const payload = encryptCompanionJson(key, { key: bytesToHex(transportKey) }, 'phone-pair:' + id);
      this.clear();
      return { proof: session.proof, payload };
    } catch {
      if (++offer.attempts >= 5) this.clear();
      return;
    }
  }
}
