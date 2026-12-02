import { NextRequest, NextResponse } from "next/server";
import { fetchHistoricalWeather } from "../weather/route";
import {
  ORACLE_SECRET_KEY,
  SERVER_CONTRACT_ID,
  fetchPolicyOnServer,
  submitResolvePolicyOnServer,
} from "@/lib/server-oracle";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const policyId = Number(body.policyId);
    const demoOverride =
      body.demoOverrideValue !== undefined && body.demoOverrideValue !== null
        ? Number(body.demoOverrideValue)
        : null;

    if (!Number.isInteger(policyId) || policyId <= 0) {
      return NextResponse.json({ error: "Invalid policyId" }, { status: 400 });
    }
    if (!SERVER_CONTRACT_ID) {
      return NextResponse.json(
        { error: "Contract ID is not configured on the server." },
        { status: 503 }
      );
    }

    // Read authoritative policy parameters from Soroban (never trust client lat/lon/triggerType)
    const policy = await fetchPolicyOnServer(policyId);
    if (policy.status !== "Active") {
      return NextResponse.json(
        { error: `Policy #${policyId} is already ${policy.status}.` },
        { status: 400 }
      );
    }

    const nowSecs = Math.floor(Date.now() / 1000);
    if (nowSecs < policy.start_ts) {
      return NextResponse.json(
        { error: `Policy #${policyId} observation window has not started yet.` },
        { status: 400 }
      );
    }

    let humanValue: number;
    let source: "open-meteo-observed" | "testnet-demo-override";

    if (demoOverride !== null && Number.isFinite(demoOverride)) {
      const allowDemo =
        process.env.ALLOW_DEMO_ORACLE === "true" &&
        process.env.NEXT_PUBLIC_STELLAR_NETWORK !== "PUBLIC";
      if (!allowDemo) {
        return NextResponse.json(
          { error: "Demo oracle overrides are disabled in this environment." },
          { status: 403 }
        );
      }
      humanValue = demoOverride;
      source = "testnet-demo-override";
    } else {
      const weather = await fetchHistoricalWeather(
        policy.latitude_e4 / 10_000,
        policy.longitude_e4 / 10_000,
        policy.start_ts,
        policy.end_ts
      );
      humanValue =
        policy.trigger_type === "Heatwave"
          ? weather.maxTempC
          : weather.precipSumMm;
      source = "open-meteo-observed";
    }

    const observedValue = Math.round(humanValue * 100);

    if (!ORACLE_SECRET_KEY) {
      return NextResponse.json({
        submitted: false,
        canSubmitViaFreighter: true,
        observedValue,
        humanValue,
        source,
        message:
          "Server ORACLE_SECRET_KEY is not configured; sign & submit via Freighter as the authorized oracle address.",
      });
    }

    const { txHash, status } = await submitResolvePolicyOnServer(
      policyId,
      observedValue
    );

    return NextResponse.json({
      submitted: true,
      txHash,
      status,
      observedValue,
      humanValue,
      source,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Oracle settlement failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
