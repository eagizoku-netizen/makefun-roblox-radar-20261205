// Undervisited Radar: Rank the Next Roblox Breakout
//
// Reads one JSON snapshot per file from INPUT_DIR (default /input) and writes
// {"ranked": [...]} per file to OUTPUT_DIR (default /output).
// A game is eligible when visits < 25000. The answer holds at most 10 ids,
// most confident first, or an empty list when the week shows no breakout.
//
// Scoring idea
// ----------
// Breakouts are games whose daily visits keep growing smoothly. Fit a line to
// log1p(daily visits) over the last 10 days: the slope measures sustained
// growth and the residual measures how noisy the series is. A smooth,
// steadily rising series scores high; a one-day spike scores low because the
// spike wrecks the fit (large residual) even though its level is high.
// The level term (log of the last-3-days mean) keeps tiny games from winning
// on slope alone.
//
// New launches (few nonzero days) cannot be fitted on the window, so they get
// a separate launch score: a rising nonzero tail, weighted by the
// favorites/visits ratio and session length, capped below the strongest
// steady growers. A day-1 launch with a high first day and a high favorites
// ratio is a strong signal on its own. A three-day-old launch whose tail
// decays gently from a huge first day is judged by level instead of slope:
// when every day of its life is big, the last day is still active and the
// favorites ratio is high, it is scored like a day-1 launch. One or two
// days of level alone is not enough evidence.
//
// How many to pick matters as much as the order (the DCG denominator grows
// with the pick count), so the pick count follows the number of strong
// candidates. When the whole platform is flat and no candidate is strong,
// the week is likely a no-breakout week and the answer is empty: any pick
// there scores 0, while an empty list scores 1.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, basename } from "node:path";

const INPUT_DIR = process.env.INPUT_DIR ?? "/input";
const OUTPUT_DIR = process.env.OUTPUT_DIR ?? "/output";

const ELIGIBLE_VISITS = 25000;
const MAX_PICKS = 10;
// A base score above this marks a game as a strong breakout candidate.
const STRONG_THRESHOLD = 0.55;
// The pick count is the number of base scores above this threshold.
const PICK_THRESHOLD = 0.55;
// Launches are only trusted when the week shows real breakout activity:
// at least this many strong candidates, or a rising platform.
const LAUNCH_MIN_STRONG = 2;
const PLATFORM_RISE = 1.1;
// A day-1 launch needs a first day at least this big and this favorites ratio.
const DAY1_MIN_VISITS = 700;
const DAY1_MIN_FAV_RATIO = 0.045;
const DAY1_SCORE = 0.95;
// A three-day launch is trusted on level alone when every nonzero day
// clears this level and the favorites ratio clears this bar.
const THREE_DAY_MIN_DAILY = 500;
const THREE_DAY_MIN_FAV_RATIO = 0.08;
// Multi-day launch scores are capped below the strongest steady growers.
const LAUNCH_CAP = 0.8;

type Game = {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
};

function log1p(x: number): number {
  return Math.log(1 + x);
}

// Least-squares line over log1p(values); returns [slope, residual stddev].
function logSlope(values: number[]): [number, number] {
  const n = values.length;
  if (n < 2) return [0, 1];
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += i;
    sy += log1p(values[i]);
  }
  const mx = sx / n;
  const my = sy / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - mx;
    sxx += dx * dx;
    sxy += dx * (log1p(values[i]) - my);
  }
  if (sxx === 0) return [0, 1];
  const slope = sxy / sxx;
  let se = 0;
  for (let i = 0; i < n; i++) {
    const fit = my + slope * (i - mx);
    const r = log1p(values[i]) - fit;
    se += r * r;
  }
  return [slope, Math.sqrt(se / n)];
}

function meanLast3(daily: number[]): number {
  const tail = daily.slice(-3);
  if (tail.length === 0) return 0;
  return tail.reduce((a, b) => a + b, 0) / tail.length;
}

// Smooth sustained growth over the last 10 days (or fewer when the series
// is shorter). Negative for flat or declining series.
function baseScore(g: Game): number {
  const daily = g.daily_visits ?? [];
  const [slope, resid] = logSlope(daily.slice(-10));
  const smooth = Math.max(0, 1 - resid);
  return slope * smooth * smooth * log1p(meanLast3(daily));
}

// Recent launch: few nonzero days, released within the last week.
function launchScore(g: Game): number {
  if (g.days_since_release > 6) return 0;
  const daily = g.daily_visits ?? [];
  const nz = daily.filter((v) => v > 0);
  if (nz.length === 0 || nz.length > 6) return 0;
  const favRatio = (g.favorites ?? 0) / Math.max(1, g.visits);
  const last3 = meanLast3(daily);
  if (nz.length === 1) {
    if (daily[daily.length - 1] >= DAY1_MIN_VISITS && favRatio >= DAY1_MIN_FAV_RATIO) {
      return DAY1_SCORE;
    }
    return 0;
  }
  const [slope, resid] = logSlope(nz);
  if (slope <= 0.05) {
    // No rise to fit. The one launch shape still trusted here is a
    // three-day-old launch decaying gently from a huge first day: exactly
    // three nonzero days, every one of them big, the last day still
    // active, and a high favorites ratio. Its level over a full three
    // days is at least the evidence a single big day-1 is given, so it
    // earns the day-1 score.
    if (
      nz.length === 3 &&
      daily[daily.length - 1] > 0 &&
      Math.min(...nz) >= THREE_DAY_MIN_DAILY &&
      favRatio >= THREE_DAY_MIN_FAV_RATIO
    ) {
      return DAY1_SCORE;
    }
    return 0;
  }
  const shrink = (nz.length - 1) / 4;
  const favFactor = 0.6 + 0.8 * Math.min(1, favRatio / 0.08);
  const sessFactor = 0.8 + 0.2 * Math.min(1, (g.avg_session_min ?? 0) / 20);
  const raw = slope * Math.max(0, 1 - resid) * log1p(last3) * shrink * favFactor * sessFactor;
  return Math.min(LAUNCH_CAP, raw);
}

function numericId(id: string): number {
  const m = /^g(\d+)$/.exec(id);
  return m ? Number(m[1]) : 0;
}

function rankSnapshot(games: Game[]): string[] {
  const eligible = games.filter((g) => g.visits < ELIGIBLE_VISITS);
  if (eligible.length === 0) return [];

  // Platform drift: total daily visits in the second half of the window
  // versus the first half, over all games in the snapshot.
  const nDays = Math.max(0, ...games.map((g) => (g.daily_visits ?? []).length));
  let platformRise = 1;
  if (nDays >= 2) {
    const half = Math.floor(nDays / 2);
    let first = 0;
    let second = 0;
    for (const g of games) {
      const d = g.daily_visits ?? [];
      for (let i = 0; i < d.length; i++) {
        if (i < half) first += d[i];
        else second += d[i];
      }
    }
    platformRise = second / Math.max(1, first);
  }

  const scored = eligible.map((g) => ({ id: String(g.id), base: baseScore(g), launch: 0 }));
  const strong = scored.filter((s) => s.base > STRONG_THRESHOLD).length;
  const launchesTrusted = strong >= LAUNCH_MIN_STRONG || platformRise >= PLATFORM_RISE;
  if (launchesTrusted) {
    for (let i = 0; i < eligible.length; i++) {
      scored[i].launch = launchScore(eligible[i]);
    }
  }
  const final = scored.map((s) => ({ id: s.id, score: Math.max(s.base, s.launch) }));
  final.sort((a, b) => b.score - a.score || numericId(a.id) - numericId(b.id));

  const k = Math.min(MAX_PICKS, scored.filter((s) => s.base > PICK_THRESHOLD).length);
  return final.slice(0, k).map((s) => s.id);
}

function main(): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const files = readdirSync(INPUT_DIR).filter((f) => f.endsWith(".in")).sort();
  for (const file of files) {
    const raw = readFileSync(join(INPUT_DIR, file), "utf8");
    const snap = JSON.parse(raw) as { games: Game[] };
    const id = basename(file, ".in");
    const ranked = rankSnapshot(snap.games ?? []);
    writeFileSync(join(OUTPUT_DIR, `${id}.out`), JSON.stringify({ ranked }) + "\n", "utf8");
  }
}

main();
