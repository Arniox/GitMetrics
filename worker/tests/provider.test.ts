import test from 'node:test';
import assert from 'node:assert/strict';
import { providerFetch, ProviderRequestError } from '../src/provider.ts';

test('provider fetch uses compatibility-safe manual redirect handling, even if callers ask to follow', async () => {
  const mock = (async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://example.invalid/token');
    assert.equal(init.redirect, 'manual');
    assert.equal(init.method, 'POST');
    assert.equal(init.body, 'test');
    assert.ok(init.signal instanceof AbortSignal);
    return new Response('{"access_token":"fixture"}');
  }) as typeof fetch;
  const result = await providerFetch(
    'https://example.invalid/token',
    { method: 'POST', body: 'test', redirect: 'follow' },
    mock,
  );
  assert.equal(result.status, 200);
});

test('redirects fail closed with no second request and no Location disclosure', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    let calls = 0;
    const mock = (async () => {
      calls++;
      return new Response(null, {
        status,
        headers: { Location: 'https://example.invalid/sensitive-fixture' },
      });
    }) as typeof fetch;
    await assert.rejects(providerFetch('https://example.invalid/token', {}, mock), (err: Error) => {
      assert.ok(err instanceof ProviderRequestError);
      assert.match(err.message, /unexpected redirect/);
      assert.doesNotMatch(err.message, /sensitive-fixture/);
      return true;
    });
    assert.equal(calls, 1);
  }
});

test('provider failures redact raw errors and distinguish timeouts', async () => {
  const mock = (async () => {
    throw new TypeError('https://example.invalid/sensitive-fixture');
  }) as typeof fetch;
  await assert.rejects(
    providerFetch('https://example.invalid/token', {}, mock),
    /^Error: Provider connection failed; restart setup and try again$/,
  );
  const timeout = (async () => {
    throw new DOMException('sensitive-fixture', 'TimeoutError');
  }) as typeof fetch;
  await assert.rejects(
    providerFetch('https://example.invalid/token', {}, timeout),
    /^Error: Provider request timed out; restart setup and try again$/,
  );
});
