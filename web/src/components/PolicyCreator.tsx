"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CloudRain,
  Sun,
  ThermometerSun,
  MapPin,
  RefreshCw,
  CheckCircle2,
  ExternalLink,
} from "lucide-react";
import {
  DURATION_OPTIONS,
  REGION_PRESETS,
  THRESHOLD_BOUNDS,
  TriggerTypeKey,
  estimatePremiumStroops,
  formatStroops,
  parseXlmToStroops,
} from "@/lib/regions";
import { PoolState, fetchQuotePremium, purchasePolicy } from "@/lib/contract";
import { CONTRACT_ID, TOKEN_SYMBOL, getExplorerTxUrl } from "@/lib/stellar";
import type { WeatherTelemetry } from "@/app/api/weather/route";

interface PolicyCreatorProps {
  address: string | null;
  pool: PoolState | null;
  onSuccess: () => void;
  onConnectPrompt: () => void;
}

export function PolicyCreator({
  address,
  pool,
  onSuccess,
  onConnectPrompt,
}: PolicyCreatorProps) {
  const [selectedCode, setSelectedCode] = useState(REGION_PRESETS[0].code);
  const [customMode, setCustomMode] = useState(false);
  const [lat, setLat] = useState(REGION_PRESETS[0].lat);
  const [lon, setLon] = useState(REGION_PRESETS[0].lon);
  const [regionCode, setRegionCode] = useState(REGION_PRESETS[0].code);

  const [triggerType, setTriggerType] = useState<TriggerTypeKey>(
    REGION_PRESETS[0].recommendedTrigger
  );
  const [threshold, setThreshold] = useState<number>(
    REGION_PRESETS[0].defaultThreshold
  );
  const [coverageXlm, setCoverageXlm] = useState("100");
  const [durationSecs, setDurationSecs] = useState(DURATION_OPTIONS[1].seconds);

  const [weather, setWeather] = useState<WeatherTelemetry | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [createdPolicyId, setCreatedPolicyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSelectPreset = (code: string) => {
    setSelectedCode(code);
    setCustomMode(false);
    const preset = REGION_PRESETS.find((r) => r.code === code);
    if (preset) {
      setLat(preset.lat);
      setLon(preset.lon);
      setRegionCode(preset.code);
      setTriggerType(preset.recommendedTrigger);
      setThreshold(preset.defaultThreshold);
    }
  };

  const loadWeather = async (targetLat: number, targetLon: number) => {
    setWeatherLoading(true);
    setWeatherError(null);
    try {
      const res = await fetch(`/api/weather?lat=${targetLat}&lon=${targetLon}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Weather fetch failed");
      setWeather(data);
    } catch (err) {
      setWeatherError(err instanceof Error ? err.message : "Weather error");
    } finally {
      setWeatherLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadWeather(lat, lon);
    }, 0);
    return () => clearTimeout(timer);
  }, [lat, lon]);

  const coverageStroops = useMemo(() => parseXlmToStroops(coverageXlm), [coverageXlm]);
  const fallbackPremiumStroops = useMemo(
    () => estimatePremiumStroops(triggerType, threshold, coverageStroops, durationSecs),
    [triggerType, threshold, coverageStroops, durationSecs]
  );

  const [quoteResult, setQuoteResult] = useState<{ key: string; value: bigint } | null>(
    null
  );
  const bounds = THRESHOLD_BOUNDS[triggerType];
  const coordsValid =
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180;
  const thresholdValid =
    Number.isFinite(threshold) && threshold >= bounds.min && threshold <= bounds.max;
  const quoteKey = `${triggerType}:${threshold}:${coverageStroops.toString()}:${durationSecs}`;

  useEffect(() => {
    if (!CONTRACT_ID || coverageStroops <= BigInt(0) || !thresholdValid) {
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const quoted = await fetchQuotePremium(
          triggerType,
          Math.round(threshold * 100),
          coverageStroops,
          durationSecs
        );
        if (!cancelled) setQuoteResult({ key: quoteKey, value: quoted });
      } catch {
        if (!cancelled) setQuoteResult(null);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [quoteKey, triggerType, threshold, thresholdValid, coverageStroops, durationSecs]);

  const onChainPremium =
    CONTRACT_ID && coverageStroops > BigInt(0) && thresholdValid && quoteResult?.key === quoteKey
      ? quoteResult.value
      : null;
  const premiumStroops = onChainPremium ?? fallbackPremiumStroops;

  const availableCapacity = pool
    ? pool.total_liquidity - pool.locked_collateral
    : BigInt(0);
  const exceedsCapacity = pool !== null && coverageStroops > availableCapacity;

  const handlePurchase = async () => {
    if (!address) {
      onConnectPrompt();
      return;
    }
    if (!CONTRACT_ID) {
      setErrorMsg("Contract ID is not configured.");
      return;
    }
    if (!coordsValid) {
      setErrorMsg("Coordinates must be within lat [-90, 90] and lon [-180, 180].");
      return;
    }
    if (!thresholdValid) {
      setErrorMsg(
        `${triggerType} threshold must be between ${bounds.min} and ${bounds.max} ${bounds.unit}.`
      );
      return;
    }
    if (coverageStroops <= BigInt(0)) {
      setErrorMsg("Enter a valid coverage amount.");
      return;
    }
    if (exceedsCapacity) {
      setErrorMsg("Coverage exceeds available pool underwriting capacity.");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    setTxHash(null);
    setCreatedPolicyId(null);

    try {
      const sanitizedSymbol =
        regionCode
          .toUpperCase()
          .replace(/[^A-Z0-9_]/g, "")
          .slice(0, 12) || "CUSTOM";

      const res = await purchasePolicy({
        holder: address,
        regionCode: sanitizedSymbol,
        latitudeE4: Math.round(lat * 10_000),
        longitudeE4: Math.round(lon * 10_000),
        triggerType,
        thresholdScaled: Math.round(threshold * 100),
        coverageStroops,
        durationSecs,
      });

      setTxHash(res.hash);
      if (res.policyId !== undefined) {
        setCreatedPolicyId(res.policyId.toString());
      }
      onSuccess();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Transaction failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const activePreset = REGION_PRESETS.find((r) => r.code === selectedCode);

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Left: Configuration */}
      <div className="space-y-5 rounded-2xl border border-slate-800 bg-slate-900/60 p-5 lg:col-span-7">
        <div>
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              1. Coverage Region
            </label>
            <button
              type="button"
              onClick={() => setCustomMode(!customMode)}
              className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
            >
              {customMode ? "Use Region Presets" : "Custom Coordinates"}
            </button>
          </div>

          {!customMode ? (
            <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {REGION_PRESETS.map((r) => {
                const active = r.code === selectedCode;
                return (
                  <button
                    key={r.code}
                    type="button"
                    onClick={() => handleSelectPreset(r.code)}
                    className={`rounded-xl border p-2.5 text-left transition ${
                      active
                        ? "border-emerald-500/60 bg-emerald-500/10 text-white"
                        : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <div className="text-xs font-semibold">{r.name}</div>
                    <div className="text-[11px] text-slate-400">{r.country}</div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="mt-2.5 grid grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] text-slate-400">Region Code</label>
                <input
                  value={regionCode}
                  onChange={(e) => setRegionCode(e.target.value)}
                  maxLength={12}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400">Latitude (-90..90)</label>
                <input
                  type="number"
                  min="-90"
                  max="90"
                  step="0.01"
                  value={lat}
                  onChange={(e) => setLat(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400">Longitude (-180..180)</label>
                <input
                  type="number"
                  min="-180"
                  max="180"
                  step="0.01"
                  value={lon}
                  onChange={(e) => setLon(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>
          )}
          {customMode && !coordsValid && (
            <p className="mt-2 text-xs text-rose-400">
              Coordinates must be within latitude -90..90 and longitude -180..180.
            </p>
          )}
          {!customMode && activePreset && (
            <p className="mt-2 text-xs text-slate-400">{activePreset.climateNote}</p>
          )}
        </div>

        {/* Trigger Selector */}
        <div>
          <label className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            2. Parametric Trigger
          </label>
          <div className="mt-2.5 grid grid-cols-3 gap-2.5">
            {(
              [
                {
                  key: "Drought" as TriggerTypeKey,
                  label: "Drought",
                  desc: "7-day rain < threshold",
                  icon: Sun,
                },
                {
                  key: "Flood" as TriggerTypeKey,
                  label: "Flood",
                  desc: "7-day rain > threshold",
                  icon: CloudRain,
                },
                {
                  key: "Heatwave" as TriggerTypeKey,
                  label: "Heatwave",
                  desc: "Max temp > threshold",
                  icon: ThermometerSun,
                },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = triggerType === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setTriggerType(t.key);
                    setThreshold(t.key === "Drought" ? 15 : t.key === "Flood" ? 55 : 37);
                  }}
                  className={`rounded-xl border p-3 text-left transition ${
                    active
                      ? "border-emerald-500/60 bg-emerald-500/10 text-white"
                      : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 ${active ? "text-emerald-400" : "text-slate-400"}`}
                  />
                  <div className="mt-1.5 text-xs font-semibold">{t.label}</div>
                  <div className="text-[11px] text-slate-400">{t.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Threshold, Coverage & Duration */}
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="text-xs font-medium text-slate-300">
              Threshold ({bounds.unit})
            </label>
            <input
              type="number"
              min={bounds.min}
              max={bounds.max}
              step="0.5"
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
            />
            {!thresholdValid ? (
              <p className="mt-1 text-[11px] text-rose-400">
                Allowed range: {bounds.min}–{bounds.max} {bounds.unit}
              </p>
            ) : (
              <p className="mt-1 text-[11px] text-slate-400">
                {triggerType === "Drought"
                  ? `Pays out if < ${threshold} mm`
                  : triggerType === "Flood"
                  ? `Pays out if > ${threshold} mm`
                  : `Pays out if > ${threshold} °C`}
              </p>
            )}
          </div>

          <div>
            <label className="text-xs font-medium text-slate-300">
              Payout Coverage ({TOKEN_SYMBOL})
            </label>
            <input
              type="number"
              min="1"
              step="10"
              value={coverageXlm}
              onChange={(e) => setCoverageXlm(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
            />
            {exceedsCapacity && (
              <p className="mt-1 text-[11px] text-rose-400">
                Exceeds available capacity ({formatStroops(availableCapacity)} {TOKEN_SYMBOL})
              </p>
            )}
          </div>

          <div>
            <label className="text-xs font-medium text-slate-300">Coverage Window</label>
            <select
              value={durationSecs}
              onChange={(e) => setDurationSecs(Number(e.target.value))}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
            >
              {DURATION_OPTIONS.map((opt) => (
                <option key={opt.seconds} value={opt.seconds}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Right: Live Open-Meteo Telemetry + Quote & Checkout */}
      <div className="space-y-5 lg:col-span-5">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-400">
              <MapPin className="h-3.5 w-3.5" />
              Live Open-Meteo Telemetry
            </div>
            <button
              type="button"
              onClick={() => loadWeather(lat, lon)}
              disabled={weatherLoading}
              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${weatherLoading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>

          {weatherError ? (
            <p className="mt-3 text-xs text-rose-400">{weatherError}</p>
          ) : weather ? (
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-slate-950/70 p-3">
                <div className="text-[11px] text-slate-400">Current Temp</div>
                <div className="mt-1 text-lg font-semibold text-white">
                  {weather.currentTempC.toFixed(1)} °C
                </div>
              </div>
              <div className="rounded-xl bg-slate-950/70 p-3">
                <div className="text-[11px] text-slate-400">7-Day Max Temp</div>
                <div className="mt-1 text-lg font-semibold text-amber-300">
                  {weather.sevenDayMaxTempC.toFixed(1)} °C
                </div>
              </div>
              <div className="rounded-xl bg-slate-950/70 p-3">
                <div className="text-[11px] text-slate-400">Current Precip</div>
                <div className="mt-1 text-lg font-semibold text-white">
                  {weather.currentPrecipMm.toFixed(1)} mm
                </div>
              </div>
              <div className="rounded-xl bg-slate-950/70 p-3">
                <div className="text-[11px] text-slate-400">7-Day Rain Forecast</div>
                <div className="mt-1 text-lg font-semibold text-sky-300">
                  {weather.sevenDayPrecipSumMm.toFixed(1)} mm
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-3 h-28 animate-pulse rounded-xl bg-slate-800/50" />
          )}
        </div>

        {/* Quote Summary */}
        <div className="rounded-2xl border border-emerald-500/25 bg-slate-900/80 p-5">
          <h3 className="text-sm font-semibold text-white">Policy Quote Summary</h3>
          <div className="mt-3 space-y-2 text-xs">
            <div className="flex justify-between text-slate-400">
              <span>100%-Collateralized Payout</span>
              <span className="font-semibold text-white">
                {formatStroops(coverageStroops)} {TOKEN_SYMBOL}
              </span>
            </div>
            <div className="flex justify-between text-slate-400">
              <span>
                {onChainPremium !== null ? "Verified On-Chain Premium" : "Estimated Premium"}
              </span>
              <span className="font-semibold text-emerald-400">
                {formatStroops(premiumStroops)} {TOKEN_SYMBOL}
              </span>
            </div>
            <div className="flex justify-between text-slate-400">
              <span>Trigger Condition</span>
              <span className="font-medium text-slate-200">
                {triggerType}{" "}
                {triggerType === "Drought" ? `< ${threshold} mm` : `> ${threshold} ${triggerType === "Heatwave" ? "°C" : "mm"}`}
              </span>
            </div>
          </div>

          {errorMsg && (
            <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {errorMsg}
            </div>
          )}

          {txHash && (
            <div className="mt-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
              <div className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                Policy {createdPolicyId ? `#${createdPolicyId}` : ""} Minted on Soroban!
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

          <button
            type="button"
            onClick={handlePurchase}
            disabled={submitting || exceedsCapacity || !coordsValid || !thresholdValid}
            className="mt-4 w-full rounded-xl bg-emerald-500 py-3 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting
              ? "Confirming in Freighter..."
              : address
              ? `Buy Cover for ${formatStroops(premiumStroops)} ${TOKEN_SYMBOL}`
              : "Connect Freighter to Buy Cover"}
          </button>
        </div>
      </div>
    </div>
  );
}
