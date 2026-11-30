// AI helpers for the staff console, on Google's Gemini API.
//
// Ground rules (keep them when adding features):
//  * AI drafts, reads and summarises. Staff decide. Nothing here moves money, changes
//    Stripe, or writes to a member record.
//  * Send only the fields a feature needs. No addresses, phone numbers or dates of birth
//    unless the feature can't work without them.
//  * Everything can be switched off: AI_ENABLED=true and GEMINI_API_KEY must both be set.
//    With either missing, every AI panel simply doesn't render.
//  * Results are saved in ai_notes, keyed by the exact inputs, so the same question about
//    the same data is asked once.
import crypto from "crypto";
import { db, DuplicateError } from "./store";

const MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const ENDPOINT = (m: string) => `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`;
// Bump when a prompt changes, so old saved answers aren't reused.
const PROMPT_VERSION = "3";

export const aiEnabled = () => process.env.AI_ENABLED === "true" && Boolean(process.env.GEMINI_API_KEY);
export const aiModel = () => MODEL;

export class AiError extends Error {}

/** Gemini's schema dialect (OpenAPI subset). */
export type Schema =
  | { type: "STRING"; enum?: string[]; nullable?: boolean; description?: string }
  | { type: "BOOLEAN" | "INTEGER" | "NUMBER"; nullable?: boolean; description?: string }
  | { type: "ARRAY"; items: Schema; description?: string }
  | { type: "OBJECT"; properties: Record<string, Schema>; required?: string[]; nullable?: boolean; description?: string };

export type Part = { text: string } | { inline_data: { mime_type: string; data: string } };
export const filePart = (bytes: Buffer, mime: string): Part => ({ inline_data: { mime_type: mime, data: bytes.toString("base64") } });

/** File types Gemini can read inline. */
export const READABLE = ["application/pdf", "image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"];

const HOUSE_RULES = `You help the staff of NextFab, a makerspace in Philadelphia, PA.
Rules:
- Use only the facts you are given. If something isn't in the facts, say you don't know; never guess dates, amounts or names.
- Write plain, friendly US English. Short sentences. No jargon, no emojis.
- You only suggest. A staff member decides and does everything. Never say an action has been taken.
- Never promise refunds, discounts, exceptions or dates that aren't in the facts.
- Never include links, phone numbers or card numbers in anything written to a member.
- In anything written to a member, write dates like "May 30, 2027" and never mention internal systems (Stripe, CRM, Supabase, the console). Say "your membership", "your payment", "your card".`;

// Tried in order when the main model is busy (503/429) or slow, so a Gemini load spike
// doesn't leave staff without an answer.
const FALLBACKS = (process.env.GEMINI_FALLBACK_MODELS ?? "gemini-3.5-flash-lite,gemini-3-flash-preview").split(",").map((s) => s.trim()).filter(Boolean);
class Busy extends AiError {}

export async function generate<T>(opts: { task: string; parts: Part[]; schema: Schema; timeoutMs?: number }): Promise<T & { _model?: string }> {
  if (!aiEnabled()) throw new AiError("AI is switched off.");
  const models = [MODEL, ...FALLBACKS.filter((m) => m !== MODEL)];
  let last: AiError = new AiError("No AI model answered.");
  for (const m of models) {
    try {
      const out = await generateWith<T>(m, opts);
      return Object.assign(out as object, { _model: m }) as T & { _model?: string };
    } catch (err) {
      last = err as AiError;
      if (!(err instanceof Busy)) throw err;
    }
  }
  throw new AiError(`The AI is busy right now. Try again in a minute. (${last.message})`);
}

async function generateWith<T>(model: string, opts: { task: string; parts: Part[]; schema: Schema; timeoutMs?: number }): Promise<T> {
  const key = process.env.GEMINI_API_KEY!;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 18_000);
  try {
    const res = await fetch(ENDPOINT(model), {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: `${HOUSE_RULES}\n\nTask:\n${opts.task}` }] },
        contents: [{ role: "user", parts: opts.parts }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: opts.schema,
          temperature: 0.3,
          thinkingConfig: { thinkingLevel: "low" },
        },
      }),
    });
    const body = (await res.json().catch(() => null)) as {
      error?: { message?: string };
      candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
    } | null;
    if (res.status === 503 || res.status === 429 || res.status >= 500) throw new Busy(`${model}: ${body?.error?.message ?? res.status}`);
    if (res.status === 400 && /unable to process input|media|document has no pages/i.test(body?.error?.message ?? ""))
      throw new AiError("The AI couldn't open this file (it may be empty, damaged or password-protected). Check it by eye.");
    if (!res.ok) throw new AiError(`AI request failed (${res.status}): ${body?.error?.message ?? "no details"}`);
    const text = (body?.candidates?.[0]?.content?.parts ?? []).filter((p) => typeof p.text === "string" && !p.thought).map((p) => p.text).join("");
    if (!text) throw new AiError(`The AI returned nothing (${body?.candidates?.[0]?.finishReason ?? "no reason given"}).`);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new AiError("The AI's answer wasn't in the expected format.");
    }
  } catch (err) {
    if (err instanceof AiError) throw err;
    if ((err as Error).name === "AbortError") throw new Busy(`${model} took too long to answer`);
    throw new AiError(`AI request failed: ${(err as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

export type Saved<T> = { value: T; at: string; model: string };

/** Ask once per distinct input; later calls with the same input read the saved answer. */
export async function remembered<T>(kind: string, targetId: string, input: unknown, run: () => Promise<T>, opts: { fresh?: boolean } = {}): Promise<Saved<T>> {
  const hash = crypto.createHash("sha256").update(JSON.stringify({ input, MODEL, PROMPT_VERSION })).digest("hex").slice(0, 32);
  const cacheKey = `${kind}:${targetId}:${hash}`;
  if (!opts.fresh) {
    const hit = await db.findOne("ai_notes", { cache_key: cacheKey }).catch(() => null);
    if (hit) return { value: hit.output as T, at: String(hit.created_at), model: String(hit.model ?? MODEL) };
  }
  const raw = (await run()) as T & { _model?: string };
  const model = raw && typeof raw === "object" && raw._model ? raw._model : MODEL;
  if (raw && typeof raw === "object") delete raw._model;
  const value = raw as T;
  const at = new Date().toISOString();
  try {
    const existing = opts.fresh ? await db.findOne("ai_notes", { cache_key: cacheKey }).catch(() => null) : null;
    if (existing) await db.rawUpdate("ai_notes", existing.id, { output: value, model });
    else await db.rawInsert("ai_notes", { cache_key: cacheKey, kind, target_id: targetId, model, output: value });
  } catch (err) {
    if (!(err instanceof DuplicateError)) console.error("[ai] couldn't save result", kind, err);
  }
  return { value, at, model };
}
