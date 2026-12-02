"use client";

import { useState } from "react";
import { PiggyBank, ArrowDownToLine, ArrowUpFromLine, CheckCircle2, ExternalLink } from "lucide-react";
import { PoolState, depositLiquidity, withdrawLiquidity } from "@/lib/contract";
import { formatStroops, parseXlmToStroops, stroopsToDecimalString } from "@/lib/regions";
import { CONTRACT_ID, TOKEN_SYMBOL, getExplorerTxUrl } from "@/lib/stellar";

interface LiquidityPoolProps {
  address: string | null;
  pool: PoolState | null;
  userShares: bigint;
  onSuccess: () => void;
  onConnectPrompt: () => void;
}

export function LiquidityPool({
  address,
  pool,
  userShares,
  onSuccess,
  onConnectPrompt,
}: LiquidityPoolProps) {
  const [depositAmount, setDepositAmount] = useState("250");
  const [withdrawShares, setWithdrawShares] = useState("100");
  const [busy, setBusy] = useState(false);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const totalLiquidity = pool?.total_liquidity ?? BigInt(0);
  const locked = pool?.locked_collateral ?? BigInt(0);
  const totalShares = pool?.total_shares ?? BigInt(0);
  const available = totalLiquidity - locked;

  const utilizationPct =
    totalLiquidity > BigInt(0)
      ? Number((locked * BigInt(10_000)) / totalLiquidity) / 100
      : 0;

  const userRedeemableStroops =
    totalShares > BigInt(0) ? (userShares * totalLiquidity) / totalShares : BigInt(0);

  const sharePrice =
    totalShares > BigInt(0)
      ? Number((totalLiquidity * BigInt(10_000)) / totalShares) / 10_000
      : 1;

  const handleDeposit = async () => {
    if (!address) return onConnectPrompt();
    if (!CONTRACT_ID) return setErrorMsg("Contract ID is not configured.");
    const stroops = parseXlmToStroops(depositAmount);
    if (stroops <= BigInt(0)) return setErrorMsg("Enter a valid deposit amount.");

    setBusy(true);
    setErrorMsg(null);
    setTxHash(null);
    try {
      const res = await depositLiquidity(address, stroops);
      setTxHash(res.hash);
      onSuccess();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Deposit failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleWithdraw = async () => {
    if (!address) return onConnectPrompt();
    if (!CONTRACT_ID) return setErrorMsg("Contract ID is not configured.");
    const shares = parseXlmToStroops(withdrawShares);
    if (shares <= BigInt(0)) return setErrorMsg("Enter a valid share amount.");
    if (shares > userShares) return setErrorMsg("Insufficient LP shares.");

    setBusy(true);
    setErrorMsg(null);
    setTxHash(null);
    try {
      const res = await withdrawLiquidity(address, shares);
      setTxHash(res.hash);
      onSuccess();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Withdrawal failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Pool Overview */}
      <div className="grid gap-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-5 sm:grid-cols-3">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <PiggyBank className="h-4 w-4 text-emerald-400" />
            Pool Utilization
          </div>
          <div className="mt-2 text-2xl font-semibold text-white">
            {utilizationPct.toFixed(1)}%
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all"
              style={{ width: `${Math.min(100, utilizationPct)}%` }}
            />
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">
            {formatStroops(available)} {TOKEN_SYMBOL} unlocked &amp; withdrawable
          </p>
        </div>

        <div>
          <div className="text-xs text-slate-400">LP Share Value</div>
          <div className="mt-2 text-2xl font-semibold text-white">
            {sharePrice.toFixed(4)} {TOKEN_SYMBOL}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">
            Accrues from {formatStroops(pool?.total_premiums ?? BigInt(0))}{" "}
            {TOKEN_SYMBOL} total premiums ({formatStroops(pool?.pending_premiums ?? BigInt(0))}{" "}
            pending resolution)
          </p>
        </div>

        <div>
          <div className="text-xs text-slate-400">Your LP Position</div>
          <div className="mt-2 text-2xl font-semibold text-emerald-400">
            {formatStroops(userRedeemableStroops)} {TOKEN_SYMBOL}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">
            {formatStroops(userShares)} LP shares held
          </p>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}

      {txHash && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
          <div className="flex items-center gap-1.5 font-semibold">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            Liquidity transaction confirmed!
          </div>
          <a
            href={getExplorerTxUrl(txHash)}
            target="_blank"
            rel="noreferrer"
            className="mt-1 inline-flex items-center gap-1 text-emerald-300 underline"
          >
            View on Stellar Expert <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}

      {/* Deposit / Withdraw Forms */}
      <div className="grid gap-6 md:grid-cols-2">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <ArrowDownToLine className="h-4 w-4 text-emerald-400" />
            Underwrite &amp; Earn Premiums
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Deposit {TOKEN_SYMBOL} to back parametric weather policies and earn premiums on
            unclaimed expiries.
          </p>
          <div className="mt-4">
            <label className="text-xs text-slate-300">Amount ({TOKEN_SYMBOL})</label>
            <input
              type="number"
              min="1"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={handleDeposit}
            disabled={busy}
            className="mt-4 w-full rounded-xl bg-emerald-500 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            {busy ? "Processing..." : address ? "Deposit Liquidity" : "Connect Freighter"}
          </button>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <ArrowUpFromLine className="h-4 w-4 text-sky-400" />
            Withdraw Unlocked Liquidity
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Burn LP shares to redeem your proportional share of unlocked pool liquidity.
          </p>
          <div className="mt-4">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-300">LP Shares to Burn</label>
              {userShares > BigInt(0) && (
                <button
                  type="button"
                  onClick={() => setWithdrawShares(stroopsToDecimalString(userShares))}
                  className="text-xs text-sky-400 hover:underline"
                >
                  Max
                </button>
              )}
            </div>
            <input
              type="number"
              min="0.0000001"
              step="any"
              value={withdrawShares}
              onChange={(e) => setWithdrawShares(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white focus:border-sky-500 focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={handleWithdraw}
            disabled={busy}
            className="mt-4 w-full rounded-xl border border-sky-500/40 bg-sky-500/15 py-2.5 text-sm font-semibold text-sky-300 transition hover:bg-sky-500/25 disabled:opacity-50"
          >
            {busy ? "Processing..." : address ? "Withdraw Liquidity" : "Connect Freighter"}
          </button>
        </div>
      </div>
    </div>
  );
}
