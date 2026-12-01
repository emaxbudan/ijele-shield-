import { NextRequest, NextResponse } from "next/server";
import {
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc as SorobanRpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { fetchOpenMeteo } from "../weather/route";

const RPC_URL =
  process.env.NEXT_PUBLIC_SOROBAN_RPC_URL || "https://soroban-testnet.stellar.org";
const NETWORK_PASSPHRASE =
  process.env.NEXT_PUBLIC_STELLAR_NETWORK === "PUBLIC"
    ? Networks.PUBLIC
    : Networks.TESTNET;
const CONTRACT_ID = process.env.NEXT_PUBLIC_CONTRACT_ID || "";
const ORACLE_SECRET_KEY = process.env.ORACLE_SECRET_KEY || "";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const policyId = Number(body.policyId);
    const lat = Number(body.lat);
    const lon = Number(body.lon);
    const triggerType = String(body.triggerType || "");
    const demoOverride =
      body.demoOverrideValue !== undefined && body.demoOverrideValue !== null
        ? Number(body.demoOverrideValue)
        : null;

    if (!Number.isInteger(policyId) || policyId <= 0) {
      return NextResponse.json({ error: "Invalid policyId" }, { status: 400 });
    }
    if (!["Drought", "Flood", "Heatwave"].includes(triggerType)) {
      return NextResponse.json({ error: "Invalid triggerType" }, { status: 400 });
    }

    let humanValue: number;
    let source: "open-meteo" | "testnet-demo-override";

    if (demoOverride !== null && Number.isFinite(demoOverride)) {
      humanValue = demoOverride;
      source = "testnet-demo-override";
    } else {
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        return NextResponse.json({ error: "Invalid lat/lon" }, { status: 400 });
      }
      const weather = await fetchOpenMeteo(lat, lon);
      humanValue =
        triggerType === "Heatwave"
          ? weather.sevenDayMaxTempC
          : weather.sevenDayPrecipSumMm;
      source = "open-meteo";
    }

    const observedValue = Math.round(humanValue * 100);

    if (!ORACLE_SECRET_KEY || !CONTRACT_ID) {
      return NextResponse.json({
        submitted: false,
        observedValue,
        humanValue,
        source,
        message:
          "Server ORACLE_SECRET_KEY is not configured; use Freighter as the oracle address to submit on-chain.",
      });
    }

    const oracleKeypair = Keypair.fromSecret(ORACLE_SECRET_KEY);
    const server = new SorobanRpc.Server(RPC_URL);
    const account = await server.getAccount(oracleKeypair.publicKey());
    const contract = new Contract(CONTRACT_ID);

    const tx = new TransactionBuilder(account, {
      fee: "10000",
      networkPassphrase,
    })
      .addOperation(
        contract.call(
          "resolve_policy",
          nativeToScVal(BigInt(policyId), { type: "u64" }),
          nativeToScVal(BigInt(observedValue), { type: "i64" })
        )
      )
      .setTimeout(60)
      .build();

    const prepared = await server.prepareTransaction(tx);
    prepared.sign(oracleKeypair);

    const sendRes = await server.sendTransaction(prepared);
    if (sendRes.status === "ERROR") {
      return NextResponse.json(
        { error: "Soroban RPC rejected the oracle settlement transaction." },
        { status: 500 }
      );
    }

    const hash = sendRes.hash;
    for (let i = 0; i < 30; i++) {
      const statusRes = await server.getTransaction(hash);
      if (statusRes.status === "SUCCESS") {
        const rawStatus = statusRes.returnValue
          ? scValToNative(statusRes.returnValue)
          : "Resolved";
        const status = Array.isArray(rawStatus) ? String(rawStatus[0]) : String(rawStatus);
        return NextResponse.json({
          submitted: true,
          txHash: hash,
          status,
          observedValue,
          humanValue,
          source,
        });
      }
      if (statusRes.status === "FAILED") {
        return NextResponse.json(
          { error: `Transaction ${hash} failed on-chain (policy window may still be active).` },
          { status: 400 }
        );
      }
      await new Promise((r) => setTimeout(r, 1500));
    }

    return NextResponse.json(
      { error: `Timed out waiting for transaction ${hash}` },
      { status: 504 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Oracle settlement failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

const networkPassphrase = NETWORK_PASSPHRASE;
