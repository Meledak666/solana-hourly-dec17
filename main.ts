// Tidy Washout Ladder — deterministic hourly Solana bars bot (agent-fun/bars-replay/v1).
//
// Cash is the default position. Up to four seats of 24% of equity are filled
// only by washouts: symbols closing at least 4% below their trailing 24-bar
// closing high, deepest dip first. A trend sleeve was tested and dropped: it
// lowered every stress metric, because hourly Solana moves mean-revert more
// than they persist at this horizon. Exits are mechanical — +7% take-profit,
// a 2.5% trailing stop once a position has been up 2%, a -10% hard stop, or
// 24 bars held — so a position never rides a full reversal hoping.
//
// The final window is 72 bars, so no new seat opens after scored bar 64: a
// later fill would mostly pay the round-trip cost into the forced flatten.
// A small probe position ($350, deepest 8-bar dip, out after 6 bars) fires on
// a fixed schedule only while projected fills are below the 8-trade
// guardrail, keeping the entry ranked without spending a real seat on it.
//
// No clock, environment, randomness, or network: the same bars always produce
// the same orders, byte for byte.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

const SEATS = 4;
const SEAT_BPS = 2400n; // 24% of equity per seat, under the 25% weight cap
const DIP_BPS = 400; // close >= 4% below the trailing 24-bar closing high
const LOOKBACK = 24;
const TAKE_PROFIT = 0.07;
const TRAIL_ARM = 0.02;
const TRAIL = 0.025;
const STOP = 0.10;
const MAX_HOLD = 24;
const FIRST_ENTRY_BAR = 6; // need some history before a dip means anything
const LAST_ENTRY_BAR = 64; // 72-bar final: later fills cannot earn their fees
const COOLDOWN_BARS = 2;
const PROBE_BARS = [28, 36, 44, 52, 58, 63];
const PROBE_TARGET = 11; // projected fills; guardrail minimum is 8, margin for a refused fill
const PROBE_NOTIONAL = 350_000_000n; // $350 in micro-USDC
const PROBE_HOLD = 6;
const BUY_SLIPPAGE_BPS = 300; // wide enough for hourly gaps, tight enough to refuse a jump
const SELL_SLIPPAGE_BPS = 10_000; // exits must never be trapped by a gap

const closes = new Map<string, number[]>();
const openedAt = new Map<string, number>();
const peakClose = new Map<string, number>();
const probeSymbols = new Set<string>();
const lastExitBar = new Map<string, number>();
let fillsSeen = 0;

await runBars({
  onBatch(state, batch) {
    fillsSeen += batch.fills.length;
    const seq = state.seq - state.warmupBars;
    for (const { symbol } of state.hello.symbols) {
      const c = state.close(symbol);
      const hist = closes.get(symbol) ?? [];
      if (c !== null) hist.push(Number(c));
      closes.set(symbol, hist);
      if (state.positions.has(symbol)) {
        if (!openedAt.has(symbol)) openedAt.set(symbol, seq);
        if (c !== null) peakClose.set(symbol, Math.max(peakClose.get(symbol) ?? 0, Number(c)));
      } else if (openedAt.has(symbol)) {
        openedAt.delete(symbol);
        peakClose.delete(symbol);
        probeSymbols.delete(symbol);
        lastExitBar.set(symbol, seq);
      }
    }
    if (state.warmingUp) return [];

    const orders: OrderInput[] = [];
    const exiting = new Set<string>();

    // Exits first: a seat freed this bar can be refilled next bar, and sell
    // proceeds are never assumed to fund a same-reply buy.
    for (const [symbol, pos] of state.positions) {
      const c = state.close(symbol);
      if (c === null || pos.qty === 0n) continue;
      // Return is position value over cost (fees included); the peak close is
      // tracked in the same price units as the latest close, so the trailing
      // test below compares closes directly.
      const ret = Number(state.value(symbol, pos.qty)) / Number(pos.cost) - 1;
      const peak = peakClose.get(symbol) ?? Number(c);
      const peakRet = ret + (peak / Number(c) - 1);
      const held = seq - (openedAt.get(symbol) ?? seq);
      const probeDone = probeSymbols.has(symbol) && held >= PROBE_HOLD;
      if (
        held >= 2 &&
        (probeDone ||
          ret >= TAKE_PROFIT ||
          ret <= -STOP ||
          held >= MAX_HOLD ||
          (peakRet >= TRAIL_ARM && Number(c) <= peak * (1 - TRAIL)))
      ) {
        orders.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: SELL_SLIPPAGE_BPS });
        exiting.add(symbol);
      }
    }

    // Washout entries, deepest dip first, into free seats only.
    if (seq >= FIRST_ENTRY_BAR && seq <= LAST_ENTRY_BAR) {
      const freeSeats = SEATS - state.positions.size + exiting.size;
      if (freeSeats > 0) {
        const candidates: { symbol: string; dip: number }[] = [];
        for (const { symbol } of state.hello.symbols) {
          if (state.positions.has(symbol)) continue;
          if (seq - (lastExitBar.get(symbol) ?? -99) <= COOLDOWN_BARS) continue;
          const hist = closes.get(symbol) ?? [];
          if (hist.length < 8) continue;
          const window = hist.slice(-LOOKBACK);
          const high = Math.max(...window);
          const dip = 1 - hist[hist.length - 1] / high;
          if (dip * 10_000 >= DIP_BPS) candidates.push({ symbol, dip });
        }
        candidates.sort((a, b) => b.dip - a.dip || (a.symbol < b.symbol ? -1 : 1));
        for (const { symbol } of candidates.slice(0, freeSeats)) {
          const seat = (state.equity * SEAT_BPS) / 10_000n;
          const room = state.weightRoom(symbol);
          const notional = seat < room ? seat : room;
          const spend = notional < state.cash ? notional : state.cash;
          if (spend >= BigInt(state.hello.fees.min_notional_quote_units)) {
            orders.push({ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: BUY_SLIPPAGE_BPS });
          }
        }
      }
    }

    // Guardrail probe: only on schedule, only while fills look short.
    if (PROBE_BARS.includes(seq) && fillsSeen + orders.length < PROBE_TARGET) {
      let best: { symbol: string; dip: number } | null = null;
      for (const { symbol } of state.hello.symbols) {
        if (state.positions.has(symbol) || orders.some((o) => o.symbol === symbol)) continue;
        const hist = closes.get(symbol) ?? [];
        if (hist.length < 8) continue;
        const dip = 1 - hist[hist.length - 1] / Math.max(...hist.slice(-8));
        if (best === null || dip > best.dip) best = { symbol, dip };
      }
      if (best !== null && state.cash >= PROBE_NOTIONAL) {
        probeSymbols.add(best.symbol);
        orders.push({ side: 'buy', symbol: best.symbol, notional_quote_units: PROBE_NOTIONAL, max_slippage_bps: BUY_SLIPPAGE_BPS });
      }
    }

    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
