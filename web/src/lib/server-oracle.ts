import {
  Account,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc as SorobanRpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

export const SERVER_RPC_URL =
  process.env.NEXT_PUBLIC_SOROBAN_RPC_URL || "https://soroban-testnet.stellar.org";
export const SERVER_NETWORK_PASSPHRASE =
  process.env.NEXT_PUBLIC_STELLAR_NETWORK === "PUBLIC"
    ? Networks.PUBLIC
    : Networks.TESTNET;
export const SERVER_CONTRACT_ID = process.env.NEXT_PUBLIC_CONTRACT_ID || "";
export const ORACLE_SECRET_KEY = process.env.ORACLE_SECRET_KEY || "";

const DUMMY_SOURCE_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export type TriggerTypeKey = "Drought" | "Flood" | "Heatwave";

export interface ServerPolicy {
  id: number;
  holder: string;
  latitude_e4: number;
  longitude_e4: number;
  trigger_type: TriggerTypeKey;
  threshold: number;
  start_ts: number;
  end_ts: number;
  status: "Active" | "PaidOut" | "ExpiredNoClaim";
}

function parseEnumVariant(val: unknown): string {
  if (typeof val === "string") return val;
  if (Array.isArray(val) && val.length > 0) return String(val[0]);
  if (val && typeof val === "object") {
    const keys = Object.keys(val as Record<string, unknown>);
    if (keys.length > 0) return keys[0];
  }
  return String(val);
}

function parseServerPolicy(raw: Record<string, unknown>): ServerPolicy {
  return {
    id: Number(raw.id),
    holder: String(raw.holder),
    latitude_e4: Number(raw.latitude_e4),
    longitude_e4: Number(raw.longitude_e4),
    trigger_type: parseEnumVariant(raw.trigger_type) as TriggerTypeKey,
    threshold: Number(raw.threshold),
    start_ts: Number(raw.start_ts),
    end_ts: Number(raw.end_ts),
    status: parseEnumVariant(raw.status) as ServerPolicy["status"],
  };
}

async function simulateServerRead<T>(method: string, args: xdr.ScVal[]): Promise<T> {
  if (!SERVER_CONTRACT_ID) {
    throw new Error("NEXT_PUBLIC_CONTRACT_ID is not configured.");
  }
  const server = new SorobanRpc.Server(SERVER_RPC_URL);
  const contract = new Contract(SERVER_CONTRACT_ID);
  const source = new Account(DUMMY_SOURCE_ACCOUNT, "0");

  const tx = new TransactionBuilder(source, {
    fee: "100",
    networkPassphrase: SERVER_NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (SorobanRpc.Api.isSimulationError(sim)) {
    throw new Error(sim.error || `Simulation failed for ${method}`);
  }
  if (!sim.result) {
    throw new Error(`No simulation result returned for ${method}`);
  }
  return scValToNative(sim.result.retval) as T;
}

export async function fetchPolicyOnServer(policyId: number): Promise<ServerPolicy> {
  const raw = await simulateServerRead<Record<string, unknown>>("get_policy", [
    nativeToScVal(BigInt(policyId), { type: "u64" }),
  ]);
  return parseServerPolicy(raw);
}

export async function fetchActivePoliciesOnServer(
  startId = 1,
  limit = 50
): Promise<ServerPolicy[]> {
  const rawList = await simulateServerRead<Record<string, unknown>[]>(
    "get_active_policies",
    [
      nativeToScVal(BigInt(startId), { type: "u64" }),
      nativeToScVal(limit, { type: "u32" }),
    ]
  );
  if (!Array.isArray(rawList)) return [];
  return rawList.map(parseServerPolicy);
}

export async function submitResolvePolicyOnServer(
  policyId: number,
  observedValue: number
): Promise<{ txHash: string; status: string }> {
  const oracleKeypair = Keypair.fromSecret(ORACLE_SECRET_KEY);
  const server = new SorobanRpc.Server(SERVER_RPC_URL);
  const account = await server.getAccount(oracleKeypair.publicKey());
  const contract = new Contract(SERVER_CONTRACT_ID);

  const tx = new TransactionBuilder(account, {
    fee: "10000",
    networkPassphrase: SERVER_NETWORK_PASSPHRASE,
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
    throw new Error("Soroban RPC rejected the oracle settlement transaction.");
  }

  const hash = sendRes.hash;
  for (let i = 0; i < 30; i++) {
    const statusRes = await server.getTransaction(hash);
    if (statusRes.status === "SUCCESS") {
      const rawStatus = statusRes.returnValue
        ? scValToNative(statusRes.returnValue)
        : "Resolved";
      const status = parseEnumVariant(rawStatus);
      return { txHash: hash, status };
    }
    if (statusRes.status === "FAILED") {
      throw new Error(
        `Transaction ${hash} failed on-chain (policy window may still be active).`
      );
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  throw new Error(`Timed out waiting for transaction ${hash}`);
}
