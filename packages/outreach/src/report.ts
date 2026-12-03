import type { Db } from "@huntgtm/core";

export type VariantRow = { variant: string; contacted: number; replied: number; meetings: number; replyRate: number; meetingRate: number };
export type VariantReport = {
  sequence: string;
  variants: VariantRow[];
  /** Best variant by reply rate against the next best: p-value of a two-sided two-proportion z-test. */
  comparison: { leader: string; runnerUp: string; pValue: number; confidence: number; verdict: string } | null;
};

/** Standard normal CDF (Abramowitz and Stegun 26.2.17, error below 7.5e-8). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

/** Two-sided p-value for the difference between two proportions (pooled z-test). */
export function twoProportionP(x1: number, n1: number, x2: number, n2: number): number {
  if (n1 === 0 || n2 === 0) return 1;
  const p = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  if (se === 0) return 1;
  const z = (x1 / n1 - x2 / n2) / se;
  return 2 * (1 - normalCdf(Math.abs(z)));
}

/** Reply and meeting rates per A/B variant of one sequence. Only leads that were actually contacted count. */
export function variantReport(db: Db, sequenceName: string): VariantReport | null {
  const seq = db.prepare("SELECT id FROM sequences WHERE name = ?").get(sequenceName) as { id: string } | undefined;
  if (!seq) return null;
  const rows = db
    .prepare(
      `SELECT l.variant,
              count(*) AS contacted,
              sum(CASE WHEN EXISTS (SELECT 1 FROM replies r WHERE r.person_id = l.person_id AND r.class NOT IN ('out_of_office')) THEN 1 ELSE 0 END) AS replied,
              sum(CASE WHEN l.stage = 'meeting_booked' THEN 1 ELSE 0 END) AS meetings
       FROM leads l
       WHERE l.sequence_id = ? AND l.variant IS NOT NULL
         AND EXISTS (SELECT 1 FROM messages m WHERE m.lead_id = l.id AND m.status = 'sent')
       GROUP BY l.variant ORDER BY l.variant`,
    )
    .all(seq.id) as { variant: string; contacted: number; replied: number; meetings: number }[];
  const variants = rows.map((r) => ({
    ...r,
    replyRate: r.contacted ? r.replied / r.contacted : 0,
    meetingRate: r.contacted ? r.meetings / r.contacted : 0,
  }));
  let comparison: VariantReport["comparison"] = null;
  if (variants.length >= 2) {
    const [a, b] = [...variants].sort((x, y) => y.replyRate - x.replyRate);
    const pValue = twoProportionP(a!.replied, a!.contacted, b!.replied, b!.contacted);
    const verdict =
      a!.contacted < 30 || b!.contacted < 30
        ? "too early: fewer than 30 contacted in a variant"
        : pValue < 0.05
          ? `${a!.variant} wins on replies (95% confidence)`
          : "no clear winner yet";
    comparison = { leader: a!.variant, runnerUp: b!.variant, pValue, confidence: 1 - pValue, verdict };
  }
  return { sequence: sequenceName, variants, comparison };
}
