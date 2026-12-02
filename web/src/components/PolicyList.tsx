"use client";

import { useState } from "react";
import {
  Search,
  CloudLightning,
  CheckCircle2,
  Clock,
  XCircle,
  ExternalLink,
  ChevronDown,
} from "lucide-react";
import { OnChainPolicy, fetchPolicy, resolvePolicyViaFreighter } from "@/lib/contract";
import { formatStroops } from "@/lib/regions";
import { EXPECTED_NETWORK, TOKEN_SYMBOL, getExplorerTxUrl } from "@/lib/stellar";

interface PolicyListProps {
  address: string | null;
  policies: OnChainPolicy[];
  activePolicies: OnChainPolicy[];
  isOracle: boolean;
  loading: boolean;
  onRefresh: () => void;
}

export function PolicyList({
  address,
  policies,
  activePolicies,
  isOracle,
  loading,
  onRefresh,
}: PolicyListProps) {
  const [viewMode, setViewMode] = useState<"mine" | "active">("mine");
  const [lookupId, setLookupId] = useState("");
  const [lookedUpPolicy, setLookedUpPolicy] = useState<OnChainPolicy | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [settlingId, setSettlingId] = useState<string | null>(null);
  const [oracleResult, setOracleResult] = useState<
    Record<string, { msg: string; txHash?: string; pendingObservedValue?: number }>
  >({});
  const [demoOpenId, setDemoOpenId] = useState<string | null>(null);
  const [demoValues, setDemoValues] = useState<Record<string, string>>({});

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    setLookedUpPolicy(null);
    const idNum = Number(lookupId);
    if (!Number.isInteger(idNum) || idNum <= 0) {
      setLookupError("Enter a valid numeric Policy ID.");
      return;
    }
    try {
      const p = await fetchPolicy(idNum);
      setLookedUpPolicy(p);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : "Policy not found.");
    }
  };

  const handleSettle = async (policy: OnChainPolicy, useDemoOverride = false) => {
    const pid = policy.id.toString();
    setSettlingId(pid);
    setOracleResult((prev) => ({ ...prev, [pid]: { msg: "Querying Open-Meteo & settling..." } }));

    try {
      const overrideVal =
        useDemoOverride && demoValues[pid] !== undefined && demoValues[pid] !== ""
          ? Number(demoValues[pid])
          : undefined;

      const res = await fetch("/api/oracle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          policyId: Number(policy.id),
          demoOverrideValue: overrideVal,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Oracle settlement failed.");
      }

      setOracleResult((prev) => ({
        ...prev,
        [pid]: {
          msg: data.submitted
            ? `Settled as ${data.status} (observed: ${data.humanValue} via ${data.source})`
            : data.message,
          txHash: data.txHash,
          pendingObservedValue:
            !data.submitted && typeof data.observedValue === "number"
              ? data.observedValue
              : undefined,
        },
      }));
      if (data.submitted) {
        onRefresh();
      }
    } catch (err) {
      setOracleResult((prev) => ({
        ...prev,
        [pid]: {
          msg: err instanceof Error ? err.message : "Settlement error.",
        },
      }));
    } finally {
      setSettlingId(null);
    }
  };

  const handleFreighterSettle = async (policy: OnChainPolicy, observedValue: number) => {
    if (!address) return;
    const pid = policy.id.toString();
    setSettlingId(pid);
    try {
      const res = await resolvePolicyViaFreighter(address, policy.id, observedValue);
      setOracleResult((prev) => ({
        ...prev,
        [pid]: {
          msg: `Settled on-chain via Freighter (observed: ${(observedValue / 100).toFixed(2)})`,
          txHash: res.hash,
        },
      }));
      onRefresh();
    } catch (err) {
      setOracleResult((prev) => ({
        ...prev,
        [pid]: {
          msg: err instanceof Error ? err.message : "Freighter settlement failed.",
          pendingObservedValue: observedValue,
        },
      }));
    } finally {
      setSettlingId(null);
    }
  };

  const baseList = viewMode === "active" ? activePolicies : policies;
  const displayedPolicies = lookedUpPolicy
    ? [lookedUpPolicy, ...baseList.filter((p) => p.id !== lookedUpPolicy.id)]
    : baseList;

  return (
    <div className="space-y-5">
      {/* View toggle + Lookup bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900 p-1">
          <button
            type="button"
            onClick={() => setViewMode("mine")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              viewMode === "mine"
                ? "bg-slate-800 text-white"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            My Policies ({policies.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode("active")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              viewMode === "active"
                ? "bg-slate-800 text-white"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Active Pool Policies ({activePolicies.length})
          </button>
        </div>
      </div>

      <form
        onSubmit={handleLookup}
        className="flex flex-col gap-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:flex-row sm:items-center"
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="number"
            min="1"
            placeholder="Lookup any Policy ID (e.g. 1)..."
            value={lookupId}
            onChange={(e) => setLookupId(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-9 pr-3 text-sm text-white focus:border-emerald-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700"
        >
          Find Policy
        </button>
      </form>

      {lookupError && <p className="text-xs text-rose-400">{lookupError}</p>}

      {viewMode === "mine" && !address && displayedPolicies.length === 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400">
          Connect your Freighter wallet to view your policies, switch to{" "}
          <strong>Active Pool Policies</strong>, or look up any Policy ID above.
        </div>
      )}

      {loading && displayedPolicies.length === 0 && (
        <div className="h-32 animate-pulse rounded-2xl bg-slate-900/60" />
      )}

      {(viewMode === "active" || address) && !loading && displayedPolicies.length === 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400">
          {viewMode === "active"
            ? "No active policies in the underwriting pool right now."
            : "No policies found for this wallet yet. Switch to Buy Cover to mint your first parametric policy."}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {displayedPolicies.map((p) => {
          const pid = p.id.toString();
          const unit = p.trigger_type === "Heatwave" ? "°C" : "mm";
          const thresholdHuman = (Number(p.threshold) / 100).toFixed(2);
          const observedHuman =
            p.observed_value !== null ? (Number(p.observed_value) / 100).toFixed(2) : null;
          const endDate = new Date(Number(p.end_ts) * 1000);
          const isExpiredTime = Date.now() >= endDate.getTime();
          const statusRes = oracleResult[pid];

          return (
            <div
              key={pid}
              className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/70 p-5"
            >
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-slate-800 px-2 py-0.5 text-xs font-mono text-slate-300">
                      #{pid}
                    </span>
                    <span className="text-sm font-semibold text-white">
                      {p.region_code} · {p.trigger_type}
                    </span>
                  </div>

                  {p.status === "Active" && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-300">
                      <Clock className="h-3 w-3" /> Active
                    </span>
                  )}
                  {p.status === "PaidOut" && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" /> Paid Out
                    </span>
                  )}
                  {p.status === "ExpiredNoClaim" && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-700/60 px-2.5 py-0.5 text-xs font-medium text-slate-300">
                      <XCircle className="h-3 w-3" /> Expired (No Claim)
                    </span>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl bg-slate-950/60 p-3">
                    <div className="text-slate-400">Coverage Payout</div>
                    <div className="mt-1 font-semibold text-white">
                      {formatStroops(p.payout)} {TOKEN_SYMBOL}
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-950/60 p-3">
                    <div className="text-slate-400">Trigger Threshold</div>
                    <div className="mt-1 font-semibold text-white">
                      {p.trigger_type === "Drought" ? "<" : ">"} {thresholdHuman} {unit}
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-950/60 p-3">
                    <div className="text-slate-400">Window Ends</div>
                    <div className="mt-1 font-medium text-slate-200">
                      {endDate.toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-950/60 p-3">
                    <div className="text-slate-400">Observed Value</div>
                    <div className="mt-1 font-semibold text-sky-300">
                      {observedHuman !== null ? `${observedHuman} ${unit}` : "Pending Oracle"}
                    </div>
                  </div>
                </div>
              </div>

              {p.status === "Active" && (
                <div className="mt-4 space-y-2.5 border-t border-slate-800 pt-4">
                  <button
                    type="button"
                    disabled={settlingId === pid}
                    onClick={() => handleSettle(p, false)}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
                  >
                    <CloudLightning className="h-4 w-4" />
                    {settlingId === pid
                      ? "Settling on Soroban..."
                      : "Fetch Live Weather & Settle"}
                  </button>

                  {!isExpiredTime && p.trigger_type === "Drought" && (
                    <p className="text-[11px] text-slate-400">
                      Note: Drought policies can only settle after the coverage window ends.
                    </p>
                  )}

                  {/* Collapsible Testnet Demo Override */}
                  {EXPECTED_NETWORK === "TESTNET" && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setDemoOpenId(demoOpenId === pid ? null : pid)}
                        className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200"
                      >
                        <ChevronDown
                          className={`h-3 w-3 transition ${demoOpenId === pid ? "rotate-180" : ""}`}
                        />
                        Testnet Demo Oracle Override
                      </button>
                      {demoOpenId === pid && (
                        <div className="mt-2 flex gap-2">
                          <input
                            type="number"
                            step="0.1"
                            placeholder={`Simulated ${unit} (e.g. ${
                              p.trigger_type === "Drought" ? "2.5" : "85"
                            })`}
                            value={demoValues[pid] ?? ""}
                            onChange={(e) =>
                              setDemoValues((prev) => ({ ...prev, [pid]: e.target.value }))
                            }
                            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white focus:border-amber-500 focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={settlingId === pid}
                            onClick={() => handleSettle(p, true)}
                            className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                          >
                            Simulate
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {statusRes && (
                <div className="mt-3 space-y-2 rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 text-xs text-slate-200">
                  <div>{statusRes.msg}</div>
                  {statusRes.pendingObservedValue !== undefined && address && (
                    <button
                      type="button"
                      disabled={settlingId === pid}
                      onClick={() =>
                        handleFreighterSettle(p, statusRes.pendingObservedValue!)
                      }
                      className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                    >
                      {isOracle
                        ? "Sign & Settle via Freighter (Oracle)"
                        : "Submit via Freighter"}
                    </button>
                  )}
                  {statusRes.txHash && (
                    <a
                      href={getExplorerTxUrl(statusRes.txHash)}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-flex items-center gap-1 text-emerald-400 underline"
                    >
                      View Settlement Tx <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
