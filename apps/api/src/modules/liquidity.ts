import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { compareQuotes, findArea, liquidityReport, type LiquidityRfq, STAFF_ACCESS, rfqLiquidity } from '@bw/domain';
import { iso, many, type Sql } from '../db/database.js';
import { route, type Services } from '../http/route.js';
import { lineFromRow, qvDomain } from './procurement.js';
import { type Row } from './rows.js';

/**
 * Liquidity dashboard for the Release 3 exit gate (spec §25): the share of published requests for quotes that got at
 * least three comparable responses within 72 hours, by category, area and week. "Comparable" is the comparison page's
 * own like-for-like rule (`compareQuotes`), applied to each provider's latest quote version submitted inside the
 * window, against the RFQ version it answered. Staff only, system context (it spans every project).
 */


export async function liquidityInputs(sql: Sql, s: Services, since: Date): Promise<LiquidityRfq[]> {
  const cfg = s.pack.liquidity;
  const rfqs = await many<Row>(sql, `select r.id, r.category_slug, r.area_code, r.published_at, c.name as category_name from rfqs r join categories c on c.slug = r.category_slug
      where r.published_at is not null and r.published_at >= $1 order by r.published_at`, [since.toISOString()]);
  if (!rfqs.length) return [];
  const windowEndOf = (r: Row) => new Date(new Date(iso(r.published_at)!).getTime() + cfg.windowHours * 3_600_000).toISOString();
  // Each provider's newest version submitted inside its request's window, for every request at once.
  const versions = await many<Row>(sql, `select distinct on (v.quote_id) v.*, rv.id as rfq_version_id from quote_versions v
      join rfq_versions rv on rv.rfq_id = v.rfq_id and rv.number = v.rfq_version_number
      join unnest($1::uuid[], $2::timestamptz[]) as w(rfq_id, window_end) on w.rfq_id = v.rfq_id
      where v.submitted_at is not null and v.submitted_at <= w.window_end order by v.quote_id, v.number desc`, [rfqs.map((r) => r.id), rfqs.map(windowEndOf)]);
  const rfqVersionIds = [...new Set(versions.map((v) => v.rfq_version_id as string))];
  const rfqLineRows = rfqVersionIds.length ? await many<Row>(sql, `select * from rfq_lines where rfq_version_id = any($1::uuid[]) order by rfq_version_id, position`, [rfqVersionIds]) : [];
  const quoteLineRows = versions.length ? await many<Row>(sql, `select * from quote_lines where quote_version_id = any($1::uuid[]) order by quote_version_id, position`, [versions.map((v) => v.id)]) : [];
  const group = <T,>(rows: Row[], key: string, map: (r: Row) => T) => {
    const m = new Map<string, T[]>();
    for (const r of rows) m.set(r[key], [...(m.get(r[key]) ?? []), map(r)]);
    return m;
  };
  const linesOf = group(rfqLineRows, 'rfq_version_id', lineFromRow);
  const qLinesOf = group(quoteLineRows, 'quote_version_id', (r) => r);
  const versionsOf = group(versions, 'rfq_id', (r) => r);
  const out: LiquidityRfq[] = [];
  for (const r of rfqs) {
    const publishedAt = iso(r.published_at)!;
    const responses: LiquidityRfq['responses'] = [];
    for (const v of versionsOf.get(r.id) ?? []) {
      const d = qvDomain(v, qLinesOf.get(v.id) ?? []);
      const c = compareQuotes(linesOf.get(v.rfq_version_id) ?? [], [{ quoteId: v.quote_id, versionId: v.id, versionNumber: v.number, providerOrgId: v.provider_org_id, providerName: '', state: 'submitted', terms: d.terms, lines: d.lines }]);
      responses.push({ providerOrgId: v.provider_org_id, submittedAt: iso(v.submitted_at)!, likeForLike: !!c.columns[0]?.likeForLike });
    }
    out.push({ id: r.id, categorySlug: r.category_slug, categoryName: r.category_name, areaCode: r.area_code, areaLabel: findArea(s.pack, r.area_code)?.label ?? r.area_code, publishedAt, responses });
  }
  return out;
}

export function registerLiquidity(app: FastifyInstance, s: Services) {
  route(app, s, {
    method: 'GET', url: '/v1/moderation/liquidity', auth: 'staff', staffRoles: STAFF_ACCESS.marketplace, systemContext: true,
    query: z.object({ weeks: z.coerce.number().int().min(1).max(104).optional() }),
    handler: async ({ sql, query }) => {
      const cfg = s.pack.liquidity;
      const weeks = query.weeks ?? cfg.weeks;
      const now = new Date();
      const rfqs = await liquidityInputs(sql, s, new Date(now.getTime() - weeks * 7 * 86_400_000));
      const report = liquidityReport(rfqs, cfg, now);
      return {
        weeks, ...report,
        recent: rfqs.slice(-20).reverse().map((r) => ({ ...rfqLiquidity(r, cfg, now), category: r.categoryName, area: r.areaLabel, publishedAt: r.publishedAt })),
        notice: `Comparable means the quote prices every line in a comparable unit at the requested quantity with no substitution, the same rule as the comparison page. Cells with fewer than ${cfg.minRfqsPerCell} decided requests show counts, not shares.`,
      };
    },
  });
}
