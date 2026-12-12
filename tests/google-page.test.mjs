import assert from 'node:assert/strict';
import test from 'node:test';
import { collect } from '../src/collect.mjs';
import { demoActions } from '../src/demo.mjs';

const fixture = 'synthetic-key-only';
const source = 'google-jobs';
const profile = {
  ...demoActions()[0].profile,
  feeds: [{ type: source, query: 'Synthetic' }],
  platforms: [source],
};
function valid(i) {
  return {
    company_name: 'Example',
    title: 'Fixture ' + i,
    description: 'Unverified excerpt.',
    apply_options: [{ link: 'https://example.test/role/' + i }],
  };
}
async function page(payload) {
  let requests = 0;
  const result = await collect(profile, {
    env: { SERPAPI_API_KEY: fixture },
    fetchJSON: async () => {
      requests++;
      return payload;
    },
  });
  assert.equal(requests, 1);
  assert.equal(JSON.stringify(result).includes(fixture), false);
  assert.equal(result.run.coverage.length, 1);
  assert.equal(result.run.coverage[0].fullJd, 0);
  return result;
}

test('one malformed Google row leaves usable neighbours visible as excerpts', async () => {
  const bad = { ...valid(1), apply_options: [], description: fixture };
  const result = await page({ jobs_results: [valid(0), bad, valid(2)] });
  assert.equal(result.run.coverage[0].status, 'partial');
  assert.equal(result.run.coverage[0].screened, 3);
  assert.equal(result.jobs.length, 2);
  assert.ok(result.jobs.every((j) => j.descriptionKind === 'excerpt'));
  assert.ok(result.jobs.every((j) => j.availability.status === 'unknown'));
});

test('an invalid row outside the 20-row budget cannot poison the page', async () => {
  const rows = Array.from({ length: 20 }, (_, i) => valid(i));
  const result = await page({ jobs_results: [...rows, null] });
  assert.equal(result.jobs.length, 20);
  assert.equal(result.run.coverage[0].screened, 20);
  assert.equal(result.run.coverage[0].status, 'partial');
});

test('rejected entries still consume the row budget', async () => {
  const rows = Array.from({ length: 21 }, (_, i) => valid(i));
  rows[0] = null;
  const result = await page({ jobs_results: rows });
  assert.equal(result.jobs.length, 19);
  assert.equal(
    result.jobs.some((job) => job.title === 'Fixture 20'),
    false,
  );
  assert.equal(result.run.coverage[0].screened, 20);
});

test('all invalid, missing and provider-error responses remain blocked', async () => {
  for (const payload of [
    { jobs_results: [null, {}] },
    { jobs_results: undefined },
    { jobs_results: [], error: 'invalid ' + fixture },
    { jobs_results: [valid(0)], search_metadata: { status: 'Error' } },
    { jobs_results: [...Array(20).fill(null), valid(20)] },
  ]) {
    const result = await page(payload);
    assert.equal(result.run.coverage[0].status, 'blocked');
    assert.equal(result.jobs.length, 0);
  }
});

test('both recognized empty envelopes continue to report zero matches', async () => {
  for (const payload of [
    { jobs_results: [] },
    {
      search_metadata: { status: 'Success' },
      error: "Google hasn't returned any results for this query.",
    },
  ]) {
    const result = await page(payload);
    assert.equal(result.run.coverage[0].status, 'empty');
    assert.equal(result.run.coverage[0].screened, 0);
  }
});

test('a Google SEO blurb stays a summary in a mixed page', async () => {
  const summary = { ...valid(0), description: '工作職缺 | 合成樣本，就上1111人力銀行求職網' };
  const result = await page({ jobs_results: [null, summary] });
  assert.equal(result.jobs.length, 1);
  assert.equal(result.jobs[0].descriptionKind, 'summary');
  assert.equal(result.run.coverage[0].status, 'partial');
});
