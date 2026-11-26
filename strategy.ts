// Snipe-and-scalp bot for the pump.fun bonding-curve replay.
//
// Idea: only buy a curve that is already proving itself — a few hundred
// slots old, with real money flowing in from several distinct buyers and
// the price climbing but not yet vertical — then let the winner run with
// a wide take-profit and a trailing stop instead of chopping it early.
// All money math is BigInt; no clock, no randomness, insertion-ordered
// maps only, so two runs of the same window produce identical orders.

import type { Batch, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';
import { LAMPORTS_PER_SOL } from './vendor/makefun-bot.ts';

export interface BotParams {
  windowSlots: number;
  minNetSolLamports: bigint;
  minBuys: number;
  minBuyers: number;
  minPriceUpBps: number;
  maxPriceUpBps: number;
  nearHighBps: number;
  minRealSolLamports: bigint;
  maxRealSolLamports: bigint;
  minAgeSlots: number;
  stakeLamports: bigint;
  minBuyLamports: bigint;
  slippageBps: number;
  takeProfitBps: number;
  stopLossBps: number;
  trailDropBps: number;
  trailArmBps: number;
  fadeWindowSlots: number;
  fadeNetLamports: bigint;
  bigSellLamports: bigint;
  maxHoldSlots: number;
  cooldownSlots: number;
  maxEntriesPerMint: number;
  maxMainPositions: number;
  maxExposureLamports: bigint;
  maxDrawdownBps: number;
  targetCoins: number;
  paceWindowSecs: number;
  probeLamports: bigint;
  maxProbes: number;
}

export const DEFAULT_PARAMS: BotParams = {
  windowSlots: 30,
  minNetSolLamports: 1_000_000_000n,
  minBuys: 5,
  minBuyers: 5,
  minPriceUpBps: 800,
  maxPriceUpBps: 5000,
  nearHighBps: 9500,
  minRealSolLamports: 1_000_000_000n,
  maxRealSolLamports: 60_000_000_000n,
  minAgeSlots: 300,
  stakeLamports: 175_000_000n,
  minBuyLamports: 50_000_000n,
  slippageBps: 5000,
  takeProfitBps: 5000,
  stopLossBps: 800,
  trailDropBps: 3500,
  trailArmBps: 1500,
  fadeWindowSlots: 15,
  fadeNetLamports: 1_000_000_000_000n,
  bigSellLamports: 1_000_000_000_000n,
  maxHoldSlots: 2500,
  cooldownSlots: 200,
  maxEntriesPerMint: 1,
  maxMainPositions: 5,
  maxExposureLamports: 2_000_000_000n,
  maxDrawdownBps: 3500,
  targetCoins: 25,
  paceWindowSecs: 14400,
  probeLamports: 10_000_000n,
  maxProbes: 2,
};

const SOL = LAMPORTS_PER_SOL;

interface SeenTrade {
  slot: number;
  isBuy: boolean;
  sol: bigint;
  user: Pubkey;
  vq: bigint;
  vt: bigint;
}

interface OpenTrade {
  entrySlot: number;
  peakValue: bigint;
  armed: boolean;
  isProbe: boolean;
}

function priceGte(aVq: bigint, aVt: bigint, bVq: bigint, bVt: bigint, num: bigint, den: bigint): boolean {
  // Is price(a) >= (num/den) * price(b)? Cross-multiplied, all BigInt.
  return aVq * bVt * den >= bVq * aVt * num;
}

export function validateParams(p: BotParams): void {
  const bad: string[] = [];
  if (p.stakeLamports < p.minBuyLamports) bad.push('stake below minBuy');
  if (p.probeLamports >= p.minBuyLamports) bad.push('probe must stay below minBuy so fills stay classifiable');
  if (p.minPriceUpBps >= p.maxPriceUpBps) bad.push('minPriceUp must be below maxPriceUp');
  if (p.trailArmBps >= p.takeProfitBps) bad.push('trailing must arm before take-profit');
  if (p.stopLossBps >= 10000 || p.takeProfitBps <= 0) bad.push('exit bps out of range');
  if (p.maxHoldSlots <= 0 || p.cooldownSlots < 0) bad.push('hold/cooldown out of range');
  if (p.maxMainPositions <= 0 || p.maxMainPositions > 5) bad.push('maxMainPositions out of range');
  if (p.maxDrawdownBps <= 0 || p.maxDrawdownBps >= 10000) bad.push('drawdown brake out of range');
  if (p.nearHighBps <= 0 || p.nearHighBps > 10000) bad.push('nearHigh out of range');
  if (bad.length > 0) throw new Error(`invalid BotParams: ${bad.join('; ')}`);
}

export function createStrategy(params: BotParams = DEFAULT_PARAMS) {
  validateParams(params);
  let buySeq = 0;
  let probeSeq = 0;
  let sellSeq = 0;
  const seen = new Map<Pubkey, SeenTrade[]>();
  const entered = new Map<Pubkey, number>();
  const lastExitSlot = new Map<Pubkey, number>();
  const open = new Map<Pubkey, OpenTrade>();
  const probed = new Set<Pubkey>();
  const coinsTraded = new Set<Pubkey>();
  let probesUsed = 0;
  let peakEquity = 0n;
  let firstBlockTime: number | null = null;
  let lastBlockTime: number | null = null;

  function noteBlockTime(t: number | null): void {
    if (t === null) return;
    if (firstBlockTime === null) firstBlockTime = t;
    lastBlockTime = t;
  }

  function positionValue(state: BotState, mint: Pubkey, tokens: bigint): bigint {
    const curve = state.curves.get(mint);
    if (curve === undefined) return 0n;
    const vt = curve.virtual_token_reserves;
    const vq = curve.virtual_quote_reserves;
    if (vt + tokens <= 0n || vq <= 0n) return 0n;
    const gross = (tokens * vq) / (vt + tokens);
    const net = (gross * 9875n) / 10000n;
    const fee = state.txFeeLamports();
    return net > fee ? net - fee : 0n;
  }

  function windowStats(mint: Pubkey, nowSlot: number): {
    net: bigint;
    buys: number;
    buyers: Set<Pubkey>;
    firstVq: bigint;
    firstVt: bigint;
    lastVq: bigint;
    lastVt: bigint;
    highVq: bigint;
    highVt: bigint;
    trades: number;
  } | null {
    const list = seen.get(mint);
    if (list === undefined || list.length === 0) return null;
    const from = nowSlot - params.windowSlots;
    const win = list.filter((t) => t.slot > from);
    if (win.length === 0) return null;
    let net = 0n;
    let buys = 0;
    const buyers = new Set<Pubkey>();
    for (const t of win) {
      net += t.isBuy ? t.sol : -t.sol;
      if (t.isBuy) {
        buys += 1;
        buyers.add(t.user);
      }
    }
    const first = win[0];
    const last = win[win.length - 1];
    let highVq = first.vq;
    let highVt = first.vt;
    for (const t of win) {
      if (t.vq * highVt > highVq * t.vt) {
        highVq = t.vq;
        highVt = t.vt;
      }
    }
    return { net, buys, buyers, firstVq: first.vq, firstVt: first.vt, lastVq: last.vq, lastVt: last.vt, highVq, highVt, trades: win.length };
  }

  function entryOk(state: BotState, mint: Pubkey, nowSlot: number): boolean {
    const curve = state.curves.get(mint);
    if (curve === undefined || curve.complete) return false;
    if (curve.created_slot === null) return false;
    if (nowSlot - curve.created_slot < params.minAgeSlots) return false;
    if (curve.real_quote_reserves < params.minRealSolLamports) return false;
    if (curve.real_quote_reserves > params.maxRealSolLamports) return false;
    if ((entered.get(mint) ?? 0) >= params.maxEntriesPerMint) return false;
    const lastExit = lastExitSlot.get(mint);
    if (lastExit !== undefined && nowSlot - lastExit < params.cooldownSlots) return false;
    const stats = windowStats(mint, nowSlot);
    if (stats === null) return false;
    if (stats.net < params.minNetSolLamports) return false;
    if (stats.buys < params.minBuys) return false;
    if (stats.buyers.size < params.minBuyers) return false;
    if (!priceGte(stats.lastVq, stats.lastVt, stats.firstVq, stats.firstVt, BigInt(10000 + params.minPriceUpBps), 10000n)) return false;
    if (priceGte(stats.lastVq, stats.lastVt, stats.firstVq, stats.firstVt, BigInt(10000 + params.maxPriceUpBps), 10000n)) return false;
    if (!priceGte(stats.lastVq, stats.lastVt, stats.highVq, stats.highVt, BigInt(params.nearHighBps), 10000n)) return false;
    return true;
  }

  function buySize(state: BotState, mint: Pubkey, stake: bigint): bigint | null {
    const cap = state.maxBuyLamports(mint);
    let size = stake < cap ? stake : cap;
    if (size < params.minBuyLamports) return null;
    if (size > state.freeCashLamports()) return null;
    return size;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const orders: OrderInput[] = [];
      const nowSlot = batch.slot;

      for (const e of batch.events) {
        noteBlockTime(e.block_time);
        if (e.event === 'TradeEvent') {
          const list = seen.get(e.mint) ?? [];
          list.push({
            slot: e.slot,
            isBuy: e.is_buy,
            sol: BigInt(e.sol_amount),
            user: e.user,
            vq: BigInt(e.virtual_quote_reserves),
            vt: BigInt(e.virtual_token_reserves),
          });
          const cutoff = nowSlot - params.windowSlots - 5;
          while (list.length > 0 && list[0].slot <= cutoff) list.shift();
          seen.set(e.mint, list);
        }
      }

      for (const f of batch.fills) {
        if (f.status !== 'filled') continue;
        if (f.side === 'buy') {
          coinsTraded.add(f.mint);
          entered.set(f.mint, (entered.get(f.mint) ?? 0) + 1);
          const isProbe = f.client_id.startsWith('p');
          open.set(f.mint, { entrySlot: f.slot, peakValue: 0n, armed: false, isProbe });
        } else {
          open.delete(f.mint);
          lastExitSlot.set(f.mint, f.slot);
        }
      }

      // state.pending is keyed by client_id, not mint: collect the mints
      // with an order still in flight so we never double-buy one mint
      // across the 2-slot fill latency.
      const pendingMints = new Set<Pubkey>();
      const pendingSellMints = new Set<Pubkey>();
      for (const p of state.pending.values()) {
        pendingMints.add(p.order.mint);
        if (p.order.side === 'sell') pendingSellMints.add(p.order.mint);
      }

      let equity = state.cash;
      let exposure = 0n;
      for (const [mint, holding] of state.positions) {
        const value = positionValue(state, mint, holding.token_amount);
        equity += value;
        exposure += holding.cost_lamports;
      }
      if (equity > peakEquity) peakEquity = equity;
      const drawdownBreached =
        peakEquity > 0n && equity * 10000n < peakEquity * BigInt(10000 - params.maxDrawdownBps);

      for (const [mint, holding] of state.positions) {
        const rec = open.get(mint);
        if (rec === undefined) continue;
        if (pendingSellMints.has(mint)) continue;
        const value = positionValue(state, mint, holding.token_amount);
        const cost = holding.cost_lamports;
        if (value > rec.peakValue) rec.peakValue = value;
        if (!rec.armed && value * 10000n >= cost * BigInt(10000 + params.trailArmBps)) rec.armed = true;
        let exit = false;
        if (value * 10000n >= cost * BigInt(10000 + params.takeProfitBps)) exit = true;
        if (value * 10000n <= cost * BigInt(10000 - params.stopLossBps)) exit = true;
        if (rec.armed && value * 10000n <= rec.peakValue * BigInt(10000 - params.trailDropBps)) exit = true;
        if (nowSlot - rec.entrySlot >= params.maxHoldSlots) exit = true;
        if (exit) {
          orders.push({
            side: 'sell',
            client_id: `s${++sellSeq}`,
            mint,
            token_amount: holding.token_amount,
            max_slippage_bps: params.slippageBps,
          });
        }
      }

      const soldThisBatch = new Set(orders.filter((o) => o.side === 'sell').map((o) => o.mint));
      const openMain = [...state.positions.keys()].filter(
        (m) => !soldThisBatch.has(m) && !(open.get(m)?.isProbe ?? false),
      ).length;

      if (!drawdownBreached && openMain < params.maxMainPositions && exposure < params.maxExposureLamports) {
        for (const mint of state.curves.keys()) {
          if (state.positions.has(mint)) continue;
          if (pendingMints.has(mint)) continue;
          if (openMain + orders.filter((o) => o.side === 'buy').length >= params.maxMainPositions) break;
          if (!entryOk(state, mint, nowSlot)) continue;
          const size = buySize(state, mint, params.stakeLamports);
          if (size === null) continue;
          orders.push({ side: 'buy', client_id: `m${++buySeq}`, mint, quote_lamports: size, max_slippage_bps: params.slippageBps });
        }
      }

      const paceElapsed =
        firstBlockTime !== null &&
        lastBlockTime !== null &&
        lastBlockTime - firstBlockTime > params.paceWindowSecs / 2;
      if (
        paceElapsed &&
        coinsTraded.size < params.targetCoins &&
        probesUsed < params.maxProbes &&
        !drawdownBreached
      ) {
        for (const mint of state.curves.keys()) {
          if (probesUsed >= params.maxProbes) break;
          if (coinsTraded.has(mint) || probed.has(mint)) continue;
          if (state.positions.has(mint) || pendingMints.has(mint)) continue;
          const curve = state.curves.get(mint);
          if (curve === undefined || curve.complete) continue;
          if (curve.created_slot === null || nowSlot - curve.created_slot < params.minAgeSlots) continue;
          if (curve.real_quote_reserves < params.minRealSolLamports) continue;
          if (curve.real_quote_reserves > params.maxRealSolLamports) continue;
          const size = buySize(state, mint, params.probeLamports);
          if (size === null) continue;
          probed.add(mint);
          probesUsed += 1;
          orders.push({ side: 'buy', client_id: `p${++probeSeq}`, mint, quote_lamports: size, max_slippage_bps: params.slippageBps });
        }
      }

      return orders;
    },
  };
}
