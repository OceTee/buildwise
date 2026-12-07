import { formatDec, parseDec } from '@bw/domain';
import { iso } from '../db/database.js';

/** Reading database rows. */
export type Row = Record<string, any>;
export const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;
export const dec = (v: unknown) => parseDec(String(v ?? '0')) ?? 0n;
export const q3 = (v: bigint | null | undefined) => (v == null ? null : formatDec(v, 3));
export const day = (v: unknown) => (v ? String(iso(v)).slice(0, 10) : null);
export const today = () => new Date().toISOString().slice(0, 10);
export const date = (v: unknown) => new Date(String(v));
