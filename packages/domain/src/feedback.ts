import { defineMachine } from './core';
import { scanText, textFlags } from './listings';
import type { MarketPack } from './market';

/** Public-beta feedback, triaged by staff; kept without contact details (a person who wants a reply gives a contact). */
export const FEEDBACK_CATEGORIES = ['bug', 'idea', 'other'] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];
export const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = { bug: 'Something is not working', idea: 'An idea or suggestion', other: 'Something else' };

export const FEEDBACK_STATES = ['open', 'triaged', 'closed'] as const;
export type FeedbackState = (typeof FEEDBACK_STATES)[number];
export type FeedbackCommand = 'triage' | 'close' | 'reopen';
export const feedbackMachine = defineMachine<FeedbackState, FeedbackCommand>('Feedback', FEEDBACK_STATES, [
  ['triage', 'open', 'triaged'],
  ['close', ['open', 'triaged'], 'closed'],
  ['reopen', ['triaged', 'closed'], 'open'],
]);

export const FEEDBACK_MIN_CHARS = 10;
export const FEEDBACK_MAX_CHARS = 2000;

/** Keeps only the path of the page the person was on: no host, no query string (searches can hold personal text). */
export function feedbackPagePath(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const path = new URL(url, 'https://buildwise.invalid').pathname.replace(/[^\w\-/.~%[\]]/g, '').slice(0, 300);
    return path.startsWith('/') ? path : null;
  } catch {
    return null;
  }
}

export interface FeedbackScreen { message: string; flags: string[] }

/** Removes phones and emails, flags links, payment instructions and scam phrases; prohibited items are never refused (people report them). */
export function screenFeedback(text: string, pack: Pick<MarketPack, 'scamPhrases' | 'prohibitedTerms' | 'restrictedTerms' | 'paymentTerms'>): FeedbackScreen {
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  const flags = new Set(textFlags(scanText(clean, pack)));
  const redacted = removeContacts(clean);
  if (redacted !== clean) flags.add('contact_removed');
  return { message: redacted.slice(0, FEEDBACK_MAX_CHARS), flags: [...flags].sort() };
}

/** Emails and long digit runs (phone numbers) out; the assistant's `redact` is this with a 1000-character cap. */
export const removeContacts = (text: string) => text.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]').replace(/\+?\d[\d\s-]{8,}\d/g, '[number]');

/** A contact the person typed so we can reply: an email address or a phone number, nothing else. */
export function feedbackContact(value: string | null | undefined): string | null | 'invalid' {
  const v = (value ?? '').trim();
  if (!v) return null;
  if (/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(v) && v.length <= 120) return v.toLowerCase();
  const digits = v.replace(/[\s()-]/g, '');
  return /^\+?\d{7,15}$/.test(digits) ? digits : 'invalid';
}
