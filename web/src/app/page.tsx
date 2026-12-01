"use client";

import { useCallback, useEffect, useState } from "react";
import { ShieldPlus, PiggyBank, FileCheck2, RefreshCw } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { StatsStrip } from "@/components/StatsStrip";
import { PolicyCreator } from "@/components/PolicyCreator";
import { LiquidityPool } from "@/components/LiquidityPool";
import { PolicyList } from "@/components/PolicyList";
import {
  CONTRACT_ID,
  checkFreighterAddress,
  connectFreighter,
} from "@/lib/stellar";
import {
  OnChainPolicy,
  PoolState,
  fetchLpShares,
  fetchPoolState,
  fetchTokenBalance,
  fetchUserPolicies,
} from "@/lib/contract";

type Tab = "buy" | "pool" | "policies";

export default function HomePage() {
  const [tab, setTab] = useState<Tab>("buy");
  const [address, setAddress] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);

  const [pool, setPool] = useState<PoolState | null>(null);
  const [userShares, setUserShares] = useState<bigint>(BigInt(0));
  const [balanceStroops, setBalanceStroops] = useState<bigint | null>(null);
  const [policies, setPolicies] = useState<OnChainPolicy[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  const refreshChainData = useCallback(async (activeAddress: string | null) => {
    if (!CONTRACT_ID) return;
    setLoadingData(true);
    try {
      const poolData = await fetchPoolState();
      setPool(poolData);

      if (activeAddress) {
        const [shares, bal, userPols] = await Promise.all([
          fetchLpShares(activeAddress),
          fetchTokenBalance(activeAddress),
          fetchUserPolicies(activeAddress),
        ]);
        setUserShares(shares);
        setBalanceStroops(bal);
        setPolicies(userPols);
      } else {
        setUserShares(BigInt(0));
        setBalanceStroops(null);
        setPolicies([]);
      }
    } catch {
      // Keep previous state on transient RPC error
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    checkFreighterAddress().then((addr) => {
      if (addr) setAddress(addr);
      refreshChainData(addr);
    });
  }, [refreshChainData]);

  const handleConnect = async () => {
    setConnecting(true);
    setWalletError(null);
    try {
      const { address: addr } = await connectFreighter();
      setAddress(addr);
      await refreshChainData(addr);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Failed to connect Freighter.");
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = () => {
    setAddress(null);
    setUserShares(BigInt(0));
    setBalanceStroops(null);
    setPolicies([]);
  };

  const tabs: { id: Tab; label: string; icon: typeof ShieldPlus }[] = [
    { id: "buy", label: "Buy Cover", icon: ShieldPlus },
    { id: "pool", label: "Liquidity Pool", icon: PiggyBank },
    { id: "policies", label: `My Policies${policies.length ? ` (${policies.length})` : ""}`, icon: FileCheck2 },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <Navbar
        address={address}
        balanceStroops={balanceStroops}
        connecting={connecting}
        onConnect={handleConnect}
        onDisconnect={handleDisconnect}
      />

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        {walletError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
            {walletError}
          </div>
        )}

        <StatsStrip pool={pool} loading={loadingData} />

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="flex gap-2">
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
                    active
                      ? "bg-emerald-500 text-slate-950"
                      : "bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {CONTRACT_ID && (
            <button
              type="button"
              onClick={() => refreshChainData(address)}
              disabled={loadingData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingData ? "animate-spin" : ""}`} />
              Sync Chain
            </button>
          )}
        </div>

        {tab === "buy" && (
          <PolicyCreator
            address={address}
            pool={pool}
            onSuccess={() => refreshChainData(address)}
            onConnectPrompt={handleConnect}
          />
        )}

        {tab === "pool" && (
          <LiquidityPool
            address={address}
            pool={pool}
            userShares={userShares}
            onSuccess={() => refreshChainData(address)}
            onConnectPrompt={handleConnect}
          />
        )}

        {tab === "policies" && (
          <PolicyList
            address={address}
            policies={policies}
            loading={loadingData}
            onRefresh={() => refreshChainData(address)}
          />
        )}
      </main>
    </div>
  );
}
