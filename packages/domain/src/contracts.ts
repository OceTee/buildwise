import { defineMachine } from './core';
import { max0, sumMinor } from './decimal';
import { DAY_MS, failing } from './num';
import type { OrderCommand, OrderState } from './procurement';

/**
 * Milestones and variations against an award, last slice of Release 3 (spec §9.5 milestone, §9.6 variation, §10.5
 * step 6–7, §14.1). Every award (a supply order or a tender contract) can carry payment milestones; a priced
 * variation changes scope, cost and time, is proposed by either side and decided by the client, and an approved one
 * creates a new award revision. Payments stay record-only. Values come from `ContractsConfig`.
 */

export interface ContractsConfig {
  maxMilestones: number;
  /** Most days a single variation may add to (or take off) the programme. */
  maxTimeImpactDays: number;
  /** An omission may not take the contract value below this share of the original (guards against typos). */
  minValueSharePct: number;
}
export const DEFAULT_CONTRACTS_CONFIG: ContractsConfig = { maxMilestones: 20, maxTimeImpactDays: 365, minValueSharePct: 10 };

// ---------------------------------------------------------------- milestones (§9.5)
export const MILESTONE_STATES = ['not_started', 'ready', 'in_progress', 'awaiting_client', 'complete', 'blocked', 'disputed', 'cancelled'] as const;
export type MilestoneState = (typeof MILESTONE_STATES)[number];
export type MilestoneCommand = 'ready' | 'start' | 'claim' | 'accept' | 'reject' | 'block' | 'unblock' | 'dispute' | 'resolve' | 'cancel';
const ACTIVE: MilestoneState[] = ['not_started', 'ready', 'in_progress', 'awaiting_client'];

export const milestoneMachine = defineMachine<MilestoneState, MilestoneCommand>('Milestone', MILESTONE_STATES, [
  ['ready', 'not_started', 'ready'],
  ['start', ['not_started', 'ready'], 'in_progress'],
  // The provider says the milestone is done; only the client confirms it complete.
  ['claim', 'in_progress', 'awaiting_client'],
  ['accept', 'awaiting_client', 'complete'],
  ['reject', 'awaiting_client', 'in_progress'],
  ['block', ACTIVE, 'blocked'],
  ['unblock', 'blocked', 'ready'],
  ['dispute', [...ACTIVE, 'blocked'], 'disputed'],
  ['resolve', 'disputed', 'in_progress'],
  ['cancel', [...ACTIVE, 'blocked', 'disputed'], 'cancelled'],
]);
export const MILESTONE_ACTOR: Record<MilestoneCommand, 'client' | 'provider' | 'either'> = {
  ready: 'client', start: 'provider', claim: 'provider', accept: 'client', reject: 'client', block: 'either', unblock: 'either', dispute: 'either', resolve: 'client', cancel: 'client',
};
/** Commands that need a reason (kept in the milestone's history). */
export const MILESTONE_NEEDS_REASON: MilestoneCommand[] = ['reject', 'block', 'dispute', 'cancel', 'resolve'];

export interface MilestoneInput { title: string; amountMinor: bigint; dueDate: string | null }
export interface MilestoneRow extends MilestoneInput { id: string; state: MilestoneState; paidMinor: bigint }

const liveOnes = <T extends Pick<MilestoneRow, 'state'>>(ms: T[]) => ms.filter((m) => m.state !== 'cancelled');
const amounts = (ms: Pick<MilestoneRow, 'amountMinor'>[]) => sumMinor(ms, (m) => m.amountMinor);

export function milestoneProblems(m: MilestoneInput): string[] {
  return failing([[m.title.trim().length < 3, 'Name the milestone.'], [m.amountMinor <= 0n, 'Give the milestone an amount.']]);
}

/** Milestones never add up to more than the contract value (original award plus approved variations). */
export function milestoneScheduleProblems(milestones: Pick<MilestoneRow, 'amountMinor' | 'state'>[], contractValueMinor: bigint, cfg: ContractsConfig): string[] {
  const live = liveOnes(milestones);
  return failing([
    [live.length > cfg.maxMilestones, `At most ${cfg.maxMilestones} milestones.`],
    [amounts(live) > contractValueMinor, 'The milestones add up to more than the contract value.'],
  ]);
}

/** Retention held on a completed milestone: the award's retention share, rounded down to the minor unit. */
export const retentionOf = (amountMinor: bigint, retentionPct: number) => (amountMinor * BigInt(Math.round(retentionPct * 100))) / 10_000n;

/** What can still be recorded as paid against one milestone: complete milestones only, less retention and payments. */
export function milestonePayable(m: Pick<MilestoneRow, 'amountMinor' | 'state' | 'paidMinor'>, retentionPct: number): bigint {
  return m.state === 'complete' ? max0(m.amountMinor - retentionOf(m.amountMinor, retentionPct) - m.paidMinor) : 0n;
}

export interface ScheduleSummary { contractValueMinor: string; scheduledMinor: string; unscheduledMinor: string; completeMinor: string; retentionHeldMinor: string; paidMinor: string; payableMinor: string; complete: number; total: number }

export function scheduleSummary(milestones: MilestoneRow[], contractValueMinor: bigint, retentionPct: number): ScheduleSummary {
  const live = liveOnes(milestones);
  const done = live.filter((m) => m.state === 'complete');
  const scheduled = amounts(live);
  return {
    contractValueMinor: String(contractValueMinor), scheduledMinor: String(scheduled), unscheduledMinor: String(max0(contractValueMinor - scheduled)),
    completeMinor: String(amounts(done)), retentionHeldMinor: String(sumMinor(done, (m) => retentionOf(m.amountMinor, retentionPct))),
    paidMinor: String(sumMinor(milestones, (m) => m.paidMinor)), payableMinor: String(sumMinor(done, (m) => milestonePayable(m, retentionPct))),
    complete: done.length, total: live.length,
  };
}

/**
 * A tender contract is fulfilled by its milestones, not deliveries: the first completed milestone makes the order
 * partly fulfilled; it is fulfilled when every live milestone is complete and they cover the contract value.
 */
export function contractFulfilmentCommand(order: OrderState, milestones: Pick<MilestoneRow, 'amountMinor' | 'state'>[], contractValueMinor: bigint): OrderCommand | null {
  if (!['confirmed', 'partially_fulfilled'].includes(order)) return null;
  const live = liveOnes(milestones);
  const done = live.filter((m) => m.state === 'complete');
  if (!done.length) return null;
  if (amounts(live) >= contractValueMinor && done.length === live.length) return 'fulfil';
  return order === 'confirmed' ? 'fulfil_part' : null;
}

/** Why a contract cannot be closed yet. */
export function contractCloseBlockers(order: OrderState, milestones: Pick<MilestoneRow, 'state'>[], openVariations: number): string[] {
  return failing([
    [order !== 'fulfilled', 'Every milestone must be complete first.'],
    [milestones.some((m) => ['awaiting_client', 'disputed', 'blocked', 'in_progress'].includes(m.state)), 'A milestone is still open.'],
    [!!openVariations, 'Decide the open variations first.'],
  ]);
}

// ---------------------------------------------------------------- variations (§9.6)
export const VARIATION_STATES = ['proposed', 'impact_assessed', 'under_review', 'approved', 'rejected', 'withdrawn', 'instructed', 'executed', 'valued'] as const;
export type VariationState = (typeof VARIATION_STATES)[number];
export type VariationCommand = 'assess' | 'submit' | 'return' | 'approve' | 'reject' | 'withdraw' | 'instruct' | 'execute' | 'value';

export const variationMachine = defineMachine<VariationState, VariationCommand>('Variation', VARIATION_STATES, [
  // The provider prices the change (cost and time); a priced proposal can be re-priced before review.
  ['assess', ['proposed', 'impact_assessed'], 'impact_assessed'],
  ['submit', 'impact_assessed', 'under_review'],
  // The client sends it back for a new price (negotiation; every round is kept in the history).
  ['return', 'under_review', 'proposed'],
  ['approve', 'under_review', 'approved'],
  ['reject', 'under_review', 'rejected'],
  ['withdraw', ['proposed', 'impact_assessed', 'under_review'], 'withdrawn'],
  ['instruct', 'approved', 'instructed'],
  ['execute', 'instructed', 'executed'],
  ['value', 'executed', 'valued'],
]);
/** `proposer` means the side that proposed the variation. */
export const VARIATION_ACTOR: Record<VariationCommand, 'client' | 'provider' | 'either' | 'proposer'> = {
  assess: 'provider', submit: 'either', return: 'client', approve: 'client', reject: 'client', withdraw: 'proposer', instruct: 'client', execute: 'provider', value: 'client',
};
export const OPEN_VARIATION_STATES: readonly VariationState[] = ['proposed', 'impact_assessed', 'under_review'];

export interface VariationLine { description: string; quantity: string; unit: string; rateMinor: bigint }
export interface VariationInput { title: string; description: string; reason: string; costImpactMinor: bigint | null; timeImpactDays: number | null; lines: VariationLine[] }

/** Lines (when given) price the variation: quantity × rate, summed. Omissions carry a negative quantity. */
export function variationLinesTotal(lines: VariationLine[]): bigint {
  return sumMinor(lines, (l) => {
    const [w, f = ''] = l.quantity.replace(/^-/, '').split('.');
    // Truncated towards zero per line, so an omission and its addition cancel exactly.
    const v = ((BigInt(w || '0') * 1_000_000n + BigInt((f + '000000').slice(0, 6))) * l.rateMinor) / 1_000_000n;
    return l.quantity.startsWith('-') ? -v : v;
  });
}

export function variationProblems(v: VariationInput, priced: boolean, cfg: ContractsConfig): string[] {
  return failing([
    [v.title.trim().length < 3, 'Name the variation.'],
    [v.description.trim().length < 10, 'Describe the change in scope.'],
    [v.reason.trim().length < 5, 'Say why the change is needed.'],
    [priced && v.costImpactMinor == null, 'Give the cost impact (use 0 when there is none).'],
    [priced && v.timeImpactDays == null, 'Give the time impact in days (use 0 when there is none).'],
    [v.timeImpactDays != null && Math.abs(v.timeImpactDays) > cfg.maxTimeImpactDays, `The time impact is at most ${cfg.maxTimeImpactDays} days either way.`],
    [v.lines.length > 0 && v.costImpactMinor != null && variationLinesTotal(v.lines) !== v.costImpactMinor, 'The cost impact must equal the total of the lines.'],
    [v.lines.some((l) => !/^-?\d+(\.\d{1,6})?$/.test(l.quantity) || l.rateMinor < 0n || l.description.trim().length < 2), 'Check the variation lines.'],
  ]);
}

export interface AwardRevision { number: number; valueMinor: bigint; timeDays: number; completionDate: string | null; variationId: string | null; reason: string }

const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * DAY_MS).toISOString().slice(0, 10);

/** The revision an approved variation creates: value and programme move by its impacts (§9.6). */
export function nextRevision(prev: AwardRevision, v: { id: string; title: string; costImpactMinor: bigint; timeImpactDays: number }): AwardRevision {
  return {
    number: prev.number + 1, valueMinor: prev.valueMinor + v.costImpactMinor, timeDays: prev.timeDays + v.timeImpactDays,
    completionDate: prev.completionDate ? addDays(prev.completionDate, v.timeImpactDays) : null, variationId: v.id, reason: `Variation approved: ${v.title}`,
  };
}

/** Why the client cannot approve a variation now. */
export function approvalBlockers(order: OrderState, current: AwardRevision, original: bigint, v: { costImpactMinor: bigint | null; timeImpactDays: number | null }, cfg: ContractsConfig): string[] {
  const unpriced = v.costImpactMinor == null || v.timeImpactDays == null;
  return failing([
    [['cancelled', 'closed'].includes(order), 'This award is no longer active.'],
    [order === 'placed', 'The provider has not confirmed the award yet.'],
    [unpriced, 'The variation is not priced yet.'],
    [!unpriced && current.valueMinor + v.costImpactMinor! < (original * BigInt(cfg.minValueSharePct)) / 100n, `An omission cannot take the contract below ${cfg.minValueSharePct}% of its original value.`],
  ]);
}
