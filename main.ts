// Hourly Solana trading bot: long-only EMA trend + RSI filter.
//
// Strategy (deterministic, pure function of the bars seen so far):
//   - Per symbol, track EMA(12) and EMA(26) of hourly closes and RSI(14).
//   - Enter when the fast EMA is above the slow EMA (uptrend) and RSI < 68
//     (not overbought), with no open position in that symbol.
//   - Size each entry at 12% of equity, capped by the 25% per-symbol weight
//     cap and by available cash.
//   - Exit when the fast EMA drops below the slow EMA, when RSI > 78, or
//     when the close falls 10% below the highest close since entry
//     (trailing stop).
//   - No shorts, no leverage, no clock, no randomness, no environment reads:
//     two runs over the same bars produce byte-identical action logs.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const FAST_LEN = 12;
const SLOW_LEN = 26;
const RSI_LEN = 14;
const POSITION_PCT = 12; // percent of equity per entry
const RSI_ENTRY_MAX = 68; // do not chase an overbought symbol
const RSI_EXIT = 78; // take profit when overheated
const TRAIL_DROP_PCT = 10; // exit if close falls this far below the peak since entry
const MAX_SLIPPAGE_BPS = 100;
const MIN_HISTORY = SLOW_LEN + 1;

interface SymState {
  closes: number[];
  emaFast: number | null;
  emaSlow: number | null;
  gains: number[];
  losses: number[];
  peak: number | null; // highest close since entry, null while flat
}

const perSymbol = new Map<string, SymState>();

function symState(sym: string): SymState {
  let s = perSymbol.get(sym);
  if (s === undefined) {
    s = { closes: [], emaFast: null, emaSlow: null, gains: [], losses: [], peak: null };
    perSymbol.set(sym, s);
  }
  return s;
}

function ema(prev: number | null, price: number, len: number): number {
  if (prev === null) return price;
  const k = 2 / (len + 1);
  return price * k + prev * (1 - k);
}

/** Simple-average RSI(14) over the last RSI_LEN hourly changes; null until warm. */
function rsi(s: SymState): number | null {
  if (s.gains.length < RSI_LEN) return null;
  const g = s.gains.slice(-RSI_LEN);
  const l = s.losses.slice(-RSI_LEN);
  const avgGain = g.reduce((a, b) => a + b, 0) / RSI_LEN;
  const avgLoss = l.reduce((a, b) => a + b, 0) / RSI_LEN;
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  // Fold this batch's closes into per-symbol history.
  for (const bar of batch.bars) {
    const meta = state.symbols.get(bar.symbol);
    if (meta === undefined) continue;
    const price = Number(BigInt(bar.c)) / 10 ** meta.price_scale;
    const s = symState(bar.symbol);
    const prev = s.closes.length > 0 ? s.closes[s.closes.length - 1] : null;
    if (prev !== null) {
      const change = price - prev;
      s.gains.push(change > 0 ? change : 0);
      s.losses.push(change < 0 ? -change : 0);
    }
    s.closes.push(price);
    s.emaFast = ema(s.emaFast, price, FAST_LEN);
    s.emaSlow = ema(s.emaSlow, price, SLOW_LEN);
    if (s.peak !== null && price > s.peak) s.peak = price;
  }

  // Warm-up bars only build history; every order on one is rejected.
  if (state.warmingUp) return [];

  const orders: OrderInput[] = [];

  // Exits first: trend reversal, overheated RSI, or trailing stop.
  // (A sell's proceeds never fund a buy of the same reply, so exits are
  // decided before entries and entries are capped by cash on hand.)
  for (const [sym, pos] of state.positions) {
    const s = perSymbol.get(sym);
    const meta = state.symbols.get(sym);
    if (s === undefined || meta === undefined) continue;
    const closeRaw = state.close(sym);
    if (closeRaw === null) continue;
    const price = Number(closeRaw) / 10 ** meta.price_scale;
    const r = rsi(s);
    const trendDown =
      s.emaFast !== null && s.emaSlow !== null && s.emaFast < s.emaSlow;
    const overheated = r !== null && r > RSI_EXIT;
    const trailed =
      s.peak !== null && price < s.peak * (1 - TRAIL_DROP_PCT / 100);
    if (trendDown || overheated || trailed) {
      orders.push({
        side: 'sell',
        symbol: sym,
        qty: pos.qty,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
      s.peak = null;
    }
  }

  // Entries: uptrend + RSI not overbought, flat in that symbol.
  let planned = 0n;
  const cash = state.cash;
  for (const meta of state.hello.symbols) {
    if (orders.length >= 14) break; // stay under the 16 orders/bar cap
    const sym = meta.symbol;
    if (state.positions.has(sym)) continue;
    const s = perSymbol.get(sym);
    if (s === undefined || s.closes.length < MIN_HISTORY) continue;
    if (s.emaFast === null || s.emaSlow === null) continue;
    if (s.emaFast <= s.emaSlow) continue;
    const r = rsi(s);
    if (r === null || r >= RSI_ENTRY_MAX) continue;
    const target = (state.equity * BigInt(POSITION_PCT)) / 100n;
    const room = state.weightRoom(sym);
    let spend = target < room ? target : room;
    const remaining = cash - planned;
    if (spend > remaining) spend = remaining;
    if (spend < 1_000_000n) continue; // below the 1 USDC minimum notional
    orders.push({
      side: 'buy',
      symbol: sym,
      notional_quote_units: spend,
      max_slippage_bps: MAX_SLIPPAGE_BPS,
    });
    planned += spend;
    s.peak = s.closes[s.closes.length - 1];
  }

  return orders;
}

await runBars({ onBatch });
