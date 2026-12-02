import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { TriggerTypeKey } from "./regions";
import {
  CONTRACT_ID,
  TOKEN_ID,
  executeContractWrite,
  simulateContractRead,
} from "./stellar";

export interface PoolState {
  total_liquidity: bigint;
  locked_collateral: bigint;
  total_shares: bigint;
  active_policies: number;
  total_policies: bigint;
  total_payouts: bigint;
  total_premiums: bigint;
  pending_premiums: bigint;
}

export interface ContractConfig {
  admin: string;
  oracle: string;
  token: string;
  paused: boolean;
  lead_time_secs: bigint;
}

export interface OnChainPolicy {
  id: bigint;
  holder: string;
  region_code: string;
  latitude_e4: number;
  longitude_e4: number;
  trigger_type: TriggerTypeKey;
  threshold: bigint;
  premium: bigint;
  payout: bigint;
  start_ts: bigint;
  end_ts: bigint;
  status: "Active" | "PaidOut" | "ExpiredNoClaim";
  observed_value: bigint | null;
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

function toBigInt(v: unknown): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "number") return BigInt(Math.trunc(v));
  if (typeof v === "string") return BigInt(v);
  return BigInt(0);
}

export function triggerToScVal(trigger: TriggerTypeKey): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(trigger)]);
}

export async function fetchPoolState(): Promise<PoolState> {
  const raw = await simulateContractRead<Record<string, unknown>>(
    CONTRACT_ID,
    "get_pool_state"
  );
  return {
    total_liquidity: toBigInt(raw.total_liquidity),
    locked_collateral: toBigInt(raw.locked_collateral),
    total_shares: toBigInt(raw.total_shares),
    active_policies: Number(raw.active_policies ?? 0),
    total_policies: toBigInt(raw.total_policies),
    total_payouts: toBigInt(raw.total_payouts),
    total_premiums: toBigInt(raw.total_premiums),
    pending_premiums: toBigInt(raw.pending_premiums),
  };
}

export async function fetchContractConfig(): Promise<ContractConfig> {
  const raw = await simulateContractRead<Record<string, unknown>>(
    CONTRACT_ID,
    "get_config"
  );
  return {
    admin: String(raw.admin),
    oracle: String(raw.oracle),
    token: String(raw.token),
    paused: Boolean(raw.paused),
    lead_time_secs: toBigInt(raw.lead_time_secs),
  };
}

export async function fetchQuotePremium(
  triggerType: TriggerTypeKey,
  thresholdScaled: number,
  coverageStroops: bigint,
  durationSecs: number
): Promise<bigint> {
  const raw = await simulateContractRead<unknown>(CONTRACT_ID, "quote_premium", [
    triggerToScVal(triggerType),
    nativeToScVal(BigInt(thresholdScaled), { type: "i64" }),
    nativeToScVal(coverageStroops, { type: "i128" }),
    nativeToScVal(BigInt(durationSecs), { type: "u64" }),
  ]);
  return toBigInt(raw);
}

export async function fetchLpShares(provider: string): Promise<bigint> {
  const raw = await simulateContractRead<unknown>(
    CONTRACT_ID,
    "get_lp_shares",
    [new Address(provider).toScVal()],
    provider
  );
  return toBigInt(raw);
}

export async function fetchTokenBalance(address: string): Promise<bigint> {
  if (!TOKEN_ID) return BigInt(0);
  const raw = await simulateContractRead<unknown>(
    TOKEN_ID,
    "balance",
    [new Address(address).toScVal()],
    address
  );
  return toBigInt(raw);
}

function parseOnChainPolicy(raw: Record<string, unknown>): OnChainPolicy {
  const obs = raw.observed_value;
  return {
    id: toBigInt(raw.id),
    holder: String(raw.holder),
    region_code: String(raw.region_code),
    latitude_e4: Number(raw.latitude_e4),
    longitude_e4: Number(raw.longitude_e4),
    trigger_type: parseEnumVariant(raw.trigger_type) as TriggerTypeKey,
    threshold: toBigInt(raw.threshold),
    premium: toBigInt(raw.premium),
    payout: toBigInt(raw.payout),
    start_ts: toBigInt(raw.start_ts),
    end_ts: toBigInt(raw.end_ts),
    status: parseEnumVariant(raw.status) as OnChainPolicy["status"],
    observed_value: obs === null || obs === undefined ? null : toBigInt(obs),
  };
}

export async function fetchPolicy(policyId: number | bigint): Promise<OnChainPolicy> {
  const raw = await simulateContractRead<Record<string, unknown>>(
    CONTRACT_ID,
    "get_policy",
    [nativeToScVal(BigInt(policyId), { type: "u64" })]
  );
  return parseOnChainPolicy(raw);
}

export async function fetchActivePolicies(
  startId = 1,
  limit = 20
): Promise<OnChainPolicy[]> {
  const rawList = await simulateContractRead<Record<string, unknown>[]>(
    CONTRACT_ID,
    "get_active_policies",
    [
      nativeToScVal(BigInt(startId), { type: "u64" }),
      nativeToScVal(limit, { type: "u32" }),
    ]
  );
  if (!Array.isArray(rawList)) return [];
  return rawList.map(parseOnChainPolicy).sort((a, b) => Number(b.id - a.id));
}

export async function fetchUserPolicies(holder: string): Promise<OnChainPolicy[]> {
  const ids = await simulateContractRead<unknown[]>(
    CONTRACT_ID,
    "get_user_policies",
    [new Address(holder).toScVal()],
    holder
  );
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const policies = await Promise.all(
    ids.map((id) => fetchPolicy(toBigInt(id)))
  );
  return policies.sort((a, b) => Number(b.id - a.id));
}

export async function depositLiquidity(
  provider: string,
  amountStroops: bigint
): Promise<{ hash: string }> {
  return executeContractWrite(CONTRACT_ID, provider, "deposit_liquidity", [
    new Address(provider).toScVal(),
    nativeToScVal(amountStroops, { type: "i128" }),
  ]);
}

export async function withdrawLiquidity(
  provider: string,
  shares: bigint
): Promise<{ hash: string }> {
  return executeContractWrite(CONTRACT_ID, provider, "withdraw_liquidity", [
    new Address(provider).toScVal(),
    nativeToScVal(shares, { type: "i128" }),
  ]);
}

export async function purchasePolicy(params: {
  holder: string;
  regionCode: string;
  latitudeE4: number;
  longitudeE4: number;
  triggerType: TriggerTypeKey;
  thresholdScaled: number;
  coverageStroops: bigint;
  durationSecs: number;
}): Promise<{ hash: string; policyId?: bigint }> {
  const res = await executeContractWrite(
    CONTRACT_ID,
    params.holder,
    "purchase_policy",
    [
      new Address(params.holder).toScVal(),
      nativeToScVal(params.regionCode, { type: "symbol" }),
      nativeToScVal(params.latitudeE4, { type: "i32" }),
      nativeToScVal(params.longitudeE4, { type: "i32" }),
      triggerToScVal(params.triggerType),
      nativeToScVal(BigInt(params.thresholdScaled), { type: "i64" }),
      nativeToScVal(params.coverageStroops, { type: "i128" }),
      nativeToScVal(BigInt(params.durationSecs), { type: "u64" }),
    ]
  );

  return {
    hash: res.hash,
    policyId: res.result !== undefined ? toBigInt(res.result) : undefined,
  };
}

export async function resolvePolicyViaFreighter(
  oracleAddress: string,
  policyId: bigint,
  observedValueScaled: number
): Promise<{ hash: string }> {
  return executeContractWrite(CONTRACT_ID, oracleAddress, "resolve_policy", [
    nativeToScVal(policyId, { type: "u64" }),
    nativeToScVal(BigInt(observedValueScaled), { type: "i64" }),
  ]);
}
