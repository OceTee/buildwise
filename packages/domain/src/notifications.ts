import type { MarketPack } from './market';
import { LIVE_QUOTE_STATES, type QuoteState, type RfqState } from './procurement';

/** Notifications and timely state (spec §16, §21.1): off-platform topics, SMS caps, time-based state before the scheduler runs. */
export type NotificationTopic = 'messages' | 'quotes' | 'listings';
export type NotificationChannel = 'email' | 'sms';
export type NotificationPrefs = Record<NotificationTopic, Record<NotificationChannel, boolean>>;

export const NOTIFICATION_TOPICS: { topic: NotificationTopic; label: string; help: string }[] = [
  { topic: 'messages', label: 'Chat messages', help: 'Once per conversation until you read it.' },
  { topic: 'quotes', label: 'Quote requests, quotes and requests for quotes', help: 'New requests, answers and invitations to quote.' },
  { topic: 'listings', label: 'Your listings', help: 'Approved, needs changes, blocked or expired.' },
];

/** Email on for everything; SMS off for chat (it is the noisiest and costs the most), on for the rest. */
export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  messages: { email: true, sms: false },
  quotes: { email: true, sms: true },
  listings: { email: true, sms: true },
};

/** Stored preferences over the defaults; unknown keys and non-boolean values are ignored. */
export function notificationPrefs(stored: unknown): NotificationPrefs {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Record<string, Record<string, unknown> | undefined>;
  const pick = (t: NotificationTopic, c: NotificationChannel) => {
    const v = raw[t]?.[c];
    return typeof v === 'boolean' ? v : DEFAULT_NOTIFICATION_PREFS[t][c];
  };
  return Object.fromEntries(NOTIFICATION_TOPICS.map(({ topic }) => [topic, { email: pick(topic, 'email'), sms: pick(topic, 'sms') }])) as NotificationPrefs;
}

/** The one channel a copy goes out on: email if wanted and really connected (or neither is, for the dev outbox), else SMS. */
export function mirrorChannel(prefs: NotificationPrefs, topic: NotificationTopic, person: { email: string | null; phone: string | null }, live: { email: boolean; sms: boolean }): NotificationChannel | null {
  const { email, sms } = prefs[topic], mail = email && person.email;
  return mail && (live.email || !live.sms) ? 'email' : sms && person.phone ? 'sms' : mail ? 'email' : null;
}

/** Title of the one unread notification per conversation. */
export const messageNotificationTitle = (count: number, from: string) => (count <= 1 ? `New message from ${from}` : `${count} new messages from ${from}`);

/** The caps that apply to a number: the daily total and its calling code's (the longest configured prefix). */
export function smsCapsFor(pack: Pick<MarketPack, 'messaging'>, phoneE164: string): { scope: string; cap: number }[] {
  const m = pack.messaging;
  const code = Object.keys(m.smsDailyCapByCallingCode).filter((c) => phoneE164.startsWith(c)).sort((a, b) => b.length - a.length)[0];
  return [{ scope: 'all', cap: m.smsDailyCap }, ...(code ? [{ scope: code, cap: m.smsDailyCapByCallingCode[code]! }] : [])];
}

/** The calendar day a cap counts against, in the market's time zone (YYYY-MM-DD). */
export const smsDay = (now: Date, timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** Whether this send crosses the warning threshold (exactly once per scope and day). */
export const crossesWarning = (sentAfter: number, cap: number, pct: number) => cap > 0 && sentAfter === Math.ceil((cap * pct) / 100);

const past = (at: unknown, now: Date) => at != null && new Date(String(at)).getTime() <= now.getTime();

/** A live listing past its end date reads as expired, whether or not the scheduler has run. */
export const listingStatusAt = (status: string, expiresAt: unknown, now = new Date()) => (status === 'live' && past(expiresAt, now) ? 'expired' : status);

/** A published RFQ past its deadline reads as closed (a tender stays published until its bids are opened). */
export const rfqStateAt = (r: { state: string; kind?: string; deadline: unknown } | Record<string, any>, now = new Date()): RfqState =>
  (r.state === 'published' && (r.kind ?? 'rfq') === 'rfq' && past(r.deadline, now) ? 'closed' : r.state) as RfqState;

/** A live quote version past its validity date (the end of that day) reads as expired. */
export const quoteStateAt = (state: string, validUntil: string | null | undefined, now = new Date()) =>
  (validUntil && (LIVE_QUOTE_STATES as readonly string[]).includes(state) && validUntil < now.toISOString().slice(0, 10) ? 'expired' : state) as QuoteState;
