import { test, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { releaseGap } from 'releasegap';
import { buildFixture } from '../../examples/release-ui/build.mjs';
import { serveFixture } from '../../examples/release-ui/server.mjs';

test.describe('real browser, two independent static builds', () => {
  let root: string;
  let oldServer: Awaited<ReturnType<typeof serveFixture>>;
  let newServer: Awaited<ReturnType<typeof serveFixture>>;
  let buildA: Awaited<ReturnType<typeof buildFixture>>;
  let buildB: Awaited<ReturnType<typeof buildFixture>>;

  test.beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'releasegap-ui-'));
    buildA = await buildFixture(join(root, 'A'), 'A');
    buildB = await buildFixture(join(root, 'B'), 'B');
    expect(buildA.lazyName).not.toBe(buildB.lazyName);
    oldServer = await serveFixture(buildA);
    newServer = await serveFixture(buildB);
  });
  test.afterAll(async () => {
    await Promise.all([oldServer?.close(), newServer?.close()]);
    if (root) await rm(root, { force: true, recursive: true });
  });

  test('fresh loads succeed independently; default cutover exposes stale lazy module', async ({ page, context }) => {
    // First validate both released artifacts are healthy on their own.
    for (const [server,build] of [[oldServer,'A'], [newServer,'B']] as const) {
      await page.goto(server.origin);
      await page.getByRole('button', { name: 'Load settings' }).click();
      await expect(page.getByRole('status')).toHaveText('Settings for build ' + build);
    }
    const run = await releaseGap.start({ from: oldServer.origin, to: newServer.origin });
    try {
      await page.goto(run.origin);
      await expect(page.getByRole('heading')).toHaveText('Build A');
      await page.getByRole('textbox', { name: 'Draft' }).fill('Never discard this draft');
      run.switchTo('to');
      await page.getByRole('button', { name: 'Load settings' }).click();
      await expect(page.getByRole('status')).toHaveText('Could not load settings');
      await expect(page.getByRole('textbox', { name: 'Draft' })).toHaveValue('Never discard this draft');
      // Confirm a fresh tab loads the candidate; only the stale session failed.
      const fresh = await context.newPage();
      await fresh.goto(run.origin);
      await expect(fresh.getByRole('heading')).toHaveText('Build B');
      await fresh.getByRole('button', { name: 'Load settings' }).click();
      await expect(fresh.getByRole('status')).toHaveText('Settings for build B');
      await fresh.close();
      await expect.poll(() => run.evidence().pending).toBe(0);
      run.assertHealthy(); // transport only; the stale action demonstrably failed.
      expect(run.evidence().requests.some(r => r.phase === 'to' && r.status === 404)).toBe(true);
    } finally { await run.close(); }
  });

  test('retaining explicit hashed assets preserves old action and draft; new tabs see new release', async ({ page, context }) => {
    const run = await releaseGap.start({
      from: oldServer.origin, to: newServer.origin,
      assets: { retain: [/^\/assets\/[a-z]+-[0-9a-f]{12}\.js$/] },
    });
    try {
      await page.goto(run.origin);
      await expect(page.getByRole('heading')).toHaveText('Build A');
      await page.getByRole('textbox', { name: 'Draft' }).fill('Never discard this draft');
      run.switchTo('to');
      await page.getByRole('button', { name: 'Load settings' }).click();
      await expect(page.getByRole('status')).toHaveText('Settings for build A');
      await expect(page.getByRole('textbox', { name: 'Draft' })).toHaveValue('Never discard this draft');
      expect(page.url()).toBe(run.origin + '/');
      const fresh = await context.newPage();
      await fresh.goto(run.origin);
      await expect(fresh.getByRole('heading')).toHaveText('Build B');
      await fresh.getByRole('button', { name: 'Load settings' }).click();
      await expect(fresh.getByRole('status')).toHaveText('Settings for build B');
      await fresh.close();
      await expect.poll(() => run.evidence().pending).toBe(0);
      run.assertHealthy();
      const retained = run.evidence().requests.find(r => r.attempts.some(a => a.role === 'retained'));
      expect(retained?.attempts).toEqual([
        { version: 'to', role: 'active', status: 404 },
        { version: 'from', role: 'retained', status: 200 },
      ]);
      expect(retained?.status).toBe(200);
    } finally { await run.close(); }
  });
});
