import { test, expect } from '@playwright/test';

test('picker filters destinations without loading either engine and launches the adventure', async ({
  page,
}) => {
  const requests = [];
  const errors = [];
  page.on('request', (request) => requests.push(request.url()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'One address. Many universes.' })).toBeVisible();
  await expect(page.locator('.destination-card:visible')).toHaveCount(3);
  await page.getByRole('button', { name: 'Simulations', exact: true }).click();
  await expect(page.locator('.destination-card:visible')).toHaveCount(1);
  await expect(
    page.getByRole('link', { name: 'Launch simulation: Voxel Singularity' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Simulations', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('status')).toHaveText('1 destination ready to explore');
  await page.getByRole('button', { name: 'Web pages', exact: true }).click();
  await expect(
    page.getByRole('link', { name: 'Visit the archive: The Original Frequency' }),
  ).toBeVisible();
  expect(requests.some((url) => /phaser|three|\/src\/main\.js|\/blackhole\//.test(url))).toBe(
    false,
  );
  await page.getByRole('button', { name: 'Games', exact: true }).click();
  await page.getByRole('link', { name: 'Launch adventure: The Mirror Signal' }).click();
  await expect(page).toHaveURL(/\/mirror-signal\.html$/);
  await expect(page.getByRole('button', { name: 'BEGIN YOUR JOURNEY', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Return to the launch menu' }).click();
  await expect(page.locator('.destination-card:visible')).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('compact picker fits the viewport and keyboard navigation can launch a destination', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('.destination-card:visible')).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const link = page.getByRole('link', { name: 'Launch adventure: The Mirror Signal' });
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'BEGIN YOUR JOURNEY', exact: true })).toBeVisible();
});

test('destinations remain reachable without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('link', { name: 'Launch Voxel Singularity', exact: true }).click();
  await expect(page).toHaveURL(/\/blackhole\/$/);
  await context.close();
});

test('simulation initializes, spawns a planet, and returns to the picker', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('link', { name: 'Launch simulation: Voxel Singularity' }).click();
  await page.waitForFunction(() => window.VOXEL?.renderer.capabilities.isWebGL2);
  const before = await page.evaluate(() => window.VOXEL.bodies.stats().bodies);
  await page.getByRole('button', { name: 'SPAWN PLANET', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.VOXEL.bodies.stats().bodies)).toBe(before + 1);
  await expect(page.locator('#notice')).toBeHidden();
  await page.getByRole('link', { name: 'Launch menu', exact: true }).click();
  await expect(page.locator('.destination-card:visible')).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('existing adventure progress survives the picker and simulation', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() =>
    localStorage.setItem(
      'hoshi-mirror-signal-v1',
      JSON.stringify({ version: 1, completed: [0, 1], settings: { music: 0.15 } }),
    ),
  );
  const saved = await page.evaluate(() => localStorage.getItem('hoshi-mirror-signal-v1'));
  await page.getByRole('link', { name: 'Launch simulation: Voxel Singularity' }).click();
  await page.waitForFunction(() => window.VOXEL?.renderer.capabilities.isWebGL2);
  await page.getByRole('link', { name: 'Launch menu', exact: true }).click();
  expect(await page.evaluate(() => localStorage.getItem('hoshi-mirror-signal-v1'))).toBe(saved);
  await page.getByRole('link', { name: 'Launch adventure: The Mirror Signal' }).click();
  await expect(
    page.getByRole('button', { name: 'RETURN TO THE DEFIANT', exact: true }),
  ).toBeVisible();
  await expect(page.locator('#title-progress')).toHaveText('02 / 10');
  const progress = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('hoshi-mirror-signal-v1')),
  );
  expect(progress.completed).toEqual([0, 1]);
  expect(progress.settings.music).toBe(0.15);
});
