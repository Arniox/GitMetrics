import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { DAY, collect, compare, heatmap, validate, type Commit } from '../src/core.js';
import { render } from '../src/render.js';
import { embed, publish, webhookUrl } from '../src/discord.js';
import { workflow } from '../src/workflow.js';
const now = Date.parse('2026-12-29T12:00:00Z');
const sample = (date: number, opts: Partial<Commit> = {}): Commit => ({
  sha: 'a'.repeat(40),
  repo: 'a/b',
  date,
  author: 'dev@example.com',
  subject: 'hello',
  added: 5,
  deleted: 2,
  files: ['a.txt'],
  ...opts,
});
test('rolling windows use exclusive start inclusive end, previous windows do not overlap', () => {
  const stats = compare(
    [
      sample(now),
      sample(now - DAY),
      sample(now - 2 * DAY),
      sample(now - 7 * DAY),
      sample(now - 30 * DAY),
      sample(now + 1),
    ],
    now,
  );
  assert.deepEqual(
    stats.map((x) => [x.current.commits, x.previous.commits]),
    [
      [1, 1],
      [3, 1],
      [4, 1],
    ],
  );
  assert.equal(stats[0]!.current.net, 3);
});
test('unique file and author counts deduplicate within a window, distinguish repositories', () => {
  const result = compare(
    [sample(now), sample(now, { repo: 'a/c' }), sample(now, { author: 'DEV@example.com' })],
    now,
  )[0]!.current;
  assert.equal(result.files, 2);
  assert.equal(result.contributors, 1);
});
test('heatmap timezone and future cells', () => {
  const t = Date.parse('2026-12-29T23:30:00Z');
  const days = heatmap([sample(t)], t, 'Pacific/Auckland', 2);
  assert.equal(days.length, 14);
  assert.equal(days.find((d) => d.day === '2026-12-30')?.count, 1);
  assert.equal(days.at(-1)?.count, null);
});
test('Git integration counts real additions/deletions, filters paths, ignores merges', () => {
  const path = mkdtempSync(join(tmpdir(), 'gm-test-'));
  try {
    const git = (args: string[], date = now - DAY / 2) =>
      execFileSync('git', args, {
        cwd: path,
        stdio: 'pipe',
        env: {
          ...process.env,
          GIT_AUTHOR_DATE: new Date(date).toISOString(),
          GIT_COMMITTER_DATE: new Date(date).toISOString(),
        },
      });
    git(['init', '-b', 'main']);
    git(['config', 'user.name', 'Test']);
    git(['config', 'user.email', 'test@example.com']);
    writeFileSync(join(path, 'code.txt'), 'a\nb\n');
    mkdirSync(join(path, 'dist'));
    writeFileSync(join(path, 'dist', 'gen.txt'), 'a\nb\nc\n');
    git(['add', '.']);
    git(['commit', '-m', 'first']);
    writeFileSync(join(path, 'code.txt'), 'a\nc\n');
    git(['add', '.']);
    git(['commit', '-m', 'second']);
    const commits = collect(
      { name: 'test/repo', path },
      { exclude: ['dist/**'], authors: ['test@*'] },
      now,
    );
    assert.equal(commits.length, 2);
    assert.equal(
      commits.reduce((n, c) => n + c.added, 0),
      3,
    );
    assert.equal(
      commits.reduce((n, c) => n + c.deleted, 0),
      1,
    );
    assert.equal(compare(commits, now)[0]!.current.files, 1);
    assert.equal(collect({ name: 'test/repo', path }, { authors: ['other@*'] }, now).length, 0);
  } finally {
    rmSync(path, { recursive: true, force: true });
  }
});
test('validation rejects invalid configuration and unsafe webhook URLs', () => {
  assert.throws(() => validate({ timezone: 'Invalid' }));
  assert.throws(() => validate({ repositories: [{ name: '../evil' }] }));
  assert.throws(() => validate({ periods: [1, 1] }));
  assert.throws(() => webhookUrl('https://evil.example/api/webhooks/123/token'));
});
test('PNG rendering valid PNG and embedded data configurable', async () => {
  const png = await render(
    'Example <&>',
    [sample(now)],
    { theme: 'light', sections: ['stats'], metrics: ['commits'], periods: [1] },
    now,
  );
  const info = await sharp(png).metadata();
  assert.equal(info.format, 'png');
  assert.equal(info.width, 2048);
  for (const imageWidth of [1024, 1536, 3072] as const) {
    const result = await render('Resolution', [], { imageWidth, sections: [] }, now);
    assert.equal((await sharp(result).metadata()).width, imageWidth);
  }
  assert.throws(() => validate({ imageWidth: 999 as 1024 }), /image width/);
  const obj = embed(
    'Example',
    [sample(now)],
    { sections: ['stats'], metrics: ['files'], periods: [1] },
    now,
  );
  assert.equal(obj.fields.length, 1);
  assert.match(obj.fields[0]!.value, /Unique files/);
  assert.doesNotMatch(obj.fields[0]!.value, /Commits/);
});
test('Discord edits existing message with multipart replacement and no mentions', async () => {
  let calls = 0;
  await publish(
    'https://discord.com/api/webhooks/123/token',
    '123456789012345678',
    'Example',
    [sample(now, { subject: '@everyone' })],
    { showCommitMessages: true },
    now,
    Buffer.from('png'),
    async (input, init) => {
      calls++;
      assert.match(String(input), /messages\/123456789012345678$/);
      assert.equal(init?.method, 'PATCH');
      const data = init?.body as FormData;
      assert.ok(data.get('files[0]'));
      const payload = JSON.parse(String(data.get('payload_json')));
      assert.deepEqual(payload.allowed_mentions, { parse: [] });
      assert.deepEqual(payload.attachments, [{ id: 0, filename: 'dashboard.png' }]);
      assert.equal(payload.embeds.length, 1);
      return new Response('{}');
    },
  );
  assert.equal(calls, 1);
});
test('deleted Discord dashboard is reported with a safe recovery path', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      publish(
        'https://discord.com/api/webhooks/123/token',
        '123456789012345678',
        'Test',
        [],
        {},
        now,
        Buffer.from('png'),
        async () => {
          calls++;
          return new Response(JSON.stringify({ code: 10008 }), {
            status: 404,
            headers: { 'content-type': 'application/json' },
          });
        },
      ),
    /message was deleted.*replace deleted message/,
  );
  assert.equal(calls, 1);
});
test('image-only delivery removes prior embeds while retaining the image attachment', async () => {
  await publish(
    'https://discord.com/api/webhooks/123/token',
    '123456789012345678',
    'Example',
    [],
    { discordDisplay: 'image' },
    now,
    Buffer.from('png'),
    async (_input, init) => {
      const form = init?.body as FormData;
      const payload = JSON.parse(String(form.get('payload_json')));
      assert.deepEqual(payload.embeds, []);
      assert.deepEqual(payload.attachments, [{ id: 0, filename: 'dashboard.png' }]);
      assert.ok(form.get('files[0]'));
      return new Response('{}');
    },
  );
  assert.throws(() => validate({ discordDisplay: 'bad' as never }), /Invalid Discord display mode/);
});
test('workflow encodes arbitrary title so GitHub expression syntax is not injected', () => {
  const source = workflow({ title: '${{ secrets.FOO }}' }, { combined: '123456789012345678' }, 30);
  assert.doesNotMatch(source, /secrets\.FOO/);
  assert.match(source, /config-base64/);
  assert.match(source, /17,47/);
});
test('multiple branch refs count shared commits once and omit merge commits', () => {
  const path = mkdtempSync(join(tmpdir(), 'gm-branches-'));
  try {
    const git = (args: string[]) =>
      execFileSync('git', args, {
        cwd: path,
        stdio: 'pipe',
        env: {
          ...process.env,
          GIT_AUTHOR_DATE: new Date(now - DAY / 2).toISOString(),
          GIT_COMMITTER_DATE: new Date(now - DAY / 2).toISOString(),
        },
      });
    git(['init', '-b', 'main']);
    git(['config', 'user.name', 'Test']);
    git(['config', 'user.email', 'test@example.com']);
    writeFileSync(join(path, 'a.txt'), 'a\n');
    git(['add', '.']);
    git(['commit', '-m', 'base']);
    git(['checkout', '-b', 'feature']);
    writeFileSync(join(path, 'feature.txt'), 'feature\n');
    git(['add', '.']);
    git(['commit', '-m', 'feature']);
    git(['checkout', 'main']);
    writeFileSync(join(path, 'main.txt'), 'main\n');
    git(['add', '.']);
    git(['commit', '-m', 'main']);
    git(['merge', '--no-ff', 'feature', '-m', 'merge']);
    git(['update-ref', 'refs/remotes/origin/main', 'main']);
    git(['update-ref', 'refs/remotes/origin/feature', 'feature']);
    const cs = collect({ name: 'test/repo', path, branches: ['main', 'feature'] }, {}, now);
    assert.equal(cs.length, 3);
    assert.equal(
      cs.reduce((n, c) => n + c.added, 0),
      3,
    );
  } finally {
    rmSync(path, { recursive: true, force: true });
  }
});
