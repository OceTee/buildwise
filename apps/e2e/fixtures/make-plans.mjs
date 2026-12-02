// Draws the sample floor plans in this folder (run: node fixtures/make-plans.mjs fixtures): an A3 PDF at 1:100 and a photo-like picture of it.
import { chromium } from '@playwright/test';
const out = process.argv[2];
// Plan in metres; drawn in mm on paper at 1:100 (1 m = 10 mm), offset on the sheet.
const T = 0.225, t = 0.15; const ox = 60, oy = 50; const m = (v) => v * 10;
const rect = (x, y, w, d, fill = '#222') => `<rect x="${ox + m(x)}" y="${oy + m(y)}" width="${m(w)}" height="${m(d)}" fill="${fill}"/>`;
const line = (x1, y1, x2, y2, w = 0.18, c = '#333') => `<line x1="${ox + m(x1)}" y1="${oy + m(y1)}" x2="${ox + m(x2)}" y2="${oy + m(y2)}" stroke="${c}" stroke-width="${w}"/>`;
const text = (x, y, s, size = 2.5) => `<text x="${ox + m(x)}" y="${oy + m(y)}" font-family="Arial" font-size="${size}" text-anchor="middle">${s}</text>`;
const W = 14, D = 11; let g = '';
// Outside walls: front (y=0) door 1.0 at 6..7, windows 1.5 at 2..3.5 and 9.5..11; back wall windows; sides.
g += rect(0, 0, 2, T) + rect(3.5, 0, 2.5, T) + rect(7, 0, 2.5, T) + rect(11, 0, 3, T);
g += rect(0, D - T, 3, T) + rect(4.2, D - T, 5.8, T) + rect(11.2, D - T, 2.8, T);
g += rect(0, 0, T, 4) + rect(0, 5.2, T, D - 5.2) + rect(W - T, 0, T, D);
// Inside walls: a corridor wall across at y=5 with doors, and room walls.
g += rect(T, 5, 1.5, t) + rect(2.6, 5, 3, t) + rect(6.5, 5, 4, t) + rect(11.4, 5, W - T - 11.4, t);
g += rect(5, T, t, 2.5) + rect(5, 3.6, t, 1.4) + rect(9.5, 5 + t, t, 2.4) + rect(9.5, 8.4, t, D - T - 8.4) + rect(5, 5 + t, t, D - T - 5 - t);
// Windows: three thin lines across each opening.
const win = (x1, y1, x2, y2, horiz) => [0.04, 0.11, 0.18].map((o) => horiz ? line(x1, y1 + o, x2, y2 + o, 0.15) : line(x1 + o, y1, x2 + o, y2, 0.15)).join('');
g += win(2, 0, 3.5, 0, true) + win(9.5, 0, 11, 0, true) + win(3, D - T, 4.2, D - T, true) + win(10, D - T, 11.2, D - T, true) + win(0, 4, 0, 5.2, false);
// Door swings: leaf and arc.
const door = (hx, hy, r, a0) => { let s = line(hx, hy, hx + r * Math.cos(a0 + Math.PI / 2), hy + r * Math.sin(a0 + Math.PI / 2), 0.2); let d = ''; for (let a = 0; a <= 90; a += 5) { const q = a0 + (a * Math.PI) / 180; d += `${a ? 'L' : 'M'}${ox + m(hx + r * Math.cos(q))} ${oy + m(hy + r * Math.sin(q))}`; } return s + `<path d="${d}" fill="none" stroke="#555" stroke-width="0.13"/>`; };
g += door(6, T, 1, 0) + door(1.7, 5 + t, 0.9, 0) + door(10.5, 5 + t, 0.9, 0) + door(5, 2.7, 0.9, -Math.PI / 2) + door(9.5, 7.6, 0.8, -Math.PI / 2);
// Furniture, labels, dimensions, a grid of tiles in the bathroom.
g += line(1, 6.5, 3, 6.5) + line(3, 6.5, 3, 8.5) + line(3, 8.5, 1, 8.5) + line(1, 8.5, 1, 6.5) + line(7, 1.5, 8.5, 1.5) + line(8.5, 1.5, 8.5, 3) + line(8.5, 3, 7, 3) + line(7, 3, 7, 1.5);
for (let i = 10; i < 13.5; i += 0.3) g += line(i, 5.4, i, 7.3, 0.08, '#999');
g += text(2.5, 2.5, 'BEDROOM 1') + text(7.5, 3.8, 'LIVING ROOM') + text(12, 3, 'BEDROOM 2') + text(2.5, 9.6, 'KITCHEN') + text(7.2, 8, 'DINING') + text(12, 9, 'MASTER BEDROOM') + text(7, 4.6, 'HALL', 2);
g += line(0, -1.2, W, -1.2, 0.13) + line(0, -1.5, 0, -0.9, 0.13) + line(W, -1.5, W, -0.9, 0.13) + text(W / 2, -1.5, '14000', 2.2);
g += line(-1.2, 0, -1.2, D, 0.13) + text(-2, D / 2, '11000', 2.2);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" viewBox="0 0 420 297"><rect width="420" height="297" fill="#fff"/><rect x="8" y="8" width="404" height="281" fill="none" stroke="#000" stroke-width="0.5"/>${g}<text x="300" y="275" font-family="Arial" font-size="5">GROUND FLOOR PLAN</text><text x="300" y="283" font-family="Arial" font-size="3.5">SCALE 1:100 @ A3</text></svg>`;
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1587, height: 1123 } });
await p.setContent(`<html><body style="margin:0">${svg}</body></html>`);
await p.pdf({ path: `${out}/plan-a3-1to100.pdf`, width: '420mm', height: '297mm', printBackground: true, pageRanges: '1' });

// A photo-like copy: tilted half a degree, greyish paper, soft and noisy.
await p.setContent(`<html><body style="margin:0;background:#bbb"><div style="filter:blur(0.6px) contrast(0.85) brightness(0.93);transform:rotate(0.4deg);transform-origin:center"><img style="width:1587px" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"></div></body></html>`);
await p.screenshot({ path: `${out}/plan-photo.jpg`, type: 'jpeg', quality: 70 });
await b.close(); console.log('ok');
