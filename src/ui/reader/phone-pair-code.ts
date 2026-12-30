import srp from 'secure-remote-password/client.js';
import { decryptCompanionJson, hexToBytes } from '../../core/companion-crypto';
import { phonePairIdentity } from '../../core/reader-lan';

async function post(path: 'start' | 'finish', params: Record<string, string>) {
  const res = await fetch('/api/pair-code/' + path, {
    method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

export async function pairWithDigits(code: string) {
  const { id, salt, serverPublic } = await post('start', {});
  if (!/^[a-f0-9-]{36}$/i.test(id) || !/^[a-f0-9]{64}$/i.test(salt) || !/^[a-f0-9]{512}$/i.test(serverPublic)) {
    throw new Error('pairing');
  }
  const temp = srp.generateEphemeral();
  const privateKey = srp.derivePrivateKey(salt, phonePairIdentity, code);
  const session = srp.deriveSession(temp.secret, serverPublic, salt, phonePairIdentity, privateKey);
  const { proof, payload } = await post('finish', { id, clientPublic: temp.public, proof: session.proof });
  srp.verifySession(temp.public, session, proof);
  const key = hexToBytes(session.key);
  const value = key && decryptCompanionJson<{key: string}>(key, payload, 'phone-pair:' + id);
  const result = value && hexToBytes(value.key);
  if (!result || result.length !== 32) throw new Error('pairing');
  return result;
}
