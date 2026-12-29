import test from 'node:test';
import assert from 'node:assert/strict';
import { selectPending, assertResourcesAvailable } from '../src/install-state.ts';

test('partial placeholder is reused only with the same repository and webhook', () => {
  const partial = {
    repository: 'owner/repo',
    messageId: '123456789012345678',
    webhookHash: 'hook-a',
  };
  assert.deepEqual(selectPending(partial, 'Owner/Repo', 'hook-a'), partial);
  assert.throws(() => selectPending(partial, 'owner/other', 'hook-a'));
  assert.throws(() => selectPending(partial, 'owner/repo', 'hook-b'));
  assert.throws(() => selectPending(partial, 'owner/repo', 'hook-a', '223456789012345678'));
  assert.throws(() =>
    selectPending(
      { repository: 'owner/repo', messageId: partial.messageId },
      'owner/repo',
      'hook-a',
    ),
  );
});
test('existing resources and unknown provider responses always fail closed', () => {
  assert.doesNotThrow(() => assertResourcesAvailable(404, 404));
  for (const statuses of [
    [200, 404],
    [404, 200],
    [404, 403],
    [500, 404],
    [404, 500],
  ]) {
    assert.throws(() => assertResourcesAvailable(statuses[0]!, statuses[1]!));
  }
});
