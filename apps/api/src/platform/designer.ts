import { apiOf, askModel, firstAnswer, GEMINI_BASE, geminiHeaders, modelChain, type ModelSettings } from './ask.js';
import { anthropicClient, SERVER_FALLBACK } from './providers.js';
/** The AI designer: a model composing a building as structured JSON, and critiquing a snapshot of it. */

export interface DesignerInput { system: string; prompt: string; schema: Record<string, unknown>; maxOutputTokens?: number; /** One of several quick attempts: light models first, short waits. */ quick?: boolean }
/** A 3D snapshot for the designer to look at. */
export interface CritiqueInput extends DesignerInput { image: { mediaType: 'image/png' | 'image/jpeg'; data: string } }
export interface DesignerProvider {
  live: boolean;
  model: string;
  engineGeometry?: boolean;
  /** The parsed JSON answer, or null when the model failed, declined or was cut short. */
  compose(input: DesignerInput): Promise<unknown | null>;
  /** Only models that can see images. */
  critique?(input: CritiqueInput): Promise<unknown | null>;
}

export const noDesigner: DesignerProvider = { live: false, model: 'engine', compose: async () => null };

export interface GeminiDesignerSettings extends ModelSettings { transport?: 'interactions' | 'generateContent' }

/** Text of the first model_output step (thought steps are skipped). */
export function interactionText(body: unknown): string | null {
  const steps = (body as { steps?: { type?: string; content?: { type?: string; text?: string }[] }[] })?.steps;
  if (!Array.isArray(steps)) return null;
  for (const st of steps) {
    if (st?.type !== 'model_output' || !Array.isArray(st.content)) continue;
    const text = st.content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('');
    if (text) return text;
  }
  return null;
}

const LIMITS = ['minimum', 'maximum', 'minItems', 'maxItems'];

/** A JSON schema without the given keywords at any depth (property names are kept); `close` shuts every object. */
export function stripSchema(schema: unknown, drop: readonly string[], close = false): unknown {
  if (Array.isArray(schema)) return schema.map((x) => stripSchema(x, drop, close));
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = Object.fromEntries(Object.entries(schema).filter(([k]) => !drop.includes(k)).map(([k, v]) => [k,
    k === 'properties' ? Object.fromEntries(Object.entries(v as object).map(([p, d]) => [p, stripSchema(d, drop, close)])) : stripSchema(v, drop, close)]));
  if (close && out.type === 'object') out.additionalProperties = false;
  return out;
}

/** Gemini refuses schemas with "too many states": numeric and array limits are dropped (BuildWise checks them). */
export const geminiSchema = (schema: unknown) => stripSchema(schema, LIMITS);

/** Gemini function declarations take a JSON Schema subset: limits and open-ended objects are described, not enforced. */
export const toolSchema = (schema: unknown) => stripSchema(schema, [...LIMITS, 'additionalProperties']);

/** `model` may be a chain (best first): a busy, slow or cut-short model hands over to the next. */
export function createGeminiDesigner(cfg: GeminiDesignerSettings): DesignerProvider {
  const api = apiOf(cfg, GEMINI_BASE), { warn } = api, models = modelChain(cfg.model);
  // Many quick attempts with corrections in between beat one slow one: the light models first, and no long waits.
  const quick = [...models.filter((m) => /lite/.test(m)), ...models.filter((m) => !/lite/.test(m))].slice(0, 3), content = cfg.transport === 'generateContent';
  const once = async (model: string, { system, prompt, schema, maxOutputTokens, quick: fast }: DesignerInput, image?: CritiqueInput['image']): Promise<{ value: unknown } | 'next' | null> => {
    const { body, retry } = await askModel({
      ...api, name: `gemini designer: ${model}`, url: content ? `${api.base}/models/${encodeURIComponent(model)}:generateContent` : `${api.base}/interactions`,
      headers: geminiHeaders(cfg.apiKey), timeoutMs: fast ? 40_000 : cfg.timeoutMs ?? 180_000,
      body: JSON.stringify(content ? {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }, ...(image ? [{ inlineData: { mimeType: image.mediaType, data: image.data } }] : [])] }],
        generationConfig: { maxOutputTokens: maxOutputTokens ?? 12_000, responseMimeType: 'application/json', responseJsonSchema: geminiSchema(schema) },
      } : {
        model,
        system_instruction: system,
        // With a picture (the critique): the prompt and the image as content parts; Gemini can see.
        input: image ? [{ type: 'text', text: prompt }, { type: 'image', data: image.data, mime_type: image.mediaType }] : prompt,
        store: false,
        generation_config: { thinking_level: 'medium', max_output_tokens: maxOutputTokens ?? 60_000 },
        response_format: { type: 'text', mime_type: 'application/json', schema: geminiSchema(schema) },
      }),
    });
    if (!body) return retry ? 'next' : null;
    if (body?.status && body.status !== 'completed') { warn(`gemini designer: ${model} status ${String(body.status).slice(0, 30)}`); return 'next'; }
    const candidate = body?.candidates?.[0], text = content
      ? candidate?.finishReason === 'STOP' ? candidate.content?.parts?.filter((part: { thought?: boolean }) => !part.thought).map((part: { text?: string }) => part.text ?? '').join('') : null
      : interactionText(body);
    if (!text) { warn(`gemini designer: ${model} gave no text`); return 'next'; }
    try { return { value: JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')) }; } catch { warn(`gemini designer: ${model} answer is not JSON`); return 'next'; }
  };
  const run = async (input: DesignerInput, image?: CritiqueInput['image']) =>
    (await firstAnswer(input.quick ? quick : models, (m) => once(m, input, image)))?.value ?? null;
  return {
    live: true,
    model: models.join(','),
    compose: (input) => run(input),
    critique: (input) => run(input, input.image),
  };
}


// ---------------------------------------------------------------- Claude as the designer

/** Claude's structured output: no numeric or length limits, every object closed (BuildWise still checks the limits). */
export const claudeSchema = (schema: unknown) => stripSchema(schema, [...LIMITS, 'minLength', 'maxLength', 'multipleOf'], true);

/** The text of a Claude answer, parsed as JSON (null when it declined or was cut short). */
function claudeJson(msg: { stop_reason: string | null; content: { type: string; text?: string }[] }, warn: (m: string) => void): unknown | null {
  if (msg.stop_reason === 'refusal') {
    // Keep what the API says about the refusal (category, which model) so false positives can be traced.
    const details = (msg as { stop_details?: unknown }).stop_details;
    warn(`claude designer: declined${details ? ` ${JSON.stringify(details).slice(0, 300)}` : ''}`);
    return null;
  }
  if (msg.stop_reason === 'max_tokens') { warn('claude designer: answer cut short'); return null; }
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
  try { return JSON.parse(text); } catch { warn('claude designer: answer is not JSON'); return null; }
}

/** Claude as the designer, and as its critic. */
export async function createClaudeDesigner(cfg: { apiKey: string; model: string; warn?: (m: string) => void }): Promise<DesignerProvider> {
  const client = await anthropicClient(cfg.apiKey, 600_000), warn = cfg.warn ?? ((m: string) => console.warn(m));
  const run = async (system: string, content: unknown[], schema: Record<string, unknown>) => {
    // Long structured answers (a whole building): stream, and take the final message.
    const stream = client.beta.messages.stream({
      model: cfg.model,
      max_tokens: 128_000,
      ...SERVER_FALLBACK,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: claudeSchema(schema) as Record<string, unknown> } },
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: content as never }],
    } as never);
    return claudeJson(await stream.finalMessage() as never, warn);
  };
  return {
    live: true,
    model: cfg.model,
    compose: ({ system, prompt, schema }) => run(system, [{ type: 'text', text: prompt }], schema),
    critique: ({ system, prompt, schema, image }) => run(system, [
      { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } },
      { type: 'text', text: prompt },
    ], schema),
  };
}

/** The first designer's answer, trying each in turn; a failure is logged by its error name and the next one asked. */
async function firstOf(list: DesignerProvider[], failed: string, ask: (d: DesignerProvider) => Promise<unknown | null>) {
  for (const d of list) {
    try { const r = await ask(d); if (r) return r; } catch (err) { console.warn(`designer ${d.model} ${failed}: ${(err as Error)?.name ?? 'error'}`); }
  }
  return null;
}

/** Tries each designer in turn: the first answer wins. */
export function chainDesigners(list: DesignerProvider[]): DesignerProvider {
  const live = list.filter((d) => d.live);
  if (!live.length) return noDesigner;
  const seers = live.filter((d) => d.critique);
  return {
    live: true,
    model: live.map((d) => d.model).join(' > '),
    compose: (input) => firstOf(live, 'failed', (d) => d.compose(input)),
    // Every designer that can see, in order: one that fails or declines hands the picture to the next.
    ...(seers.length ? { critique: (input: CritiqueInput) => firstOf(seers, 'critique failed', (d) => d.critique!(input)) } : {}),
  };
}
