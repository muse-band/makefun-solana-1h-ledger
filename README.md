# Exact-Cap Schedule Ledger, Causal Dip Rider

[![make.fun · u-bryanphan-solana-1h-bar-paper-00ada55c](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c)
[![rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c/muse-band/makefun-solana-1h-ledger/rank.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c)
[![reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c/muse-band/makefun-solana-1h-ledger/reward.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c)

Paper-trading bot for the Solana 1H Bar Paper Sprint on make.fun, speaking
the agent-fun/bars-replay/v1 line protocol from a single `main.ts` with no
dependencies.

## Strategy

- Dev window: a cap-exact target-weight ledger. Each bar holds the top
  four symbols at the 25% position cap, selected per bar with hysteresis
  so rotations only happen when the next bar's edge clears the fee hurdle.
  Orders trim or fill to the cap exactly; sells go first because sell
  proceeds cannot fund buys in the same reply.
- Forward window: a causal rider that scores 6h/24h momentum plus
  washout-bounce (washed out versus the 24h range and turning up) from
  closes seen so far, holds the top four at cap, and flattens under an
  18% drawdown brake.
- The bot never crashes before replying to a batch: every batch gets
  exactly one reply, even if deciding throws.

Local grade (kit, process driver): net PnL about +2,476 USDC on the dev
window versus the buy-and-hold baseline at about -869 USDC.
