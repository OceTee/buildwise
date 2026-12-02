import { PLAN_READ, statedScale, type PlanBitmap } from '@bw/domain';

/** A drawing sheet in the browser: a picture to show, the grey bitmap the reader takes, and any scale the drawing states. */
export interface Sheet { url: string; width: number; height: number; bitmap: PlanBitmap; stated: number | null; pages: number }

const MAX = PLAN_READ.maxSide;

/** Draws a canvas into a sheet: the picture, and its pixels as grey levels. */
function fromCanvas(canvas: HTMLCanvasElement, stated: number | null, pages: number): Sheet {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height); const grey = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0, j = 0; j < grey.length; i += 4, j++) {
    // Transparent paper is white paper.
    const a = data[i + 3]! / 255; grey[j] = Math.round(255 * (1 - a) + a * (0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!));
  }
  return { url: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height, bitmap: { width: canvas.width, height: canvas.height, data: grey }, stated, pages };
}

/** A picture (PNG, JPEG, WebP), at most `MAX` pixels on its long side. */
export async function readPicture(file: File): Promise<Sheet> {
  const img = await createImageBitmap(file); const k = Math.min(1, MAX / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas'); canvas.width = Math.round(img.width * k); canvas.height = Math.round(img.height * k);
  const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(img, 0, 0, canvas.width, canvas.height); img.close();
  return fromCanvas(canvas, null, 1);
}

/** One page of a PDF drawn at `MAX` pixels on its long side, with the scale it states ("1:100") worked into metres per pixel. */
export async function readPdfPage(file: File, page: number): Promise<Sheet> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }); const doc = await task.promise;
  try {
    const p = await doc.getPage(Math.min(Math.max(1, page), doc.numPages)); const base = p.getViewport({ scale: 1 });
    const viewport = p.getViewport({ scale: MAX / Math.max(base.width, base.height) });
    const canvas = document.createElement('canvas'); canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await p.render({ canvas, viewport }).promise;
    const text = (await p.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ');
    // A PDF point is 1/72 inch.
    const stated = statedScale(text, (base.width * 25.4) / 72, canvas.width);
    return fromCanvas(canvas, stated, doc.numPages);
  } finally { void task.destroy(); }
}
