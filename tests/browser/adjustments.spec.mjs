import { test, expect } from '@playwright/test';
import { demoActions } from '../../src/demo.mjs';
import { transition, emptyState } from '../../src/workbench.mjs';

test('filters are one control, apply drafts and discard canceled changes', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('searchbox')).not.toBeVisible();
  await page.locator('#filter-toggle').click();
  await page.getByRole('searchbox').fill('Design');
  await page.getByLabel('Minimum fit').selectOption('7');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page).toHaveURL(/q=Design/);
  await expect(page.locator('.job-title')).toHaveCount(1);
  await page.locator('#filter-toggle').click();
  await page.getByRole('searchbox').fill('discard');
  await page.keyboard.press('Escape');
  await page.locator('#filter-toggle').click();
  await expect(page.getByRole('searchbox')).toHaveValue('Design');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page).not.toHaveURL(/q=/);
});

test('mobile filters fit the viewport and source hover stays still', async ({ page }) => {
  await page.goto('/');
  const source = page.locator('.source-link').first();
  await source.hover();
  await expect(source.locator('svg')).toHaveCSS('transform', 'none');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#filter-toggle').click();
  await page
    .locator('#list-filters')
    .evaluate((n) => Promise.all(n.getAnimations().map((a) => a.finished.catch(() => {}))));
  const rect = await page.locator('#list-filters').boundingBox();
  expect(rect.x).toBe(0);
  expect(rect.width).toBe(390);
  expect(Math.round(rect.y + rect.height)).toBe(844);
  await expect(page.getByRole('button', { name: 'Apply', exact: true })).toBeInViewport();
  await page.screenshot({ animations: 'disabled', path: 'test-results/adjustments-mobile.png' });
});

test('Passed unifies archive without mutating reviews and old URLs remain valid', async ({
  page,
}) => {
  const state = demoActions().reduce(transition, emptyState());
  state.reviews = {};
  state.jobs[0].availability = {
    status: 'closed',
    source: state.jobs[0].url,
    evidence: 'Closed',
    checkedAt: new Date().toISOString(),
  };
  state.reviews[state.jobs[1].id] = { status: 'passed' };
  await page.route('**/api/state', (r) => r.fulfill({ json: state }));
  let writes = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST') writes++;
  });
  await page.goto('/?decision=archive');
  await expect(page).toHaveURL(/decision=passed/);
  await expect(page.locator('.job-row')).toHaveCount(3);
  expect(await page.locator('.facts').allTextContents()).not.toContain('Archived');
  expect(writes).toBe(0);
});

test('brand icons are served and the Chinese fit heading stays on one line', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('role-trail.language', 'zh-TW'));
  await page.reload();
  for (const [path, type] of [
    ['/favicon.ico', 'image/x-icon'],
    ['/favicon-32.png', 'image/png'],
    ['/apple-touch-icon.png', 'image/png'],
  ]) {
    const response = await page.request.get(path);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain(type);
    expect((await response.body()).length).toBeGreaterThan(100);
  }
  const fit = page.locator('th .sort-control').nth(1);
  await expect(fit).toContainText('契合度');
  await expect(fit).toHaveCSS('white-space', 'nowrap');
});

test('resetting filters preserves the Shortlisted decision tab', async ({ page }) => {
  await page.goto('/?decision=shortlisted');
  await page.locator('#filter-toggle').click();
  await page.getByRole('searchbox').fill('test');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page).toHaveURL(/decision=shortlisted/);
  await expect(page).not.toHaveURL(/q=/);
  await expect(page.locator('.tabs .active')).toContainText('Shortlisted');
});

test('applying filters preserves a Back navigation made while the dialog is open', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.tabs button').filter({ hasText: 'Shortlisted' }).click();
  await page.locator('#filter-toggle').click();
  await page.getByRole('searchbox').fill('Engineer');
  await page.goBack();
  await expect(page).not.toHaveURL(/decision=shortlisted/);
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page).not.toHaveURL(/decision=shortlisted/);
  await expect(page).toHaveURL(/q=Engineer/);
  await expect(page.locator('.tabs .active')).toContainText('To Review');
});

test('known posting dates use original publication and profile calendar days', async ({ page }) => {
  const state = demoActions().reduce(transition, emptyState());
  await page.clock.setFixedTime(new Date('2026-12-06T17:00:00Z'));
  state.profile.timezone = 'Asia/Taipei';
  state.reviews = {};
  const jobs = [
    ['older', 'posted', '2025-12-29'],
    ['boundary', 'posted', '2026-12-01'],
    ['today', 'posted', '2026-12-07'],
    ['updated', 'updated', '2026-12-07'],
    ['reposted', 'reposted', '2026-12-07'],
    ['unknown', 'unknown', null],
    ['prior week', 'posted', '2026-11-30'],
  ];
  state.jobs = jobs.map(([title, kind, date], i) => ({
    ...state.jobs[0],
    id: 'example-' + i,
    title,
    posting: { kind, date },
    searchedAt: '2026-12-07T00:00:00Z',
    checks: [],
    expiresAt: null,
    availability: { status: 'open' },
  }));
  await page.route('**/api/state', (r) => r.fulfill({ json: state }));
  await page.goto('/');
  const toggle = page.locator('#filter-toggle');
  const titles = page.locator('.job-title');
  const header = page.getByRole('columnheader', { name: 'Posting date', exact: true });
  await expect(header).toBeVisible({ timeout: 1500 });
  const postingCell = (title) =>
    page
      .locator('.job-row')
      .filter({ has: page.getByRole('button', { name: title, exact: true }) })
      .locator('.posting-date');
  await expect(postingCell('boundary')).toHaveText('12/01');
  await expect(postingCell('boundary').locator('time')).toHaveAttribute('datetime', '2026-12-01');
  await expect(postingCell('boundary').locator('+ td')).toHaveText('12/07');
  for (const title of ['updated', 'reposted', 'unknown'])
    await expect(postingCell(title)).toHaveText('Unknown');
  await header.getByRole('button').click();
  await expect(header).toHaveAttribute('aria-sort', 'descending');
  await expect(titles.first()).toHaveText('today');
  await header.getByRole('button').click();
  await expect(titles.first()).toHaveText('older');
  await toggle.click();
  const filter = page.getByLabel('Known posting date');
  await expect(filter).toBeVisible({ timeout: 1500 });
  await filter.selectOption('7');
  await page.getByLabel('Sort opportunities').selectOption('posted');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(titles).toHaveText(['today', 'boundary']);
  await page.reload();
  await expect(titles).toHaveText(['today', 'boundary']);
  await toggle.click();
  await filter.selectOption('known');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(titles).toHaveText(['today', 'boundary', 'prior week', 'older']);
  await page.goBack();
  await expect(titles).toHaveText(['today', 'boundary']);
  await toggle.click();
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(titles).toHaveCount(7);
  await page.goto('/?posted=7&q=older');
  await expect(page.getByRole('heading', { name: 'No matching posting dates' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear posting date filter' }).click();
  await expect(titles).toHaveText(['older']);
});
