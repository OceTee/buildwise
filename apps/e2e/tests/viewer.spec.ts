import { expect, test } from '@playwright/test';
import { expectAccessible } from './helpers';

/** The design page's 3D viewer: every mode opens, says what it is doing and closes again. */
test('3D viewer: walk, floors, section, services, sun, wind, weather, materials, inspecting and measuring', async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/build?q=' + encodeURIComponent('A 4 bedroom duplex on a 60 by 120 ft plot'));
  await expect(page.getByRole('heading', { level: 1, name: 'What should it feel like?' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: /Tropical & open/ }).click();
  await page.getByRole('button', { name: 'Place it on your land' }).click();
  await page.getByRole('button', { name: 'Let Kọ́léNest place it' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Choose your design' })).toBeVisible({ timeout: 90_000 });
  await page.getByRole('button', { name: 'Choose this design' }).click();
  const bar = page.getByRole('toolbar', { name: 'What to do in 3D' }); await expect(bar).toBeVisible({ timeout: 60_000 });
  const mode = async (name: string) => { await bar.getByRole('button', { name, exact: true }).click(); const panel = page.getByRole('region', { name, exact: true }); await expect(panel).toBeVisible({ timeout: 30_000 }); return panel; };

  const walk = await mode('Walk inside');
  await expect(walk.getByRole('status')).toContainText('Outside', { timeout: 60_000 });
  // A thumb stick walks and steps sideways; sliding on the picture looks round.
  const stick = page.getByRole('group', { name: /^Walk: push up to walk forward/ }); await expect(stick).toBeVisible();
  await expect(page.getByRole('button', { name: 'Turn left' })).toHaveCount(0);
  await walk.getByLabel('Walk to').selectOption({ label: 'Living room' });
  await expect(walk.getByRole('status')).not.toContainText('Outside', { timeout: 150_000 });

  const systems = await mode('HVAC and MEP');
  await systems.getByRole('button', { name: 'Power', exact: true }).click();
  await systems.getByText('What is there').click();
  await systems.getByRole('button', { name: 'Supply and meter' }).click();
  await expect(systems.getByRole('status')).toContainText('phase');

  const sun = await mode('Sun');
  await sun.getByRole('button', { name: 'Sun on the floors' }).click();
  await expect(sun.getByRole('listitem').first()).toContainText(' h', { timeout: 60_000 });

  const wind = await mode('Wind');
  await expect(wind.getByRole('listitem').first()).toContainText(':', { timeout: 90_000 });

  const weather = await mode('Weather'); await expect(weather).toContainText('litres a second', { timeout: 60_000 }); await expect(weather.getByRole('status')).toContainText('soaked', { timeout: 60_000 });

  const inspect = await mode('Inspect');
  await inspect.getByText(/The whole scene/).click();
  await inspect.getByLabel('Find').selectOption({ label: 'Roof timbers' });
  await expect(inspect.getByRole('status')).toContainText('Hardwood');
  await inspect.getByLabel(/I know its mass/).fill('2500'); await inspect.getByRole('button', { name: 'Use it' }).click();
  await expect(inspect.getByRole('status')).toContainText('2.5 t');
  await inspect.getByText(/^Checks:/).click(); await expect(inspect).toContainText('0 problems');
  await (await mode('Cut open')).getByRole('button', { name: 'Front to back' }).click();

  const mats = await mode('Materials');
  await mats.locator('.btn').first().click();
  await mats.getByRole('button', { name: /Facing brick/ }).click();
  await expect(mats.getByRole('button', { name: /Facing brick/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(mats.getByRole('button', { name: /White render/ })).toContainText('−'); // painting it again would cost less

  await mode('Measure');
  const floor = await mode('Floor'); await floor.getByRole('button', { name: 'First floor' }).click();
  await expect(page.locator('.scene-room').first()).toBeAttached();
  await expectAccessible(page, 'viewer');
  await floor.getByRole('button', { name: 'Close and look from outside' }).click();
  await expect(bar.getByRole('button', { name: 'Look', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});
