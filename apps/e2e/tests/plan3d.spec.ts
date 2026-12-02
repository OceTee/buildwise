import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { expectAccessible } from './helpers';

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

test('a plan drawing becomes 3D walls, doors and windows, measured from the drawing', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Already have a plan/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'See your plan in 3D' })).toBeVisible();
  await expectAccessible(page, 'plan to 3D');

  // A PDF exported at 1:100: the printed scale gives true sizes.
  await page.locator('#plan3d-file').setInputFiles(fixture('plan-a3-1to100.pdf'));
  const read = page.getByRole('region', { name: 'What was read' });
  await expect(read).toContainText('7 walls', { timeout: 60_000 });
  await expect(read).toContainText('6 doors and 5 windows');
  await expect(read).toContainText(/About 13\.\d+ × 10\.\d+ m outside/);
  await expect(read).toContainText('from the scale printed on the drawing');
  await expect(page.getByRole('img', { name: /3D model of the walls in your plan: 7 walls, 11 openings/ })).toBeVisible();

  // A crooked photo of a plan: straightened, read, and sized exactly once one known length is marked.
  await page.locator('#plan3d-file').setInputFiles(fixture('plan-photo.jpg'));
  await expect(read).toContainText('6 doors and 5 windows', { timeout: 60_000 });
  await expect(read).toContainText('turned 0.4°');
  await expect(read).toContainText('assume the walls are 225 mm thick');
  await read.getByRole('button', { name: 'Set the exact size' }).click();
  // The outside of the front wall, end to end: 14 m.
  const sheet = page.getByRole('img', { name: /click both ends of a length you know/ });
  await sheet.scrollIntoViewIfNeeded(); const box = (await sheet.boundingBox())!;
  const at = async (fx: number, fy: number) => page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
  const ends = await page.evaluate(() => {
    const svg = document.querySelector('.plan3d-sheet svg')!; const [x = 0, y = 0, w = 1, h = 1] = svg.getAttribute('viewBox')!.split(' ').map(Number);
    const walls = Array.from(svg.querySelectorAll('line.read-wall')).map((l) => ({ x1: Number(l.getAttribute('x1')), x2: Number(l.getAttribute('x2')), y: Number(l.getAttribute('y1')), y2: Number(l.getAttribute('y2')), t: Number(l.getAttribute('stroke-width')) }));
    const front = walls.filter((l) => l.y === l.y2).sort((a, b) => a.y - b.y)[0]!;
    return { a: [(front.x1 - front.t / 2 - x) / w, (front.y - y) / h], b: [(front.x2 + front.t / 2 - x) / w, (front.y - y) / h] };
  });
  await at(ends.a[0]!, ends.a[1]!); await at(ends.b[0]!, ends.b[1]!);
  await expect(read.getByRole('status')).toHaveText('2 of 2 points marked');
  await read.getByRole('textbox', { name: 'Length' }).fill('14');
  await read.getByRole('button', { name: 'Use this length' }).click();
  await expect(read).toContainText('from the length you marked');
  await expect(read).toContainText(/About 13\.[5-9]\d* × 10\.[5-9]\d* m outside/);
});
