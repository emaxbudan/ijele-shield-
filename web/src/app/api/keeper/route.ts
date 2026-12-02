import { NextRequest, NextResponse } from "next/server";
import { fetchHistoricalWeather } from "../weather/route";
import {
  ORACLE_SECRET_KEY,
  SERVER_CONTRACT_ID,
  fetchActivePoliciesOnServer,
  submitResolvePolicyOnServer,
} from "@/lib/server-oracle";

async function runKeeper(req: NextRequest) {
  const configuredKey = process.env.KEEPER_API_KEY;
  if (configuredKey) {
    const authHeader = req.headers.get("authorization") || "";
    if (authHeader !== `Bearer ${configuredKey}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  if (!ORACLE_SECRET_KEY || !SERVER_CONTRACT_ID) {
    return NextResponse.json(
      { error: "ORACLE_SECRET_KEY and NEXT_PUBLIC_CONTRACT_ID must be configured." },
      { status: 503 }
    );
  }

  try {
    const activePolicies = await fetchActivePoliciesOnServer(1, 50);
    const nowSecs = Math.floor(Date.now() / 1000);

    const settled: { policyId: number; status: string; txHash: string; observedValue: number }[] = [];
    const skipped: { policyId: number; reason: string }[] = [];
    const errors: { policyId: number; error: string }[] = [];

    for (const policy of activePolicies) {
      if (nowSecs < policy.start_ts) {
        skipped.push({ policyId: policy.id, reason: "window_not_started" });
        continue;
      }

      try {
        const weather = await fetchHistoricalWeather(
          policy.latitude_e4 / 10_000,
          policy.longitude_e4 / 10_000,
          policy.start_ts,
          policy.end_ts
        );
        const humanValue =
          policy.trigger_type === "Heatwave"
            ? weather.maxTempC
            : weather.precipSumMm;
        const observedValue = Math.round(humanValue * 100);

        const isWindowEnded = nowSecs >= policy.end_ts;
        const isBreach =
          policy.trigger_type !== "Drought" && observedValue > policy.threshold;

        if (policy.trigger_type === "Drought" && !isWindowEnded) {
          skipped.push({ policyId: policy.id, reason: "drought_window_active" });
          continue;
        }
        if (!isBreach && !isWindowEnded) {
          skipped.push({ policyId: policy.id, reason: "no_breach_window_active" });
          continue;
        }

        const res = await submitResolvePolicyOnServer(policy.id, observedValue);
        settled.push({
          policyId: policy.id,
          status: res.status,
          txHash: res.txHash,
          observedValue,
        });
      } catch (err) {
        errors.push({
          policyId: policy.id,
          error: err instanceof Error ? err.message : "Settlement failed",
        });
      }
    }

    return NextResponse.json({
      checked: activePolicies.length,
      settled,
      skipped,
      errors,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Keeper run failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  return runKeeper(req);
}

export async function POST(req: NextRequest) {
  return runKeeper(req);
}
