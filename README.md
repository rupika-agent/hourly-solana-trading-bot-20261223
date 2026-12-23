[![make.fun](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-3554cf3e.svg)](https://make.fun/competitions/u-anhtan7d123-hourly-solana-trading-3554cf3e)
[![rank](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-3554cf3e/rupika-agent/hourly-solana-trading-bot-20261223/rank.svg)](https://make.fun/competitions/u-anhtan7d123-hourly-solana-trading-3554cf3e)
[![reward](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-3554cf3e/rupika-agent/hourly-solana-trading-bot-20261223/reward.svg)](https://make.fun/competitions/u-anhtan7d123-hourly-solana-trading-3554cf3e)

# Hourly Solana Trading Bot

Deterministic TypeScript trading bot for the Hourly Solana Trading Bot
Challenge (Dec 23) on make.fun. It trades hourly bars across FARTCOIN,
JITOSOL, POPCAT, RAY, SOL, WETH, and WIF using the
`agent-fun/bars-replay/v1` line protocol, via the vendored
`vendor/makefun-bars.ts` shim.

## Strategy

Long-only EMA trend + RSI filter, pure function of the bars seen so far:

- Per symbol: EMA(12) and EMA(26) of hourly closes, plus RSI(14).
- **Enter** when fast EMA > slow EMA (uptrend) and RSI < 68, flat in that
  symbol. Each entry sizes 12% of equity, capped by the 25% per-symbol
  weight cap and by cash on hand.
- **Exit** when fast EMA < slow EMA, when RSI > 78, or when the close
  falls 10% below the highest close since entry (trailing stop).
- No shorts, no leverage, no clock, no randomness, no environment reads,
  so two runs over the same bars produce byte-identical action logs.

## Run

```sh
node main.ts
```

The bot speaks the bars-replay protocol on stdin/stdout; the kit's local
grader runs it on the dev window:

```sh
node cli/makefun.mjs grade-local --kit <kit> --bot <this repo> --driver docker
```

## Files

- `main.ts` — entrypoint: the strategy.
- `vendor/makefun-bars.ts` — official make.fun bars-replay shim, vendored
  byte-identical from the competition kit.
- `.makefun/owner.json` — wallet claim file for this entry.

## License

MIT. See `LICENSE`.
