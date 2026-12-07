import { defineMachine } from './core';
import { divRound, formatDec, parseDec, mulDec, pctOf, max0, minBig, sumMinor, taxedTotals } from './decimal';
import { DAY_MS, failing, unique } from './num';
import type { OrderCommand, OrderState } from './procurement';

/**
 * Fulfilment, R3 slice 2 (spec §9.4, §10.4 steps 7–9, §14.1, §22.6): deliveries, discrepancies, returns, supplier
 * invoices and the three-way match. Receipt is never acceptance: only an inspection moves quantities to accepted.
 */

// ---- configuration (market pack, [Proposed])
export interface DeliverySlot { code: string; label: string; start: string; end: string }
export interface FulfilmentConfig {
  /** Local time. */
  deliverySlots: DeliverySlot[];
  maxScheduleAheadDays: number;
  /** After this long a received delivery shows as "inspection overdue". */
  inspectionWindowHours: number;
  /** Days after receipt. */
  returnWindowDays: number;
  /** A delivery may book or load this much more than is outstanding (per cent). */
  overDeliveryTolerancePct: number;
  /** Beyond these a variance goes to approval (§10.4 step 9). */
  match: { priceTolerancePct: number; quantityTolerancePct: number; totalToleranceMinor: number };
}

export const DEFAULT_FULFILMENT_CONFIG: FulfilmentConfig = {
  deliverySlots: [
    { code: 'morning', label: 'Morning, 8:00 to 12:00', start: '08:00', end: '12:00' },
    { code: 'afternoon', label: 'Afternoon, 12:00 to 16:00', start: '12:00', end: '16:00' },
    { code: 'evening', label: 'Late afternoon, 16:00 to 18:00', start: '16:00', end: '18:00' },
  ],
  maxScheduleAheadDays: 120,
  inspectionWindowHours: 48,
  returnWindowDays: 30,
  overDeliveryTolerancePct: 0,
  match: { priceTolerancePct: 0, quantityTolerancePct: 0, totalToleranceMinor: 100 },
};

// ---- state machines (§9.4)
export const DELIVERY_STATES = ['scheduled', 'dispatched', 'arrived', 'received', 'inspected_ok', 'discrepancy_raised', 'resolved', 'cancelled'] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];
export type DeliveryCommand = 'reschedule' | 'dispatch' | 'arrive' | 'receive' | 'accept' | 'raise_discrepancy' | 'resolve' | 'cancel';

export const deliveryMachine = defineMachine<DeliveryState, DeliveryCommand>('Delivery', DELIVERY_STATES, [
  ['reschedule', 'scheduled', 'scheduled'],
  ['dispatch', 'scheduled', 'dispatched'],
  ['arrive', 'dispatched', 'arrived'],
  // Proof of delivery is a receipt, not an acceptance (§22.6).
  ['receive', 'arrived', 'received'],
  ['accept', 'received', 'inspected_ok'],
  ['raise_discrepancy', 'received', 'discrepancy_raised'],
  ['resolve', 'discrepancy_raised', 'resolved'],
  ['cancel', ['scheduled', 'dispatched'], 'cancelled'],
]);
export type FulfilmentActor = 'client' | 'provider' | 'either' | 'system';
export const DELIVERY_ACTOR: Record<DeliveryCommand, FulfilmentActor> = {
  reschedule: 'either', dispatch: 'provider', arrive: 'either', receive: 'client', accept: 'client', raise_discrepancy: 'client', resolve: 'system', cancel: 'either',
};
/** Goods received; the proof of delivery is fixed. */
export const RECEIVED_STATES: readonly DeliveryState[] = ['received', 'inspected_ok', 'discrepancy_raised', 'resolved'];
export const INSPECTED_STATES: readonly DeliveryState[] = ['inspected_ok', 'discrepancy_raised', 'resolved'];
const IN_TRANSIT: readonly DeliveryState[] = ['scheduled', 'dispatched', 'arrived'];

export const DISCREPANCY_KINDS = ['shortage', 'damaged', 'wrong_item', 'wrong_spec', 'quality', 'excess'] as const;
export type DiscrepancyKind = (typeof DISCREPANCY_KINDS)[number];
export const DISCREPANCY_LABEL: Record<DiscrepancyKind, string> = {
  shortage: 'Short delivered', damaged: 'Damaged', wrong_item: 'Wrong item', wrong_spec: 'Wrong specification', quality: 'Quality not acceptable', excess: 'More than ordered',
};
/** Goods that arrived and were rejected at inspection (a shortage never arrived). */
const REJECT_KINDS: readonly DiscrepancyKind[] = ['damaged', 'wrong_item', 'wrong_spec', 'quality', 'excess'];

export const DISCREPANCY_STATES = ['open', 'acknowledged', 'contested', 'resolved'] as const;
export type DiscrepancyState = (typeof DISCREPANCY_STATES)[number];
export type DiscrepancyCommand = 'acknowledge' | 'contest' | 'resolve';
export const discrepancyMachine = defineMachine<DiscrepancyState, DiscrepancyCommand>('Discrepancy', DISCREPANCY_STATES, [
  ['acknowledge', 'open', 'acknowledged'],
  ['contest', ['open', 'acknowledged'], 'contested'],
  ['resolve', ['open', 'acknowledged', 'contested'], 'resolved'],
]);
export const DISCREPANCY_ACTOR: Record<DiscrepancyCommand, FulfilmentActor> = { acknowledge: 'provider', contest: 'provider', resolve: 'client' };

/**
 * `replace`: sent again (stays outstanding). `credit`: not resupplied or invoiced (no longer outstanding). `accept_as_is`:
 * the client keeps rejected goods (accepted) or accepts a shortfall (no longer outstanding).
 */
export const RESOLUTIONS = ['replace', 'credit', 'accept_as_is'] as const;
export type Resolution = (typeof RESOLUTIONS)[number];
export const RESOLUTION_LABEL: Record<Resolution, string> = { replace: 'Supplier replaces it', credit: 'Supplier credits it (not resupplied)', accept_as_is: 'Accept as is' };

export const RETURN_STATES = ['requested', 'approved', 'collected', 'rejected', 'cancelled'] as const;
export type ReturnState = (typeof RETURN_STATES)[number];
export type ReturnCommand = 'approve' | 'reject' | 'collect' | 'cancel';
export const returnMachine = defineMachine<ReturnState, ReturnCommand>('ReturnRequest', RETURN_STATES, [
  ['approve', 'requested', 'approved'],
  ['reject', 'requested', 'rejected'],
  ['collect', 'approved', 'collected'],
  ['cancel', ['requested', 'approved'], 'cancelled'],
]);
export const RETURN_ACTOR: Record<ReturnCommand, FulfilmentActor> = { approve: 'provider', reject: 'provider', collect: 'either', cancel: 'client' };
const OPEN_RETURNS: readonly ReturnState[] = ['requested', 'approved'];

/** Matched on submission; a variance waits for an authorised client decision (§10.4 step 9). */
export const INVOICE_STATES = ['submitted', 'matched', 'awaiting_approval', 'approved', 'rejected', 'withdrawn'] as const;
export type InvoiceState = (typeof INVOICE_STATES)[number];
export type InvoiceCommand = 'match' | 'flag' | 'approve' | 'reject' | 'withdraw';
export const invoiceMachine = defineMachine<InvoiceState, InvoiceCommand>('SupplierInvoice', INVOICE_STATES, [
  ['match', ['submitted', 'awaiting_approval'], 'matched'],
  ['flag', ['submitted', 'matched'], 'awaiting_approval'],
  ['approve', 'awaiting_approval', 'approved'],
  ['reject', ['matched', 'awaiting_approval'], 'rejected'],
  ['withdraw', ['submitted', 'matched', 'awaiting_approval'], 'withdrawn'],
]);
export const INVOICE_ACTOR: Record<InvoiceCommand, FulfilmentActor> = { match: 'system', flag: 'system', approve: 'client', reject: 'client', withdraw: 'provider' };
/** Count towards what has been billed. */
export const BILLED_INVOICE_STATES: readonly InvoiceState[] = ['submitted', 'matched', 'awaiting_approval', 'approved'];
/** Matched, or a variance an authorised person approved. */
export const PAYABLE_INVOICE_STATES: readonly InvoiceState[] = ['matched', 'approved'];

// ---- order lines (from the awarded QuoteVersion snapshot)
export interface OrderLine {
  lineKey: string;
  description: string;
  unit: string;
  /** Scaled decimal (×10^6). */
  quantity: bigint;
  unitPriceMinor: bigint;
  taxRatePct: number;
  /** Excluded lines are in the snapshot but not supplied. */
  priced: boolean;
}

interface SnapshotLine { rfqLineKey: string; description?: string; status: string; unit: string; quantity: string; unitPriceMinor: string; taxRatePct: number }
export function orderLinesFromTerms(terms: { lines?: SnapshotLine[] }): OrderLine[] {
  return (terms.lines ?? []).map((l) => ({
    lineKey: l.rfqLineKey, description: l.description ?? '', unit: l.unit, quantity: parseDec(l.quantity) ?? 0n,
    unitPriceMinor: BigInt(l.unitPriceMinor ?? '0'), taxRatePct: Number(l.taxRatePct ?? 0), priced: l.status === 'priced',
  }));
}
export function orderDeliveryTerms(terms: { terms?: { deliveryMinor?: string | number; deliveryTaxRatePct?: number } }) {
  return { deliveryMinor: BigInt(terms.terms?.deliveryMinor ?? 0), deliveryTaxRatePct: Number(terms.terms?.deliveryTaxRatePct ?? 0) };
}

// ---- fulfilment progress
export interface DeliveryLineRecord { lineKey: string; scheduled: bigint; dispatched: bigint | null; received: bigint | null; accepted: bigint | null; rejected: bigint | null }
export interface DiscrepancyRecord { id: string; deliveryId: string; lineKey: string; kind: DiscrepancyKind; quantity: bigint; state: DiscrepancyState; resolution: Resolution | null }
export interface DeliveryRecord { id: string; state: DeliveryState; receivedAt?: string | null; lines: DeliveryLineRecord[]; discrepancies: DiscrepancyRecord[] }
export interface ReturnRecord { id: string; state: ReturnState; discrepancyId: string | null; lines: { lineKey: string; quantity: bigint }[] }

export interface LineProgress {
  lineKey: string; description: string; unit: string; priced: boolean;
  ordered: bigint;
  /** Scheduled, dispatched or arrived. */
  inTransit: bigint;
  /** On a proof of delivery. */
  received: bigint;
  /** Received, not inspected: not accepted. */
  awaitingInspection: bigint;
  accepted: bigint;
  rejected: bigint;
  /** Accepted goods collected back. */
  returned: bigint;
  returnPending: bigint;
  /** No longer to be supplied: credited or accepted shortfalls, returned surplus. */
  waived: bigint;
  /** Accepted minus returned: what an invoice may bill. */
  netAccepted: bigint;
  /** Ordered − waived − kept − awaiting inspection − in transit. */
  outstanding: bigint;
  complete: boolean;
}
export interface FulfilmentProgress {
  lines: LineProgress[];
  anyReceived: boolean;
  /** Every supplied line kept in full or settled, nothing in transit or awaiting inspection. */
  complete: boolean;
  openDeliveries: number;
  awaitingInspection: number;
  openDiscrepancies: number;
  openReturns: number;
}

export function fulfilmentProgress(lines: OrderLine[], deliveries: DeliveryRecord[], returns: ReturnRecord[]): FulfilmentProgress {
  const by = new Map(lines.map((l): [string, LineProgress] => [l.lineKey, {
    lineKey: l.lineKey, description: l.description, unit: l.unit, priced: l.priced, ordered: l.priced ? l.quantity : 0n,
    inTransit: 0n, received: 0n, awaitingInspection: 0n, accepted: 0n, rejected: 0n, returned: 0n, returnPending: 0n, waived: 0n, netAccepted: 0n, outstanding: 0n, complete: false,
  }]));
  const discrepancies = deliveries.flatMap((d) => d.discrepancies);
  for (const d of deliveries) for (const dl of d.lines) {
    const p = by.get(dl.lineKey), got = dl.received ?? 0n;
    if (!p) continue;
    if (IN_TRANSIT.includes(d.state)) p.inTransit += d.state === 'scheduled' ? dl.scheduled : dl.dispatched ?? dl.scheduled;
    else if (d.state === 'received') { p.received += got; p.awaitingInspection += got; }
    else if (INSPECTED_STATES.includes(d.state)) { p.received += got; p.accepted += dl.accepted ?? 0n; p.rejected += dl.rejected ?? 0n; }
  }
  for (const x of discrepancies) {
    const p = by.get(x.lineKey);
    if (!p || x.state !== 'resolved') continue;
    if (x.resolution === 'accept_as_is' && REJECT_KINDS.includes(x.kind)) { p.accepted += x.quantity; p.rejected = max0(p.rejected - x.quantity); }
    else if (x.resolution === 'credit' || (x.resolution === 'accept_as_is' && x.kind === 'shortage')) { if (x.kind !== 'excess') p.waived += x.quantity; }
  }
  // Returning goods rejected at inspection (linked to a discrepancy) does not change what was kept.
  for (const r of returns) for (const rl of r.lines) {
    const p = by.get(rl.lineKey);
    if (!p) continue;
    if (OPEN_RETURNS.includes(r.state)) p.returnPending += rl.quantity;
    else if (r.state === 'collected' && !r.discrepancyId) { p.returned += rl.quantity; p.waived += rl.quantity; }
  }
  for (const p of by.values()) {
    p.netAccepted = max0(p.accepted - p.returned);
    const required = max0(p.ordered - p.waived);
    p.outstanding = max0(required - p.netAccepted - p.awaitingInspection - p.inTransit);
    p.complete = !p.priced || (p.netAccepted >= required && p.awaitingInspection === 0n && p.inTransit === 0n);
  }
  const out = [...by.values()];
  return {
    lines: out,
    anyReceived: deliveries.some((d) => RECEIVED_STATES.includes(d.state)),
    complete: out.some((l) => l.priced) && out.every((l) => l.complete),
    openDeliveries: deliveries.filter((d) => IN_TRANSIT.includes(d.state)).length,
    awaitingInspection: deliveries.filter((d) => d.state === 'received').length,
    openDiscrepancies: discrepancies.filter((x) => x.state !== 'resolved').length,
    openReturns: returns.filter((r) => OPEN_RETURNS.includes(r.state)).length,
  };
}

export const canScheduleDelivery = (state: OrderState) => state === 'confirmed' || state === 'partially_fulfilled';

export function fulfilmentCommand(state: OrderState, p: FulfilmentProgress): Extract<OrderCommand, 'fulfil' | 'fulfil_part'> | null {
  return !canScheduleDelivery(state) ? null : p.complete ? 'fulfil' : p.anyReceived && state === 'confirmed' ? 'fulfil_part' : null;
}

const withTolerance = (q: bigint, pct: number) => q + divRound(q * BigInt(Math.round(pct * 1000)), 100_000n);
const qty = (q: bigint, unit: string) => `${formatDec(q, 3)} ${unit}`;

export interface QuantityInput { lineKey: string; quantity: bigint }

export function slotProblems(date: string, slot: string, today: string, cfg: FulfilmentConfig): string[] {
  const badDate = !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today;
  return failing([
    [!cfg.deliverySlots.some((s) => s.code === slot), 'Choose a delivery slot.'],
    [badDate, 'Choose a delivery date from today onwards.'],
    [!badDate && new Date(date).getTime() - new Date(today).getTime() > cfg.maxScheduleAheadDays * DAY_MS, `Book no more than ${cfg.maxScheduleAheadDays} days ahead.`],
  ]);
}

export function scheduleProblems(p: FulfilmentProgress, input: { date: string; slot: string; lines: QuantityInput[] }, today: string, cfg: FulfilmentConfig): string[] {
  const lines = input.lines.filter((l) => l.quantity > 0n);
  return unique([
    ...slotProblems(input.date, input.slot, today, cfg),
    ...failing([[!lines.length, 'Book at least one line.'], [new Set(input.lines.map((l) => l.lineKey)).size !== input.lines.length, 'Each order line can appear once.']]),
    ...lines.flatMap((l) => {
      const lp = p.lines.find((x) => x.lineKey === l.lineKey);
      return !lp?.priced ? ['A line is not on this order.']
        : failing([[l.quantity > withTolerance(lp.outstanding, cfg.overDeliveryTolerancePct), `${lp.description}: only ${qty(lp.outstanding, lp.unit)} left to book.`]]);
    }),
  ]);
}

/** Less than booked may be loaded; more needs a new booking. */
export function dispatchProblems(lines: DeliveryLineRecord[], loaded: QuantityInput[], cfg: FulfilmentConfig, descriptions: Record<string, string> = {}): string[] {
  return unique([
    ...loaded.flatMap((l) => {
      const dl = lines.find((x) => x.lineKey === l.lineKey);
      return !dl ? ['A line is not on this delivery.'] : failing([
        [l.quantity < 0n, 'Quantities cannot be negative.'],
        [l.quantity > withTolerance(dl.scheduled, cfg.overDeliveryTolerancePct), `${descriptions[l.lineKey] ?? 'A line'}: more than was booked. Book another delivery for the rest.`],
      ]);
    }),
    ...failing([[!loaded.some((l) => l.quantity > 0n), 'Load at least one line, or cancel the delivery.']]),
  ]);
}

export interface PodInput { receivedBy: string; receivedAt: string; lines: QuantityInput[] }
/** Proof of delivery: who received it, when, and how much of each line. */
export function podProblems(lines: DeliveryLineRecord[], pod: PodInput, now: Date): string[] {
  const at = new Date(pod.receivedAt).getTime();
  return unique(failing([
    [pod.receivedBy.trim().length < 2, 'Enter the name of the person who received the goods.'],
    [Number.isNaN(at), 'Enter when the goods were received.'],
    // NaN compares false, so an unreadable time gets only the message above.
    [at > now.getTime() + 5 * 60_000, 'The receipt time cannot be in the future.'],
    [pod.lines.length !== lines.length || !lines.every((l) => pod.lines.some((x) => x.lineKey === l.lineKey)), 'Record a received quantity for every line on the delivery (0 if none arrived).'],
    [pod.lines.some((l) => l.quantity < 0n), 'Quantities cannot be negative.'],
  ]));
}

export interface InspectionLineInput { lineKey: string; accepted: bigint; rejected: bigint; kind?: DiscrepancyKind | null; note?: string | null }
export interface InspectionOutcome {
  problems: string[];
  command: 'accept' | 'raise_discrepancy';
  lines: { lineKey: string; accepted: bigint; rejected: bigint }[];
  discrepancies: { lineKey: string; kind: DiscrepancyKind; quantity: bigint; note: string | null }[];
}

/** Splits each received quantity into accepted and rejected; arriving short of what was loaded raises a shortage by itself. */
export function inspectionOutcome(lines: DeliveryLineRecord[], input: InspectionLineInput[], descriptions: Record<string, string> = {}): InspectionOutcome {
  const problems: string[] = [];
  const outLines: InspectionOutcome['lines'] = [];
  const discrepancies: InspectionOutcome['discrepancies'] = [];
  for (const dl of lines) {
    const name = descriptions[dl.lineKey] ?? 'A line';
    const received = dl.received ?? 0n;
    const i = input.find((x) => x.lineKey === dl.lineKey) ?? { lineKey: dl.lineKey, accepted: received, rejected: 0n };
    if (i.accepted < 0n || i.rejected < 0n) problems.push(`${name}: quantities cannot be negative.`);
    if (i.accepted + i.rejected !== received) problems.push(`${name}: accepted and rejected must add up to the ${formatDec(received, 3)} received.`);
    if (i.rejected > 0n) {
      if (!i.kind || i.kind === 'shortage') problems.push(`${name}: say why the rejected quantity was rejected.`);
      else discrepancies.push({ lineKey: dl.lineKey, kind: i.kind, quantity: i.rejected, note: i.note?.trim() || null });
    }
    const loaded = dl.dispatched ?? dl.scheduled;
    if (received < loaded) discrepancies.push({ lineKey: dl.lineKey, kind: 'shortage', quantity: loaded - received, note: `Loaded ${formatDec(loaded, 3)}, received ${formatDec(received, 3)}.` });
    outLines.push({ lineKey: dl.lineKey, accepted: i.accepted, rejected: i.rejected });
  }
  if (input.some((i) => !lines.some((l) => l.lineKey === i.lineKey))) problems.push('A line is not on this delivery.');
  return { problems: unique(problems), command: discrepancies.length ? 'raise_discrepancy' : 'accept', lines: outLines, discrepancies };
}

/** Rejected goods up to the discrepancy's quantity; kept goods up to what is kept and not already on a return. */
export function returnProblems(p: FulfilmentProgress, input: { lines: QuantityInput[]; discrepancy: DiscrepancyRecord | null; receivedAt: string | null }, now: Date, cfg: FulfilmentConfig): string[] {
  const lines = input.lines.filter((l) => l.quantity > 0n), x = input.discrepancy;
  return unique([
    ...failing([
      [!lines.length, 'Return at least one line.'],
      [!!input.receivedAt && now.getTime() - new Date(input.receivedAt).getTime() > cfg.returnWindowDays * DAY_MS, `Returns can be requested up to ${cfg.returnWindowDays} days after receipt.`],
    ]),
    ...lines.flatMap((l) => {
      const lp = p.lines.find((y) => y.lineKey === l.lineKey);
      if (!lp) return ['A line is not on this order.'];
      const free = max0(lp.netAccepted - lp.returnPending);
      const why = x
        ? x.lineKey !== l.lineKey ? 'A return for a discrepancy can only include that line.'
          : !REJECT_KINDS.includes(x.kind) ? 'A shortage has nothing to send back.'
          : l.quantity > x.quantity ? `${lp.description}: only ${qty(x.quantity, lp.unit)} was rejected.` : null
        : l.quantity > free ? `${lp.description}: only ${qty(free, lp.unit)} kept and not already being returned.` : null;
      return why ? [why] : [];
    }),
  ]);
}

// ---- three-way match (§10.4 step 9)
export interface InvoiceLineInput {
  /** null for a charge not on the order. */
  lineKey: string | null;
  description: string;
  unit: string;
  /** Scaled decimal. */
  quantity: bigint;
  unitPriceMinor: bigint;
  taxRatePct: number;
}
export interface InvoiceInput { lines: InvoiceLineInput[]; deliveryMinor: bigint; deliveryTaxRatePct: number; statedTotalMinor: bigint }
export interface InvoiceTotals { linesMinor: bigint; deliveryMinor: bigint; taxMinor: bigint; grossMinor: bigint }

export function invoiceTotals(inv: Pick<InvoiceInput, 'lines' | 'deliveryMinor' | 'deliveryTaxRatePct'>): InvoiceTotals {
  return taxedTotals(inv.lines.map((l) => ({ amount: mulDec(l.quantity, l.unitPriceMinor), taxRatePct: l.taxRatePct })), inv.deliveryMinor, inv.deliveryTaxRatePct);
}

export type VarianceKind = 'price' | 'quantity' | 'unit' | 'tax' | 'not_on_order' | 'delivery' | 'total';
export const VARIANCE_LABEL: Record<VarianceKind, string> = {
  price: 'Price differs from the order', quantity: 'Billed more than received and accepted', unit: 'Unit differs from the order', tax: 'Tax rate differs from the order',
  not_on_order: 'Not on the order', delivery: 'Delivery charge above the order', total: 'Stated total does not add up',
};
export interface Variance { kind: VarianceKind; lineKey: string | null; description: string; expected: string; invoiced: string; impactMinor: bigint; message: string }
export interface MatchLine {
  lineKey: string | null; description: string; unit: string;
  ordered: bigint;
  received: bigint;
  /** Inspected, accepted and kept: the most that may be billed in total. */
  accepted: bigint;
  awaitingInspection: bigint;
  previouslyInvoiced: bigint;
  invoiced: bigint;
  orderUnitPriceMinor: bigint | null;
  invoiceUnitPriceMinor: bigint;
  amountMinor: bigint;
  variances: VarianceKind[];
}
export interface ThreeWayMatch {
  status: 'matched' | 'variance';
  lines: MatchLine[];
  variances: Variance[];
  totals: InvoiceTotals;
  statedTotalMinor: bigint;
  /** The billed quantities at the order's prices and tax, plus the delivery billed (capped at the order's). */
  expectedMinor: bigint;
  notes: string[];
}

export interface PriorInvoice { lines: { lineKey: string | null; quantity: bigint }[]; deliveryMinor: bigint }

/**
 * Invoice ↔ order ↔ proof of delivery: quantities cumulatively against what was kept (net of returns); prices, units and
 * tax against the award; delivery against the order's; the stated total against the lines. Anything outside tolerance
 * needs an authorised client approval. Billing less than received is a part invoice.
 */
export function threeWayMatch(
  order: { lines: OrderLine[]; deliveryMinor: bigint; deliveryTaxRatePct: number },
  progress: FulfilmentProgress,
  invoice: InvoiceInput,
  prior: PriorInvoice[],
  cfg: FulfilmentConfig,
): ThreeWayMatch {
  const tol = cfg.match;
  const variances: Variance[] = [];
  const vary = (kind: VarianceKind, lineKey: string | null, description: string, expected: string, invoiced: string, impactMinor: bigint, message: string) =>
    variances.push({ kind, lineKey, description, expected, invoiced, impactMinor, message });
  const notes: string[] = [];
  const lines: MatchLine[] = [];
  let expected = 0n;
  const previously = (key: string) => sumMinor(prior.flatMap((p) => p.lines).filter((l) => l.lineKey === key), (l) => l.quantity);
  const seen = new Map<string, bigint>();
  for (const il of invoice.lines) {
    const ol = il.lineKey ? order.lines.find((x) => x.lineKey === il.lineKey && x.priced) : undefined;
    const amount = mulDec(il.quantity, il.unitPriceMinor);
    if (!ol) {
      vary('not_on_order', il.lineKey, il.description, '—', qty(il.quantity, il.unit), amount + pctOf(amount, il.taxRatePct), `${il.description}: not on the order.`);
      lines.push({ lineKey: il.lineKey, description: il.description, unit: il.unit, ordered: 0n, received: 0n, accepted: 0n, awaitingInspection: 0n, previouslyInvoiced: 0n, invoiced: il.quantity, orderUnitPriceMinor: null, invoiceUnitPriceMinor: il.unitPriceMinor, amountMinor: amount, variances: ['not_on_order'] });
      continue;
    }
    const name = ol.description;
    const lp = progress.lines.find((x) => x.lineKey === ol.lineKey)!;
    const kinds: VarianceKind[] = [];
    const flag = (kind: VarianceKind, exp: string, inv: string, impact: bigint, message: string) => { kinds.push(kind); vary(kind, ol.lineKey, name, exp, inv, impact, message); };
    const earlier = seen.get(ol.lineKey) ?? 0n;
    const before = previously(ol.lineKey) + earlier;
    seen.set(ol.lineKey, earlier + il.quantity);
    if (il.unit !== ol.unit) flag('unit', ol.unit, il.unit, 0n, `${name}: billed per ${il.unit}, ordered per ${ol.unit}.`);
    else {
      const total = before + il.quantity;
      if (total > withTolerance(lp.netAccepted, tol.quantityTolerancePct)) {
        flag('quantity', qty(max0(lp.netAccepted - before), ol.unit), qty(il.quantity, il.unit), mulDec(minBig(total - lp.netAccepted, il.quantity), il.unitPriceMinor),
          `${name}: billed ${qty(total, ol.unit)} in total; ${qty(lp.netAccepted, ol.unit)} received, inspected and kept.`);
      }
      const priceAllowed = withTolerance(ol.unitPriceMinor, tol.priceTolerancePct);
      if (il.unitPriceMinor > priceAllowed || il.unitPriceMinor < ol.unitPriceMinor - (priceAllowed - ol.unitPriceMinor)) {
        flag('price', String(ol.unitPriceMinor), String(il.unitPriceMinor), mulDec(il.quantity, il.unitPriceMinor - ol.unitPriceMinor), `${name}: unit price differs from the awarded quote.`);
      }
    }
    if (Math.abs(il.taxRatePct - ol.taxRatePct) > 1e-9) {
      flag('tax', `${ol.taxRatePct}%`, `${il.taxRatePct}%`, pctOf(amount, il.taxRatePct) - pctOf(amount, ol.taxRatePct), `${name}: tax rate ${il.taxRatePct}% on the invoice, ${ol.taxRatePct}% on the order.`);
    }
    const atOrder = mulDec(il.quantity, ol.unitPriceMinor);
    expected += atOrder + pctOf(atOrder, ol.taxRatePct);
    if (lp.awaitingInspection > 0n) notes.push(`${name}: ${qty(lp.awaitingInspection, ol.unit)} received but not inspected yet, so not billable yet.`);
    lines.push({
      lineKey: ol.lineKey, description: name, unit: ol.unit, ordered: ol.quantity, received: lp.received, accepted: lp.netAccepted, awaitingInspection: lp.awaitingInspection,
      previouslyInvoiced: before, invoiced: il.quantity, orderUnitPriceMinor: ol.unitPriceMinor, invoiceUnitPriceMinor: il.unitPriceMinor, amountMinor: amount, variances: kinds,
    });
  }
  const deliveryAllowed = max0(order.deliveryMinor - sumMinor(prior, (p) => p.deliveryMinor));
  if (invoice.deliveryMinor > deliveryAllowed) {
    vary('delivery', null, 'Delivery', String(deliveryAllowed), String(invoice.deliveryMinor), invoice.deliveryMinor - deliveryAllowed, 'The delivery charge is more than the order allows.');
  }
  const billedDelivery = minBig(invoice.deliveryMinor, deliveryAllowed);
  expected += billedDelivery + pctOf(billedDelivery, order.deliveryTaxRatePct);
  const totals = invoiceTotals(invoice);
  const diff = invoice.statedTotalMinor - totals.grossMinor;
  if ((diff < 0n ? -diff : diff) > BigInt(tol.totalToleranceMinor)) {
    vary('total', null, 'Invoice total', String(totals.grossMinor), String(invoice.statedTotalMinor), diff, 'The total on the invoice does not equal its lines, delivery and tax.');
  }
  return { status: variances.length ? 'variance' : 'matched', lines, variances, totals, statedTotalMinor: invoice.statedTotalMinor, expectedMinor: expected, notes: unique(notes) };
}

export function matchCommand(state: InvoiceState, m: Pick<ThreeWayMatch, 'status'>): Extract<InvoiceCommand, 'match' | 'flag'> | null {
  if (m.status === 'matched' && invoiceMachine.can(state, 'match')) return 'match';
  if (m.status === 'variance' && invoiceMachine.can(state, 'flag')) return 'flag';
  return null;
}

export function invoiceProblems(inv: InvoiceInput & { number: string; issuedOn: string }, today: string): string[] {
  return unique([
    ...failing([
      [inv.number.trim().length < 1, 'Enter the invoice number.'],
      [!/^\d{4}-\d{2}-\d{2}$/.test(inv.issuedOn) || inv.issuedOn > today, 'The invoice date cannot be in the future.'],
      [!inv.lines.length, 'Bill at least one line.'],
    ]),
    ...inv.lines.flatMap((l) => failing([
      [l.quantity <= 0n, `${l.description || 'A line'}: enter a quantity.`],
      [l.unitPriceMinor < 0n, `${l.description || 'A line'}: the unit price cannot be negative.`],
    ])),
    ...failing([[inv.statedTotalMinor <= 0n, 'Enter the invoice total.']]),
  ]);
}

// ---- record-only payment and closing (§14.1)
const awaitingApproval = (i: { state: InvoiceState }) => i.state === 'awaiting_approval' || i.state === 'submitted';

export function paymentPosition(invoices: { state: InvoiceState; grossMinor: bigint }[], paidMinor: bigint) {
  const payable = sumMinor(invoices.filter((i) => PAYABLE_INVOICE_STATES.includes(i.state)), (i) => i.grossMinor);
  return { payableMinor: payable, pendingApprovalMinor: sumMinor(invoices.filter(awaitingApproval), (i) => i.grossMinor), recordedPaidMinor: paidMinor, balanceMinor: payable - paidMinor };
}

/** What stops the client closing a fulfilled order, and what they should know first. */
export function closeBlockers(state: OrderState, p: FulfilmentProgress, invoices: { state: InvoiceState }[]): { blockers: string[]; warnings: string[] } {
  const blockers = state === 'fulfilled' ? [] : [state === 'disputed' ? 'Resume the order before closing it.' : 'Close the order once everything is delivered, inspected and settled.'];
  const count = (n: number, one: string, many: string, rest: string) => n && blockers.push(`${n} ${n === 1 ? one : many} ${rest}`);
  count(p.openDeliveries, 'delivery is', 'deliveries are', 'still booked or on the way.');
  count(p.awaitingInspection, 'delivery is', 'deliveries are', 'received but not inspected.');
  count(p.openDiscrepancies, 'discrepancy is', 'discrepancies are', 'not resolved.');
  count(p.openReturns, 'return is', 'returns are', 'still open.');
  count(invoices.filter(awaitingApproval).length, 'invoice has', 'invoices have', 'a variance waiting for approval.');
  return { blockers, warnings: failing([[!invoices.some((i) => PAYABLE_INVOICE_STATES.includes(i.state)), 'The supplier has not sent a matched invoice yet.']]) };
}

export const RECEIPT_NOTICE = 'Recording a delivery confirms what arrived, not that it is acceptable. Inspect the goods to accept them or raise a discrepancy.';
