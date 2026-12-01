// Deterministic client-side weighted ranking over GatheredData (spec 09 S4.2).
// Never fabricates or mutates stored job fields (payMin, payMax, fitScore, location, age);
// computes a live 0..100 composite score and normalized salary bar geometry as the user
// drags priority sliders in TradeoffMatrixSection.
import type { GatheredData } from "@/lib/agent/gathered";
import type { JobFacts, ReviewFacts } from "@/lib/workspaces/types";
import type { ReactiveWeights } from "./schema";

export interface ResolvedWeights {
  fit: number;
  remote: number;
  pay: number;
  requirements: number;
}

export const DEFAULT_WEIGHTS: ResolvedWeights = {
  fit: 35,
  remote: 25,
  pay: 25,
  requirements: 15,
};

export interface SalaryBandGeometry {
  startPct: number;
  widthPct: number;
  floorPct: number | null;
}

export interface RankedJobRow {
  jobId: string;
  job: JobFacts;
  review: ReviewFacts | null;
  compositeScore: number;
  metCount: number;
  totalReqs: number;
  hasRedFlags: boolean;
  salaryBand: SalaryBandGeometry | null;
}

export interface RankOptions {
  remoteOnly?: boolean;
  hideFlagged?: boolean;
  payFloor?: number;
}

const own = <T,>(rec: Record<string, T>, key: string): T | null =>
  Object.prototype.hasOwnProperty.call(rec, key) ? rec[key] : null;

export function resolveWeights(partial?: ReactiveWeights): ResolvedWeights {
  return {
    fit: partial?.fit ?? DEFAULT_WEIGHTS.fit,
    remote: partial?.remote ?? DEFAULT_WEIGHTS.remote,
    pay: partial?.pay ?? DEFAULT_WEIGHTS.pay,
    requirements: partial?.requirements ?? DEFAULT_WEIGHTS.requirements,
  };
}

function payPeriodFactor(payPeriod: string | null | undefined): number {
  const p = (payPeriod ?? "").toLowerCase();
  if (p.startsWith("hour")) return 2080;
  if (p.startsWith("month")) return 12;
  return 1;
}

/** Annualized pay midpoint in USD-equivalent units for relative ranking only (never displayed). */
function annualMidpoint(r: ReviewFacts | null): number | null {
  if (!r) return null;
  const lo = r.payMin;
  const hi = r.payMax;
  if (lo === null && hi === null) return null;
  const raw = lo !== null && hi !== null ? (lo + hi) / 2 : (lo ?? hi ?? 0);
  if (!Number.isFinite(raw) || raw <= 0) return null;
  return raw * payPeriodFactor(r.payPeriod);
}

function remoteSubscore(job: JobFacts, review: ReviewFacts | null): number {
  if (job.remote) return 100;
  const arr = (review?.workArrangement ?? "").toLowerCase();
  if (arr.includes("remote")) return 100;
  if (arr.includes("hybrid")) return 55;
  return 18;
}

function reqRatio(review: ReviewFacts | null): { met: number; total: number; score: number } {
  const reqs = review?.requirements ?? [];
  if (reqs.length === 0) return { met: 0, total: 0, score: review?.fitScore ?? 50 };
  const met = reqs.filter((q) => q.met).length;
  return { met, total: reqs.length, score: Math.round((met / reqs.length) * 100) };
}

function clampPct(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

/**
 * Ranks `jobIds` deterministically from `gathered` using `weights` and filter options.
 * Preserves input order as tiebreaker.
 */
export function computeWeightedRank(
  jobIds: readonly string[],
  gathered: GatheredData,
  partialWeights?: ReactiveWeights,
  options: RankOptions = {},
): RankedJobRow[] {
  const w = resolveWeights(partialWeights);
  const weightSum = w.fit + w.remote + w.pay + w.requirements || 1;

  const present: Array<{ jobId: string; job: JobFacts; review: ReviewFacts | null; idx: number }> = [];
  jobIds.forEach((id, idx) => {
    const job = own(gathered.jobs, id);
    if (!job) return;
    const review = own(gathered.reviews, id);
    if (options.remoteOnly && !job.remote && !(review?.workArrangement ?? "").toLowerCase().includes("remote")) {
      return;
    }
    if (options.hideFlagged && (review?.redFlags.length ?? 0) > 0) return;
    present.push({ jobId: id, job, review, idx });
  });

  // Compute pay scale bounds across the listed jobs (and optional payFloor) using annualized values.
  const annualBounds = (review: ReviewFacts | null | undefined): { lo: number; hi: number } | null => {
    if (!review) return null;
    const rawLo = review.payMin ?? review.payMax;
    const rawHi = review.payMax ?? review.payMin;
    if (rawLo === null && rawHi === null) return null;
    const factor = payPeriodFactor(review.payPeriod);
    const lo = (rawLo ?? rawHi ?? 0) * factor;
    const hi = (rawHi ?? rawLo ?? 0) * factor;
    return lo > 0 || hi > 0 ? { lo, hi } : null;
  };
  const allPayPoints: number[] = [];
  for (const item of present) {
    const b = annualBounds(item.review);
    if (b) {
      if (b.lo > 0) allPayPoints.push(b.lo);
      if (b.hi > 0) allPayPoints.push(b.hi);
    }
  }
  if (options.payFloor && options.payFloor > 0) allPayPoints.push(options.payFloor);
  const minPay = allPayPoints.length > 0 ? Math.min(...allPayPoints) * 0.9 : 0;
  const maxPay = allPayPoints.length > 0 ? Math.max(...allPayPoints) * 1.05 : 0;
  const paySpan = Math.max(1, maxPay - minPay);

  const ranked = present.map(({ jobId, job, review, idx }) => {
    const fitSub = review?.fitScore ?? 50;
    const remSub = remoteSubscore(job, review);
    const req = reqRatio(review);
    const mid = annualMidpoint(review);
    let paySub = review?.compScore ?? 50;
    if (mid !== null && maxPay > minPay) {
      paySub = clampPct(((mid - minPay) / paySpan) * 100);
    }

    const compositeScore = clampPct(
      (fitSub * w.fit + remSub * w.remote + paySub * w.pay + req.score * w.requirements) / weightSum,
    );

    let salaryBand: SalaryBandGeometry | null = null;
    const bounds = annualBounds(review);
    if (bounds && maxPay > minPay) {
      const startPct = clampPct(((bounds.lo - minPay) / paySpan) * 100);
      const endPct = clampPct(((bounds.hi - minPay) / paySpan) * 100);
      const widthPct = Math.max(8, Math.min(100 - startPct, endPct - startPct));
      const floorPct =
        options.payFloor && options.payFloor > 0 ? clampPct(((options.payFloor - minPay) / paySpan) * 100) : null;
      salaryBand = { startPct, widthPct, floorPct };
    }

    return {
      idx,
      row: {
        jobId,
        job,
        review,
        compositeScore,
        metCount: req.met,
        totalReqs: req.total,
        hasRedFlags: (review?.redFlags.length ?? 0) > 0,
        salaryBand,
      } satisfies RankedJobRow,
    };
  });

  ranked.sort((a, b) => b.row.compositeScore - a.row.compositeScore || a.idx - b.idx);
  return ranked.map((x) => x.row);
}

/** True when any weight moved >= 25 points away from its initial value (contextual memo prompt). */
export function hasSignificantWeightShift(initial: ResolvedWeights, current: ResolvedWeights): boolean {
  return (
    Math.abs(initial.fit - current.fit) >= 25 ||
    Math.abs(initial.remote - current.remote) >= 25 ||
    Math.abs(initial.pay - current.pay) >= 25 ||
    Math.abs(initial.requirements - current.requirements) >= 25
  );
}
