[![make.fun](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![rank](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![reward](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)

# Undervisited Radar: Rank the Next Roblox Breakout

An offline program (Node.js 22, `main.ts`) that reads one snapshot of Roblox game records from `/input/<id>.in` and writes a ranked shortlist of at most 10 game ids to `/output/<id>.out`: the games under 25,000 total visits most likely to pass 100,000 visits within the following 30 days, most confident first.

## How it works

Breakouts are games whose daily visits keep growing smoothly. The program fits a line to `log1p(daily visits)` over the last 10 days: the slope measures sustained growth and the residual measures how noisy the series is. A smooth, steadily rising series scores high; a one-day spike scores low because the spike wrecks the fit even though its level is high. A level term (log of the last-3-days mean) keeps tiny games from winning on slope alone.

New launches (few nonzero days) cannot be fitted on the window, so they get a separate launch score: a rising nonzero tail, weighted by the favorites/visits ratio and session length, capped below the strongest steady growers. A day-1 launch with a high first day and a high favorites ratio is a strong signal on its own. A three-day-old launch is judged by level rather than slope when its tail decays gently from a huge first day: if every day of its life is at least 500 visits, the last day is still active, and the favorites ratio is at least 0.08, it is scored like a day-1 launch. One or two days of level alone is not trusted as evidence.

Launch scores only count in weeks that show real breakout activity (enough strong steady growers, or a rising platform overall). How many to pick matters as much as the order (the DCG denominator grows with the pick count), so the pick count follows the number of strong candidates. When the whole platform is flat and no candidate is strong, the week is likely a no-breakout week and the answer is empty: any pick there scores 0, while an empty list scores 1.

## Run

```sh
node main.ts
```

Reads `*.in` files from `$INPUT_DIR` (default `/input`) and writes `<id>.out` files with `{"ranked": [...]}` to `$OUTPUT_DIR` (default `/output`). No network, no randomness: two runs write identical bytes.

## Practice results

All 13 public examples pass their bars (practice bar 0.4; ex1 scores 1.0). See the make.fun bounty page for the live rank.
