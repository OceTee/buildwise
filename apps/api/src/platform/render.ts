import { apiOf, askModel, OPENAI_BASE, type OpenAiSettings } from './ask.js';

/** Photoreal renders of the 3D snapshot (OpenAI images). Null when the model declined or failed; key, prompt and image never logged. */
export interface RenderInput { png: Buffer; prompt: string }
export interface RenderProvider { kind: 'openai' | 'none'; render(input: RenderInput): Promise<{ png: Buffer } | null> }

export const noRender: RenderProvider = { kind: 'none', render: async () => null };

export const DEFAULT_RENDER_MODEL = 'gpt-image-1.5';
/** Landscape output, the shape of an architectural exterior view. */
export const RENDER_SIZE = '1536x1024';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const isPng = (b: Buffer) => b.length > PNG_MAGIC.length && b.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC);

/** OpenAI image edits with the snapshot as input (GPT image models answer base64; `response_format` is not sent). */
export function createOpenAiRender(cfg: OpenAiSettings): RenderProvider {
  const model = cfg.model || DEFAULT_RENDER_MODEL, api = apiOf(cfg, OPENAI_BASE);
  // High input fidelity keeps the snapshot's geometry; only the gpt-image-1 / 1.5 family accepts the parameter.
  const fidelity = model === 'gpt-image-1' || model.startsWith('gpt-image-1.5');
  return {
    kind: 'openai',
    async render({ png, prompt }) {
      const form = new FormData();
      form.append('model', model);
      form.append('image[]', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'model.png');
      for (const [k, v] of Object.entries({ prompt, n: '1', size: RENDER_SIZE, quality: 'medium', output_format: 'png' })) form.append(k, v);
      if (fidelity) form.append('input_fidelity', 'high');
      const { body } = await askModel({ ...api, name: 'openai render:', url: `${api.base}/images/edits`, headers: { authorization: `Bearer ${cfg.apiKey}` }, body: form, timeoutMs: cfg.timeoutMs ?? 150_000 });
      const out = b64Image(body, api.warn, 'openai render');
      if (out && !isPng(out)) api.warn('openai render: the response is not a PNG');
      return out && isPng(out) ? { png: out } : null;
    },
  };
}

/** The base64 image of an OpenAI Images answer (`data[0].b64_json`), or null with a warning when there is none. */
export function b64Image(body: any, warn: (m: string) => void, name: string): Buffer | null {
  if (!body) return null;
  const b64 = body?.data?.[0]?.b64_json;
  if (typeof b64 === 'string' && b64) return Buffer.from(b64, 'base64');
  warn(`${name}: no image in the response`);
  return null;
}
