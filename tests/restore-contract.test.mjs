import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, lstat, rm, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalStore, emptyState } from '../src/workbench.mjs';
import { demoActions } from '../src/demo.mjs';
import { draftAction } from '../src/resume.mjs';
import { run } from '../src/commands.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'rt-recover-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'source'),
    target = join(root, 'target');
  const store = new LocalStore(source),
    other = new LocalStore(target);
  let state = await store.read();
  for (const action of demoActions()) state = await store.update(state.revision, action);
  const id = state.jobs[0].id;
  state = await store.update(state.revision, draftAction(state, id));
  const pdf = Buffer.from('%PDF-1.4\n' + 'synthetic '.repeat(16));
  state = await store.savePDF(
    state.revision,
    { jobId: id, version: 1, filename: 'sample.pdf' },
    pdf,
  );
  const saved = await other.update(0, { type: 'profile', profile: state.profile });
  const file = join(target, 'workspace.json'),
    bytes = await readFile(file);
  const verify = async () => {
    assert.deepEqual(await other.read(), saved);
    assert.deepEqual(await readFile(file), bytes);
    await assert.rejects(lstat(join(target, 'workspace.lock')), { code: 'ENOENT' });
  };
  return { root, store, source, target, state, saved, other, verify, pdf };
}

test('state-only copy cannot claim success on an empty destination with missing attachments', async (t) => {
  const { root, state } = await fixture(t);
  const empty = new LocalStore(join(root, 'empty'));
  await assert.rejects(empty.restore(0, state), /artifact/i);
  assert.deepEqual(await empty.read(), emptyState());
});
for (const [name, key] of [
  ['PDF', (s) => s.resumes[0].pdfHash],
  ['research bundle', (s) => s.runs[0].archiveHash],
]) {
  for (const broken of ['missing', 'corrupt']) {
    test(
      'refuse ' + broken + ' ' + name + ' before replacing an existing destination',
      async (t) => {
        const { source, target, state, saved, other, verify } = await fixture(t);
        await cp(join(source, 'artifacts'), join(target, 'artifacts'), { recursive: true });
        const file = join(target, 'artifacts', key(state));
        if (broken === 'missing') await rm(file);
        else await writeFile(file, 'corrupt fixture bytes');
        await assert.rejects(other.restore(saved.revision, state), /artifact/i);
        await verify();
      },
    );
  }
}
test('complete bytes restore once and maintain pending review state', async (t) => {
  const { source, target, state, saved, other, pdf } = await fixture(t);
  await cp(join(source, 'artifacts'), join(target, 'artifacts'), { recursive: true });
  const result = await other.restore(saved.revision, state);
  assert.equal(result.revision, saved.revision + 1);
  assert.equal(result.resumes[0].reviewStatus, 'pending');
  assert.deepEqual(await other.getArtifact(result.resumes[0].pdfHash), pdf);
  assert.deepEqual(result.reviews, state.reviews);
  assert.deepEqual(result.submissions, state.submissions);
  await assert.rejects(other.restore(saved.revision, state), /conflict/i);
});
test('revision conflict wins over missing artifacts', async (t) => {
  const { other, state, verify } = await fixture(t);
  await assert.rejects(other.restore(0, state), /conflict/i);
  await verify();
});
test('backup with a corrupted source artifact cannot leave a usable manifest', async (t) => {
  const { root, source, state } = await fixture(t);
  const output = join(root, 'copy');
  await writeFile(join(source, 'artifacts', state.resumes[0].pdfHash), 'damaged fixture');
  await assert.rejects(run('backup', ['--workspace', source, '--output', output]), /artifact/i);
  await assert.rejects(lstat(join(output, 'workspace.json')), { code: 'ENOENT' });
});
test('backup with a missing research bundle leaves no success manifest', async (t) => {
  const { root, source, state } = await fixture(t);
  const output = join(root, 'copy');
  await rm(join(source, 'artifacts', state.runs[0].archiveHash));
  await assert.rejects(run('backup', ['--workspace', source, '--output', output]));
  await assert.rejects(lstat(join(output, 'workspace.json')), { code: 'ENOENT' });
});
test('state with no artifact references still restores into an empty workspace', async (t) => {
  const { root } = await fixture(t);
  const store = new LocalStore(join(root, 'empty'));
  const next = await store.restore(0, emptyState());
  assert.equal(next.revision, 1);
});
