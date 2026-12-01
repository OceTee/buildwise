import { expect, test } from '@playwright/test';
import { expectAccessible } from './helpers';

/** Round, triangular and split-level houses: their plan, their 3D and a walk inside, from a saved build. */
for (const [idea, kind, id] of [['ring', 'Ring House', 'free-789948889-ring-1s-3b'], ['arrow', 'Arrow House', 'free-801707359-arrow-1s-3b'], ['half-level', 'Half Level House', 'free-789948889-half-level-1s-3b']] as const) {
  test(`${kind}: drawn, shown in 3D and walked`, async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = []; page.on('pageerror', (e) => errors.push(String(e)));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript((designId) => { if (!localStorage.getItem('bw-build-v1')) localStorage.setItem('bw-build-v1', JSON.stringify({ step: 'overview', plot: { widthM: 22, depthM: 40 }, unit: 'm', brief: { type: 'bungalow', storeys: 1, bedrooms: 3 }, picked: true, designId, chat: [], edits: {}, landscape: {}, project: {} })); }, id);
    await page.goto('/build');
    const bar = page.getByRole('toolbar', { name: 'What to do in 3D' }); await expect(bar).toBeVisible({ timeout: 90_000 });
    await expect(page.getByRole('heading', { level: 1, name: kind })).toBeVisible();
    // What is worked out on a straight plan is not offered.
    await expect(bar.getByRole('button', { name: 'Wind', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Plan drawing' }).click();
    await expect(page.getByRole('img', { name: /^Floor plan drawing of/ })).toBeVisible({ timeout: 30_000 });
    await expectAccessible(page, `shaped: ${idea}`);
    await page.getByRole('button', { name: 'From the street' }).click();
    await bar.getByRole('button', { name: 'Walk inside', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Walk inside', exact: true }).getByRole('status')).toContainText('Outside', { timeout: 60_000 });
    // Its drawings.
    await page.goto('/build/drawings');
    await expect(page.getByRole('heading', { level: 1, name: new RegExp(kind) })).toBeVisible({ timeout: 60_000 });
    expect(errors).toEqual([]);
  });
}
