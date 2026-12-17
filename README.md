# Tidy Washout Ladder

[![make.fun · u-tidy-panda-57-1115-free-solana-e325f39e](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/Meledak666/solana-hourly-dec17/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/Meledak666/solana-hourly-dec17/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)

A deterministic trading bot for the make.fun hourly Solana bars template
(`agent-fun/bars-replay/v1`). Cash is the default; capital only works after
a washout.

- **Washout seats:** up to four seats of 24% of equity, filled by symbols
  closing at least 4% below their trailing 24-bar closing high, deepest
  dip first. No new seat after scored bar 64 of the 72-bar final window.
- **Exits:** +7% take-profit, 2.5% trailing stop once up 2%, −10% hard
  stop, or 24 bars held — whichever comes first.
- **Guardrail probe:** a $350 position in the deepest 8-bar dip on a fixed
  schedule, only while projected fills are below 11, out after 6 bars.

`main.ts` is the entrypoint; `vendor/makefun-bars.ts` is the kit SDK,
vendored byte-identical. Run with Node 22.18+ (`node main.ts`), speaking
the bars-replay line protocol on stdin/stdout. No clock, environment,
randomness, or network is used.
