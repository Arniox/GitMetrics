import test from 'node:test';
import assert from 'node:assert/strict';
import sodium from 'libsodium-wrappers';
import { random, encrypt, decrypt, digest, seal, unb64 } from '../src/crypto.ts';

test('encrypted sessions bind to their ID and reject tampering', async () => {
  const key = random(),
    data = { token: 'test-token' };
  const cipher = await encrypt(key, 'one', data);
  assert.deepEqual(await decrypt(key, 'one', cipher), data);
  await assert.rejects(decrypt(key, 'two', cipher));
  await assert.rejects(decrypt(random(), 'one', cipher));
  const [iv, payload] = cipher.split('.');
  const altered = unb64(payload!);
  altered[0] ^= 1;
  await assert.rejects(decrypt(key, 'one', iv + '.' + btoa(String.fromCharCode(...altered))));
  assert.notEqual(await encrypt(key, 'one', data), cipher);
});
test('PKCE uses SHA-256 base64url encoding', async () => {
  assert.equal(
    await digest('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
    'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  );
});
test('GitHub sealed boxes interoperate with libsodium', async () => {
  await sodium.ready;
  const key = sodium.crypto_box_keypair();
  const ciphertext = unb64(seal('example-webhook', btoa(String.fromCharCode(...key.publicKey))));
  assert.equal(
    sodium.crypto_box_seal_open(ciphertext, key.publicKey, key.privateKey, 'text'),
    'example-webhook',
  );
});
