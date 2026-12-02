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
  EXPECTED_NETWORK,
  checkFreighterSession,
  connectFreighter,
} from "@/lib/stellar";
import {
  ContractConfig,
  OnChainPolicy,
  PoolState,
  fetchActivePolicies,
  fetchContractConfig,
  fetchLpShares,
  fetchPoolState,
  fetchTokenBalance,
  fetchUserPolicies,
} from "@/lib/contract";

type Tab = "buy" | "pool" | "policies";

export default function HomePage() {
  const [tab, setTab] = useState<Tab>("buy");
  const [address, setAddress] = useState<string | null>(null);
  const [walletNetwork, setWalletNetwork] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [chainError, setChainError] = useState<string | null>(null);

  const [pool, setPool] = useState<PoolState | null>(null);
  const [contractConfig, setContractConfig] = useState<ContractConfig | null>(null);
  const [userShares, setUserShares] = useState<bigint>(BigInt(0));
  const [balanceStroops, setBalanceStroops] = useState<bigint | null>(null);
  const [policies, setPolicies] = useState<OnChainPolicy[]>([]);
  const [activePolicies, setActivePolicies] = useState<OnChainPolicy[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  const refreshChainData = useCallback(async (activeAddress: string | null) => {
    if (!CONTRACT_ID) return;
    setLoadingData(true);
    setChainError(null);
    try {
      const [poolData, configData, activeList] = await Promise.all([
        fetchPoolState(),
        fetchContractConfig(),
        fetchActivePolicies(1, 20),
      ]);
      setPool(poolData);
      setContractConfig(configData);
      setActivePolicies(activeList);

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
    } catch (err) {
      setChainError(
        err instanceof Error ? err.message : "Failed to sync data from Soroban RPC."
      );
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    checkFreighterSession().then(({ address: addr, network }) => {
      if (addr) setAddress(addr);
      setWalletNetwork(network);
      refreshChainData(addr);
    });
  }, [refreshChainData]);

  useEffect(() => {
    const onFocus = async () => {
      const { address: addr, network } = await checkFreighterSession();
      setWalletNetwork(network);
      if (addr !== address) {
        setAddress(addr);
        refreshChainData(addr);
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [address, refreshChainData]);

  const handleConnect = async () => {
    setConnecting(true);
    setWalletError(null);
    try {
      const { address: addr, network } = await connectFreighter();
      setAddress(addr);
      setWalletNetwork(network || null);
      await refreshChainData(addr);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Failed to connect Freighter.");
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = () => {
    setAddress(null);
    setWalletNetwork(null);
    setUserShares(BigInt(0));
    setBalanceStroops(null);
    setPolicies([]);
  };

  const networkMismatch =
    address !== null &&
    walletNetwork !== null &&
    walletNetwork.toUpperCase() !== EXPECTED_NETWORK;
  const isOracle =
    address !== null &&
    contractConfig !== null &&
    contractConfig.oracle === address;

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

        {networkMismatch && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            Freighter is connected to <strong>{walletNetwork}</strong>, but this app is
            configured for <strong>{EXPECTED_NETWORK}</strong>. Switch networks in
            Freighter to sign transactions.
          </div>
        )}

        {contractConfig?.paused && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            Protocol deposits and new policy purchases are currently paused by the admin.
            Withdrawals and policy settlements remain active.
          </div>
        )}

        {chainError && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
            <span>Soroban RPC Error: {chainError}</span>
            <button
              type="button"
              onClick={() => refreshChainData(address)}
              className="rounded-lg border border-rose-500/40 px-2.5 py-1 font-semibold hover:bg-rose-500/20"
            >
              Retry
            </button>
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
            activePolicies={activePolicies}
            isOracle={isOracle}
            loading={loadingData}
            onRefresh={() => refreshChainData(address)}
          />
        )}
      </main>
    </div>
  );
}
