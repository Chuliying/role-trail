import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { LocalStore, emptyState } from '../src/workbench.mjs';
import { initialize } from '../src/onboarding.mjs';

const cli = fileURLToPath(new URL('../bin/role-trail.mjs', import.meta.url));
const seed = JSON.parse(
  await readFile(new URL('../examples/profile.json', import.meta.url), 'utf8'),
);
const profile = {
  ...seed,
  targetRoles: ['Fixture role'],
  timezone: 'Asia/Taipei',
  searchNotes: 'Fixture note',
};
const brief = (dir, host = 'codex') =>
  spawnSync(process.execPath, [cli, 'brief', '--workspace', dir, '--host', host], {
    encoding: 'utf8',
  });
async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'rt-brief-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
for (const host of ['codex', 'claude']) {
  test(host + ': use live local preferences after editing the profile in the app', async (t) => {
    const dir = await temp(t);
    await initialize(dir, seed);
    const store = new LocalStore(dir);
    const current = await store.update(0, { type: 'profile', profile });
    const before = await readFile(join(dir, 'profile.json'), 'utf8');
    const r = brief(dir, host);
    assert.equal(r.status, 0, r.stderr);
    const path = join(dir, 'agent-brief.md');
    const content = await readFile(path, 'utf8');
    assert.ok(content.includes('Host: ' + host));
    assert.ok(
      content.includes(profile.targetRoles[0]) &&
        content.includes(profile.timezone) &&
        content.includes(profile.searchNotes),
    );
    assert.ok(!content.includes(seed.targetRoles[0]) && !content.includes(seed.timezone));
    assert.equal(JSON.parse(r.stdout).scheduleActivated, false);
    assert.equal((await lstat(path)).mode & 0o077, 0);
    assert.equal((await store.read()).schedule, null);
    assert.deepEqual(await store.read(), current);
    assert.equal(await readFile(join(dir, 'profile.json'), 'utf8'), before);
    assert.notEqual(brief(dir, host).status, 0);
    assert.equal(await readFile(path, 'utf8'), content);
  });
}
test('a local state with preferences needs no onboarding file', async (t) => {
  const dir = await temp(t);
  const store = new LocalStore(dir);
  await store.update(0, { type: 'profile', profile });
  const r = brief(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok((await readFile(join(dir, 'agent-brief.md'), 'utf8')).includes(profile.targetRoles[0]));
});
test('a malformed workspace never falls back to obsolete setup preferences', async (t) => {
  const dir = await temp(t);
  await initialize(dir, seed);
  await writeFile(join(dir, 'workspace.json'), '{"private":"UNTRUSTED_FIXTURE_VALUE",');
  const r = brief(dir);
  assert.notEqual(r.status, 0);
  assert.ok(!r.stderr.includes('UNTRUSTED_FIXTURE_VALUE'));
  await assert.rejects(lstat(join(dir, 'agent-brief.md')), { code: 'ENOENT' });
});
test('restoring a workspace without a profile does not resurrect the pre-restore seed', async (t) => {
  const dir = await temp(t);
  await initialize(dir, seed);
  const store = new LocalStore(dir);
  const cleared = await store.restore(0, emptyState());
  const reread = spawnSync(process.execPath, [cli, 'state', '--workspace', dir], {
    encoding: 'utf8',
  });
  assert.equal(reread.status, 0, reread.stderr);
  assert.deepEqual(JSON.parse(reread.stdout), cleared);
  assert.notEqual(brief(dir).status, 0);
  await assert.rejects(lstat(join(dir, 'agent-brief.md')), { code: 'ENOENT' });
});
test('a fresh setup with only a seed still works without creating workspace state', async (t) => {
  const dir = await temp(t);
  await initialize(dir, seed);
  assert.equal(brief(dir, 'claude').status, 0);
  assert.ok((await readFile(join(dir, 'agent-brief.md'), 'utf8')).includes(seed.targetRoles[0]));
  await assert.rejects(lstat(join(dir, 'workspace.json')), { code: 'ENOENT' });
});
