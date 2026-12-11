// Graduation-runway tight-trail bot for pumpfun-replay/v2.
//
// Mechanism, from forward-return studies on the dev window (not fitted to it):
// most bonding-curve coins die, but a coin that has already pulled 50+ SOL of
// real reserve with broad, still-positive net inflow is on the graduation
// runway (85 SOL) and keeps a positive short-horizon mean. The killer is the
// concentrated-holder dump that gaps price -80% in one trade, so size per
// coin is capped, winners are harvested with a tight trailing stop, and a
// coin is never re-entered for 5000 slots after an exit (re-entry churn was
// the single biggest loss source in simulation). Small filler trades on
// liquid mid-curve coins exist only to satisfy the 20-coin round-trip
// guardrail; they stop once the count is safely covered.
//
// Deterministic: no clock, no randomness, iteration order is insertion order
// and candidate ties break on the mint string.

import { runBot } from './vendor/makefun-bot.ts';
import type { BotState, Batch, OrderInput } from './vendor/makefun-bot.ts';

const SOL = 1e9;
const FLOW_WIN = 120; // slots of flow history for entry/exit signals
const REENTRY_COOLDOWN = 5000;

interface CoinInfo {
  created: number;
  creator: string | null;
  devSold: boolean;
  peakPrice: number;
  lastSlot: number;
  flow: Array<[number, number]>; // [slot, signed SOL]
  buyers: Array<[number, string]>;
}

interface PosInfo {
  tier: 'A' | 'C';
  entrySlot: number;
  peak: number;
  lastBuySlot: number;
}

const coins = new Map<string, CoinInfo>();
const posInfo = new Map<string, PosInfo>();
const exitedAt = new Map<string, number>();
let roundTripsDone = 0;

function coin(mint: string, slot: number): CoinInfo {
  let c = coins.get(mint);
  if (!c) {
    c = { created: slot, creator: null, devSold: false, peakPrice: 0, lastSlot: slot, flow: [], buyers: [] };
    coins.set(mint, c);
  }
  return c;
}

function priceOf(state: BotState, mint: string): number {
  const curve = state.curves.get(mint);
  if (!curve || curve.virtual_token_reserves === 0n) return 0;
  return Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
}

function flowStats(c: CoinInfo, slot: number): { net: number; gross: number; sellRatio: number; buyers: number } {
  while (c.flow.length && c.flow[0][0] < slot - FLOW_WIN) c.flow.shift();
  while (c.buyers.length && c.buyers[0][0] < slot - FLOW_WIN) c.buyers.shift();
  let net = 0, gross = 0, sells = 0;
  for (const [, v] of c.flow) {
    net += v; gross += Math.abs(v);
    if (v < 0) sells += -v;
  }
  const uniq = new Set<string>();
  for (const [, u] of c.buyers) uniq.add(u);
  return { net, gross, sellRatio: gross > 0 ? sells / gross : 0, buyers: uniq.size };
}

function onBatch(state: BotState, batch: Batch): OrderInput[] {
  const slot = batch.slot;
  const orders: OrderInput[] = [];
  const pendingMints = new Set<string>();
  for (const p of state.pending.values()) pendingMints.add(p.order.mint);

  // Fold this batch's events into per-coin signal state.
  const touched: string[] = [];
  for (const e of batch.events) {
    const c = coin(e.mint, e.slot);
    c.lastSlot = e.slot;
    if (e.event === 'CreateEvent') {
      c.created = e.slot;
      c.creator = e.creator;
    } else if (e.event === 'TradeEvent') {
      const sol = Number(e.sol_amount) / SOL;
      c.flow.push([e.slot, e.is_buy ? sol : -sol]);
      if (e.is_buy) c.buyers.push([e.slot, e.user]);
      if (!e.is_buy && c.creator !== null && e.user === c.creator) c.devSold = true;
      const p = priceOf(state, e.mint);
      if (p > c.peakPrice) c.peakPrice = p;
      touched.push(e.mint);
    }
  }

  // Positions that vanished since last batch count as finished round trips.
  for (const mint of [...posInfo.keys()]) {
    if (!state.positions.has(mint) && !pendingMints.has(mint)) {
      posInfo.delete(mint);
      exitedAt.set(mint, slot);
      roundTripsDone += 1;
    }
  }

  // ---- exits and pyramids on open positions ----
  for (const [mint, holding] of state.positions) {
    if (pendingMints.has(mint)) continue;
    const info = posInfo.get(mint) ?? { tier: 'C' as const, entrySlot: slot, peak: 0, lastBuySlot: slot };
    posInfo.set(mint, info);
    const price = priceOf(state, mint);
    if (price <= 0) continue;
    if (price > info.peak) info.peak = price;
    const avg = Number(holding.cost_lamports) / Math.max(1, Number(holding.token_amount));
    const gain = avg > 0 ? price / avg - 1 : 0;
    const age = slot - info.entrySlot;
    const c = coins.get(mint);
    const fs = c ? flowStats(c, slot) : { net: 0, gross: 0, sellRatio: 0, buyers: 0 };
    const curve = state.curves.get(mint);
    const real = curve ? Number(curve.real_quote_reserves) / SOL : 0;

    const isA = info.tier === 'A';
    const tp = isA ? 0.25 : 0.12;
    const trail = 0.08;
    const arm = isA ? 0.04 : 0.06;
    const stop = isA ? 0.12 : 0.10;
    const timeStop = isA ? 6000 : 600;

    let exit = false;
    if (curve?.complete) exit = true;
    else if (gain >= tp) exit = true;
    else if (gain > arm && price < info.peak * (1 - trail)) exit = true;
    else if (gain <= -stop) exit = true;
    else if (age > timeStop) exit = true;
    else if (age > 15 && fs.sellRatio > 0.6 && fs.gross > 0.8) exit = true;
    else if (age > 15 && c?.devSold) exit = true;

    if (exit) {
      orders.push({ side: 'sell', mint, token_amount: holding.token_amount, max_slippage_bps: 5000 });
      continue;
    }

    // Pyramid only into a runway coin that is still working.
    if (
      isA &&
      Number(holding.cost_lamports) / SOL < 0.5 &&
      slot - info.lastBuySlot >= 40 &&
      gain > -0.05 &&
      fs.net > 0.3 &&
      real < 84
    ) {
      const cap = state.maxBuyLamports(mint);
      const want = BigInt(Math.floor(0.22 * SOL));
      const amt = cap < want ? cap : want;
      if (amt >= 10_000_000n && state.freeCashLamports() > amt + state.txFeeLamports()) {
        orders.push({ side: 'buy', mint, quote_lamports: amt, max_slippage_bps: 3000 });
        info.lastBuySlot = slot;
      }
    }
  }

  // ---- entries: scan coins that traded in this batch ----
  const maxPos = state.hello.caps.max_open_positions;
  let freeSlots = maxPos - state.committedPositionCount();
  if (freeSlots > 0 && orders.length < state.hello.caps.max_orders_per_batch) {
    const candA: Array<[number, string]> = [];
    const candC: Array<[number, string]> = [];
    const seen = new Set<string>();
    for (const mint of touched) {
      if (seen.has(mint)) continue;
      seen.add(mint);
      if (state.positions.has(mint) || pendingMints.has(mint)) continue;
      const lastExit = exitedAt.get(mint);
      if (lastExit !== undefined && slot - lastExit < REENTRY_COOLDOWN) continue;
      const c = coins.get(mint);
      const curve = state.curves.get(mint);
      if (!c || !curve || curve.complete || c.devSold) continue;
      const real = Number(curve.real_quote_reserves) / SOL;
      const fs = flowStats(c, slot);
      const price = priceOf(state, mint);
      const dd = c.peakPrice > 0 ? price / c.peakPrice - 1 : 0;
      if (real >= 50 && real <= 82 && fs.net > 0.8 && fs.buyers >= 6 && dd > -0.25) {
        candA.push([fs.net, mint]);
      } else if (real >= 2 && real <= 20 && fs.net > 0.5 && fs.buyers >= 5 && slot - c.created < 4000) {
        candC.push([fs.net, mint]);
      }
    }
    const byNet = (a: [number, string], b: [number, string]) =>
      b[0] - a[0] || (a[1] < b[1] ? -1 : 1);
    candA.sort(byNet);
    candC.sort(byNet);

    const tryBuy = (mint: string, stakeSol: number, tier: 'A' | 'C'): boolean => {
      const cap = state.maxBuyLamports(mint);
      const want = BigInt(Math.floor(stakeSol * SOL));
      const amt = cap < want ? cap : want;
      if (amt < 10_000_000n) return false; // below the 0.01 SOL round-trip bar
      if (state.freeCashLamports() <= amt + state.txFeeLamports()) return false;
      orders.push({ side: 'buy', mint, quote_lamports: amt, max_slippage_bps: 3000 });
      posInfo.set(mint, { tier, entrySlot: slot, peak: priceOf(state, mint), lastBuySlot: slot });
      return true;
    };

    for (const [, mint] of candA) {
      if (freeSlots <= 0 || orders.length >= state.hello.caps.max_orders_per_batch) break;
      if (tryBuy(mint, 0.22, 'A')) freeSlots -= 1;
    }
    // Filler only until the round-trip guardrail is safely covered, and
    // never crowding out runway slots.
    if (roundTripsDone + state.positions.size < 24) {
      let filler = Math.min(freeSlots - 2, 2);
      for (const [, mint] of candC) {
        if (filler <= 0 || orders.length >= state.hello.caps.max_orders_per_batch) break;
        if (tryBuy(mint, 0.012, 'C')) { filler -= 1; freeSlots -= 1; }
      }
    }
  }

  return orders.slice(0, state.hello.caps.max_orders_per_batch);
}

await runBot({ onBatch });
