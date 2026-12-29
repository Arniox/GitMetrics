import nacl from 'tweetnacl';
import { blake2b } from 'blakejs';
export const random = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('');
export const bytes = (s: string) => new TextEncoder().encode(s);
export const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
export const unb64 = (s: string) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0));
export const base64url = (u: Uint8Array) =>
  b64(u).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
export async function digest(s: string) {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(s))));
}
async function key(secret: string) {
  if (!/^[a-f0-9]{64}$/i.test(secret))
    throw Error('SESSION_KEY must be 32 random bytes encoded as hex');
  return crypto.subtle.importKey(
    'raw',
    Uint8Array.from(secret.match(/../g)!, (x) => parseInt(x, 16)),
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  );
}
export async function encrypt(secret: string, id: string, value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: bytes(id) },
    await key(secret),
    bytes(JSON.stringify(value)),
  );
  return b64(iv) + '.' + b64(new Uint8Array(payload));
}
export async function decrypt<T>(secret: string, id: string, value: string): Promise<T> {
  const [iv, data] = value.split('.');
  if (!iv || !data) throw Error('Invalid encrypted state');
  return JSON.parse(
    new TextDecoder().decode(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: unb64(iv), additionalData: bytes(id) },
        await key(secret),
        unb64(data),
      ),
    ),
  );
}
export function seal(message: string, publicKey: string) {
  const recipient = unb64(publicKey);
  if (recipient.length !== 32) throw Error('Invalid GitHub public key');
  const ep = nacl.box.keyPair();
  const joined = new Uint8Array(64);
  joined.set(ep.publicKey);
  joined.set(recipient, 32);
  const nonce = blake2b(joined, undefined, 24);
  const cipher = nacl.box(bytes(message), nonce, recipient, ep.secretKey);
  ep.secretKey.fill(0);
  const result = new Uint8Array(32 + cipher.length);
  result.set(ep.publicKey);
  result.set(cipher, 32);
  return b64(result);
}
