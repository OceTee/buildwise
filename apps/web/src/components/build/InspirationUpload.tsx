'use client';
import { useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import type { PlanPattern } from '@bw/domain';
import { call, errorText } from '@/lib/client';

/** Shrinks a photo or screenshot in the browser (longest side 1600 px, JPEG) before it is sent, so phones upload fast. */
async function shrink(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('That file is not an image we can read.')); i.src = url; });
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } finally { URL.revokeObjectURL(url); }
}

/**
 * Optional: a floor plan or a house the person loves. BuildWise reads the ideas in it (how the rooms are arranged, the
 * look) and mixes them into the designs; the picture itself is not kept and nothing is copied from it.
 */
export function InspirationUpload({ patterns, onAdd, onRemove }: { patterns: PlanPattern[]; onAdd: (p: PlanPattern) => void; onRemove: (id: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setNote('');
    try {
      const image = await shrink(file);
      const r = await call<{ source: 'ai' | 'none'; pattern?: PlanPattern; reason?: string }>('/v1/build/references/upload', { body: { image } });
      if (r.source === 'ai' && r.pattern) onAdd(r.pattern);
      else setNote(r.reason === 'not_a_plan' ? 'That does not look like a floor plan or a house. Try a plan, a screenshot of one, or a photo of a house.' : 'Kọ́léNest could not read that one right now. You can carry on without it.');
    } catch (e) { setNote(errorText(e)); } finally { setBusy(false); if (input.current) input.current.value = ''; }
  };
  return (
    <details className="card-inset inspiration" open={patterns.length > 0}>
      <summary className="small"><strong>Have a plan or a house you love?</strong> <span className="muted">(optional)</span></summary>
      <div className="stack-sm">
        <p className="small muted">Upload a floor plan, a screenshot of one, or a photo of a house. Kọ́léNest reads the ideas in it (how the rooms are arranged, the look) and mixes them into your designs. The picture is not kept, and your designs are new, not copies.</p>
        {patterns.length > 0 && (
          <ul className="plain chips" aria-label="Your inspiration">
            {patterns.map((p) => (
              <li key={p.id} className="chip">
                {p.name}
                <button type="button" className="chip-x" aria-label={`Remove ${p.name}`} onClick={() => onRemove(p.id)}><X size={12} aria-hidden="true" /></button>
              </li>
            ))}
          </ul>
        )}
        <label className="btn btn-small">
          <ImagePlus size={16} aria-hidden="true" /> {busy ? 'Reading your picture…' : patterns.length ? 'Add another' : 'Upload a picture'}
          <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={busy || patterns.length >= 3} onChange={(e) => void pick(e.target.files?.[0])} />
        </label>
        {note && <p className="small notice" role="status">{note}</p>}
      </div>
    </details>
  );
}
