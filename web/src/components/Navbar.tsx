"use client";

import { ShieldCheck, Wallet, ExternalLink, Droplets } from "lucide-react";
import {
  TOKEN_SYMBOL,
  CONTRACT_ID,
  EXPECTED_NETWORK,
  getExplorerContractUrl,
} from "@/lib/stellar";
import { formatStroops } from "@/lib/regions";

interface NavbarProps {
  address: string | null;
  balanceStroops: bigint | null;
  connecting: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
}

export function Navbar({
  address,
  balanceStroops,
  connecting,
  onConnect,
  onDisconnect,
}: NavbarProps) {
  const shortAddr = address
    ? `${address.slice(0, 6)}...${address.slice(-4)}`
    : null;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-base font-semibold tracking-tight text-white">
                Ijele Shield
              </span>
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 ring-1 ring-amber-500/30">
                {EXPECTED_NETWORK === "PUBLIC" ? "Mainnet" : "Testnet"}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Parametric Weather &amp; Crop Micro-Insurance on Soroban
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {CONTRACT_ID && (
            <a
              href={getExplorerContractUrl(CONTRACT_ID)}
              target="_blank"
              rel="noreferrer"
              className="hidden items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-white sm:inline-flex"
            >
              Contract
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}

          {address && EXPECTED_NETWORK === "TESTNET" && (
            <a
              href={`https://friendbot.stellar.org/?addr=${address}`}
              target="_blank"
              rel="noreferrer"
              title="Fund Testnet XLM via Friendbot"
              className="hidden items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs font-medium text-sky-300 transition hover:bg-sky-500/20 sm:inline-flex"
            >
              <Droplets className="h-3.5 w-3.5" />
              Friendbot
            </a>
          )}

          {address ? (
            <div className="flex items-center gap-2">
              {balanceStroops !== null && (
                <div className="hidden rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 md:block">
                  {formatStroops(balanceStroops)} {TOKEN_SYMBOL}
                </div>
              )}
              <button
                onClick={onDisconnect}
                className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
              >
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                {shortAddr}
              </button>
            </div>
          ) : (
            <button
              onClick={onConnect}
              disabled={connecting}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60"
            >
              <Wallet className="h-4 w-4" />
              {connecting ? "Connecting..." : "Connect Freighter"}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
