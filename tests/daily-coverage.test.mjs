import assert from 'node:assert/strict';
import test from 'node:test';
import { checkWork, workPacket } from '../src/agent-workflow.mjs';
import { collect } from '../src/collect.mjs';
import { demoActions } from '../src/demo.mjs';
import { emptyState, transition } from '../src/workbench.mjs';

const wwr = 'we-work-remotely';
const initial = (platforms = [wwr]) =>
  transition(emptyState(), {
    type: 'profile',
    profile: { ...demoActions()[0].profile, platforms },
  });
const row = (status, source = wwr) => ({
  source,
  status,
  screened: 0,
  fullJd: 0,
  query: 'synthetic',
  note: 'fixture',
});
function persist(state, coverage, kind = 'daily') {
  return transition(state, { type: 'research', run: { id: 'example', kind, coverage }, jobs: [] });
}

test('a local collector pass alone cannot finish a daily work packet', async () => {
  const state = initial();
  const packet = workPacket(state);
  const bundle = await collect(state.profile, { env: {} });
  const saved = transition(state, { type: 'research', ...bundle });
  const result = checkWork(saved, packet, bundle.run.id);
  assert.equal(result.readyForReview, false);
  assert.equal(result.allSourcesSearched, false);
  assert.ok(result.issues.some((issue) => issue.code === 'run_not_daily'));
  assert.equal(result.sourceLimitations[0].status, 'not_run');
});

test('a fresh non-daily import is not a daily completion', () => {
  const state = initial();
  const result = checkWork(
    persist(state, [row('searched')], 'import'),
    workPacket(state),
    'example',
  );
  assert.equal(result.readyForReview, false);
  assert.equal(result.allSourcesSearched, false);
  assert.ok(result.issues.some((issue) => issue.code === 'run_not_daily'));
});

test('a previously checked run cannot supply fresh coverage', () => {
  const saved = persist(initial(), [row('searched')]);
  const result = checkWork(saved, workPacket(saved), 'example');
  assert.ok(result.issues.some((issue) => issue.code === 'run_missing'));
  assert.equal(result.readyForReview, false);
  assert.equal(result.allSourcesSearched, false);
});

for (const status of ['partial', 'blocked', 'empty', 'not_run']) {
  test('a searched category cannot hide a second category with status ' + status, () => {
    const state = initial();
    for (const rows of [
      [row('searched'), row(status)],
      [row(status), row('searched')],
    ]) {
      const result = checkWork(persist(state, rows), workPacket(state), 'example');
      assert.equal(result.readyForReview, true);
      assert.equal(result.sourceLimitations.length, 1);
      assert.equal(result.sourceLimitations[0].status, status);
      assert.equal(result.allSourcesSearched, false);
    }
  });
}

test('dropping a selected source from the packet cannot hide missing coverage', () => {
  const state = initial([wwr, '104']);
  for (const sources of [[wwr], [], [wwr, wwr]]) {
    const packet = { ...workPacket(state), sources };
    const result = checkWork(persist(state, [row('searched')]), packet, 'example');
    assert.equal(result.readyForReview, false);
    assert.equal(result.allSourcesSearched, false);
    assert.ok(result.issues.some((issue) => issue.code === 'sources_changed'));
  }
});

test('a changed profile invalidates a previous coverage claim', () => {
  const state = initial();
  const updated = transition(persist(state, [row('searched')]), {
    type: 'profile',
    profile: { ...state.profile, platforms: [wwr, '104'] },
  });
  const result = checkWork(updated, workPacket(state), 'example');
  assert.ok(result.issues.some((issue) => issue.code === 'profile_changed'));
  assert.equal(result.allSourcesSearched, false);
});

test('all rows for each selected source may be searched, regardless of unselected sources', () => {
  const state = initial([wwr, '104']);
  const rows = [row('searched'), row('searched'), row('searched', '104'), row('partial', 'manual')];
  const result = checkWork(persist(state, rows), workPacket(state), 'example');
  assert.equal(result.readyForReview, true);
  assert.equal(result.allSourcesSearched, true);
  assert.equal(result.sourceLimitations.length, 1);
});

test('a truthful daily report can be ready for review with zero results and blocked sources', () => {
  const state = initial([wwr, '104']);
  const saved = persist(state, [row('empty'), row('blocked', '104')]);
  const result = checkWork(saved, workPacket(state), 'example');
  assert.equal(result.readyForReview, true);
  assert.equal(result.allSourcesSearched, false);
  assert.equal(result.sourceLimitations.length, 2);
});

test('a missing source blocks completion rather than passing an empty every check', () => {
  const state = initial([wwr, '104']);
  const result = checkWork(persist(state, [row('searched')]), workPacket(state), 'example');
  assert.equal(result.readyForReview, false);
  assert.equal(result.allSourcesSearched, false);
  assert.ok(
    result.issues.some((issue) => issue.code === 'coverage_missing' && issue.detail === '104'),
  );
});

test('shortlist mode does not require a daily run', () => {
  const state = initial();
  const result = checkWork(state, workPacket(state, 'shortlist'));
  assert.equal(result.readyForReview, true);
  assert.equal(result.allSourcesSearched, false);
});
