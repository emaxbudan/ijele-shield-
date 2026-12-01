"use client";

import { AlertTriangle, Coins, Lock, Shield, TrendingUp, Activity } from "lucide-react";
import { PoolState } from "@/lib/contract";
import { formatStroops } from "@/lib/regions";
import { CONTRACT_ID, TOKEN_SYMBOL } from "@/lib/stellar";

interface StatsStripProps {
  pool: PoolState | null;
  loading: boolean;
}

export function StatsStrip({ pool, loading }: StatsStripProps) {
  if (!CONTRACT_ID) {
    return (
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div>
            <p className="font-semibold text-amber-100">
              Soroban Contract Not Configured Yet
            </p>
            <p className="mt-1 text-xs text-amber-200/80">
              Run <code className="rounded bg-slate-900 px-1.5 py-0.5">./scripts/deploy-testnet.sh</code> from
              the repo root to deploy to Stellar Testnet, seed 2,000 XLM liquidity, and populate{" "}
              <code className="rounded bg-slate-900 px-1.5 py-0.5">web/.env.local</code>.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const available = pool ? pool.total_liquidity - pool.locked_collateral : BigInt(0);

  const cards = [
    {
      label: "Pool TVL",
      value: pool ? `${formatStroops(pool.total_liquidity)} ${TOKEN_SYMBOL}` : "—",
      icon: Coins,
      accent: "text-emerald-400",
    },
    {
      label: "Available Capacity",
      value: pool ? `${formatStroops(available)} ${TOKEN_SYMBOL}` : "—",
      icon: TrendingUp,
      accent: "text-sky-400",
    },
    {
      label: "Locked Collateral",
      value: pool ? `${formatStroops(pool.locked_collateral)} ${TOKEN_SYMBOL}` : "—",
      icon: Lock,
      accent: "text-amber-400",
    },
    {
      label: "Active Policies",
      value: pool ? String(pool.active_policies) : "—",
      icon: Shield,
      accent: "text-violet-400",
    },
    {
      label: "Total Auto-Payouts",
      value: pool ? `${formatStroops(pool.total_payouts)} ${TOKEN_SYMBOL}` : "—",
      icon: Activity,
      accent: "text-rose-400",
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div
            key={card.label}
            className="rounded-xl border border-slate-800/90 bg-slate-900/60 p-4"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-400">{card.label}</span>
              <Icon className={`h-4 w-4 ${card.accent}`} />
            </div>
            <div className="mt-2 text-lg font-semibold tracking-tight text-white">
              {loading && !pool ? (
                <span className="inline-block h-5 w-24 animate-pulse rounded bg-slate-800" />
              ) : (
                card.value
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
