import { expect, test } from '@playwright/test';
import { expectAccessible } from './helpers';

/** The message box in reach on every design page: room sizes in plain words, what they cost, and the way back. */
test('message box: change rooms in your own words, see the estimate, undo', async ({ page }) => {
  test.setTimeout(240_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/build?q=' + encodeURIComponent('A 4 bedroom duplex on a 60 by 120 ft plot'));
  await expect(page.getByRole('heading', { level: 1, name: 'What should it feel like?' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: /Modern & clean/ }).click();
  await page.getByRole('button', { name: 'Place it on your land' }).click();
  await page.getByRole('button', { name: 'Let Kọ́léNest place it' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Choose your design' })).toBeVisible({ timeout: 90_000 });
  await page.getByRole('button', { name: 'Choose this design' }).click();

  const bar = page.getByRole('region', { name: 'Ask or change' }); const box = page.getByLabel('Ask, or say what to change');
  await expect(box).toBeVisible({ timeout: 60_000 });
  const say = async (text: string) => { await box.fill(text); await box.press('Enter'); };

  await say('make the kitchen a bit bigger');
  await expect(bar.getByRole('log')).toContainText(/Kitchen is now [\d.]+ m²/, { timeout: 30_000 });
  await expect(bar.getByRole('log')).toContainText(/The estimate (goes from|stays at)/);
  await bar.getByRole('button', { name: 'A little more' }).click();
  await expect(bar.getByRole('log')).toContainText('A little more');
  await expectAccessible(page, 'message box');

  // The words fit several rooms: it asks which.
  await say('the bathroom is too small');
  const which = bar.getByRole('group', { name: 'Which room?' }); await expect(which).toBeVisible({ timeout: 30_000 });
  const first = which.getByRole('button').first(); const name = (await first.innerText()).trim();
  await first.click();
  await expect(bar.getByRole('log')).toContainText(new RegExp(`${name} (is now|\\()`), { timeout: 30_000 });

  await say('make the guest wc a touch bigger');
  await expect(bar.getByRole('button', { name: 'Undo Guest WC' })).toBeVisible({ timeout: 30_000 });
  await say('undo');
  await expect(bar.getByRole('log')).toContainText('Guest WC is back as it was.', { timeout: 30_000 });

  // The whole house: every room grows together.
  await say('make the house bigger');
  await expect(bar.getByRole('log')).toContainText(/(Every room is|The rooms are) larger: the house is now \d+ m²/, { timeout: 30_000 });
  await bar.getByRole('button', { name: 'Undo the house' }).click();
  await expect(bar.getByRole('log')).toContainText('The house is back as it was.');

  // Still there on the other tabs, and it answers questions too.
  await page.getByRole('navigation', { name: 'Your design' }).getByRole('button', { name: 'Cost' }).click();
  await expect(box).toBeVisible();
  await say('how big should a kitchen be?');
  await expect(bar.getByRole('log').locator('.bubble.assistant').last()).not.toContainText('back as it was', { timeout: 30_000 });
});
