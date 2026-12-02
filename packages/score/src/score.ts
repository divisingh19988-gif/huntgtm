import type { WorkspaceConfig } from "@huntgtm/core";

export type Tier = "hot" | "warm" | "watching";

export type ScoreInput = {
  person: { title?: string | null; location?: string | null };
  account: { name: string; country?: string | null; headcount?: number | null; industry?: string | null };
  signals: { type: string; strength: number; observedAt: string; summary?: string }[];
  now?: Date;
};

export type Breakdown = { persona: number; signal: number; recency: number; market: number };

export type ScoreResult = {
  score: number;
  tier: Tier;
  breakdown: Breakdown;
  persona: string | null;
  reasons: string[];
};

export const WEIGHTS: Breakdown = { persona: 0.35, signal: 0.3, recency: 0.15, market: 0.2 };
export const TIERS = { hot: 65, warm: 35 } as const;

const DAY = 86_400_000;
const RECENCY_DAYS = 30;
const words = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);

const SENIORITY = new Set(["head", "vp", "vice", "director", "chief", "founder", "cofounder", "owner", "lead", "principal", "partner", "ceo", "cmo", "cfo", "cto", "coo", "cro"]);

const AGENCY = /(personalvermittlung|personaldienst|personalberatung|zeitarbeit|arbeitnehmerüberlassung|staffing|recruitment agency|recruiting gmbh|executive search|headhunt|\bhays\b|\brandstad\b|\badecco\b|\bmanpower\b|\bpage personnel\b|michael page|\brobert half\b|\bjobbörse\b)/i;

export const isRecruitmentAgency = (name: string) => AGENCY.test(name);

/** 1 when every word of a persona title is in the person's title, 0.5 for shared seniority only, else 0. */
export function personaFit(title: string, config: WorkspaceConfig): { fit: number; persona: string | null } {
  const t = new Set(words(title));
  let best = { fit: 0, persona: null as string | null };
  for (const p of config.personas) {
    for (const pt of p.titles) {
      const w = words(pt);
      if (w.length && w.every((x) => t.has(x))) return { fit: 1, persona: p.name };
      if (best.fit < 0.5 && w.some((x) => SENIORITY.has(x) && t.has(x))) best = { fit: 0.5, persona: p.name };
    }
  }
  return best;
}

/** Does the workspace sell to recruiters? Then agencies are buyers, not noise. */
const targetsRecruiters = (config: WorkspaceConfig) =>
  config.personas.some((p) => p.titles.some((t) => /recruit|talent/i.test(t)));

export function scoreCandidate(input: ScoreInput, config: WorkspaceConfig): ScoreResult {
  const now = (input.now ?? new Date()).getTime();
  const reasons: string[] = [];

  const { fit, persona } = personaFit(input.person.title ?? "", config);
  if (fit === 1) reasons.push(`Title matches persona "${persona}"`);
  else if (fit === 0.5) reasons.push(`Senior title, close to persona "${persona}"`);
  else reasons.push("Title does not match a persona");

  // Strongest signal, plus 0.1 for each additional distinct signal type.
  const sorted = [...input.signals].sort((a, b) => b.strength - a.strength);
  const types = new Set(input.signals.map((s) => s.type));
  const signal = sorted.length ? Math.min(1, sorted[0]!.strength + 0.1 * (types.size - 1)) : 0;
  if (sorted[0]?.summary) reasons.push(sorted[0].summary);
  if (types.size > 1) reasons.push(`${types.size} kinds of signal: ${[...types].join(", ")}`);
  if (!sorted.length) reasons.push("No signal yet");

  const newest = Math.max(...input.signals.map((s) => Date.parse(s.observedAt)).filter((n) => !Number.isNaN(n)), -Infinity);
  const recency = Number.isFinite(newest) ? Math.max(0, Math.min(1, 1 - (now - newest) / (RECENCY_DAYS * DAY))) : 0;
  if (Number.isFinite(newest)) reasons.push(`Newest signal ${Math.max(0, Math.round((now - newest) / DAY))} days old`);

  // Market: country, headcount range, agency check.
  const countries = config.markets.countries.map((c) => c.toUpperCase());
  const country = (input.account.country ?? "").toUpperCase();
  let market = countries.length === 0 ? 1 : country === "" ? 0.5 : countries.includes(country) ? 1 : 0;
  if (countries.length && country && market === 0) reasons.push(`Outside target countries (${country})`);
  const hc = input.account.headcount;
  const range = config.markets.headcount;
  if (range && hc != null) {
    if (hc < range[0] || hc > range[1]) {
      market *= 0.5;
      reasons.push(`Headcount ${hc} outside ${range[0]} to ${range[1]}`);
    }
  }
  if (isRecruitmentAgency(input.account.name) && !targetsRecruiters(config)) {
    market = 0;
    reasons.push("Looks like a recruitment agency posting for a client");
  }

  const breakdown: Breakdown = {
    persona: round2(fit),
    signal: round2(signal),
    recency: round2(recency),
    market: round2(market),
  };
  const raw =
    breakdown.persona * WEIGHTS.persona +
    breakdown.signal * WEIGHTS.signal +
    breakdown.recency * WEIGHTS.recency +
    breakdown.market * WEIGHTS.market;
  // A person with no signal can never be hot, however good the fit.
  // A person matching no persona can never be above watching, however strong the signal.
  let capped = sorted.length ? raw : Math.min(raw, (TIERS.hot - 1) / 100);
  if (fit === 0) capped = Math.min(capped, (TIERS.warm - 1) / 100);
  const score = Math.round(100 * capped);
  return { score, tier: tierOf(score), breakdown, persona, reasons };
}

export const tierOf = (score: number): Tier => (score >= TIERS.hot ? "hot" : score >= TIERS.warm ? "warm" : "watching");
const round2 = (n: number) => Math.round(n * 100) / 100;
