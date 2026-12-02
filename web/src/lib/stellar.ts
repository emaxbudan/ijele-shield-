import {
  Account,
  Contract,
  Networks,
  TransactionBuilder,
  rpc as SorobanRpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  getAddress,
  getNetworkDetails,
  isConnected,
  requestAccess,
  signTransaction,
} from "@stellar/freighter-api";

export const EXPECTED_NETWORK: "PUBLIC" | "TESTNET" =
  process.env.NEXT_PUBLIC_STELLAR_NETWORK === "PUBLIC" ? "PUBLIC" : "TESTNET";
export const RPC_URL =
  process.env.NEXT_PUBLIC_SOROBAN_RPC_URL || "https://soroban-testnet.stellar.org";
export const NETWORK_PASSPHRASE =
  EXPECTED_NETWORK === "PUBLIC" ? Networks.PUBLIC : Networks.TESTNET;
export const CONTRACT_ID = process.env.NEXT_PUBLIC_CONTRACT_ID || "";
export const TOKEN_ID = process.env.NEXT_PUBLIC_TOKEN_ID || "";
export const TOKEN_SYMBOL = process.env.NEXT_PUBLIC_TOKEN_SYMBOL || "XLM";

// Well-known dummy Stellar public key for read-only simulations when no wallet is connected
const DUMMY_SOURCE_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export function getRpcServer(): SorobanRpc.Server {
  return new SorobanRpc.Server(RPC_URL);
}

export function getExplorerTxUrl(hash: string): string {
  const net = process.env.NEXT_PUBLIC_STELLAR_NETWORK === "PUBLIC" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${net}/tx/${hash}`;
}

export function getExplorerContractUrl(id: string): string {
  const net = process.env.NEXT_PUBLIC_STELLAR_NETWORK === "PUBLIC" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${net}/contract/${id}`;
}

export async function connectFreighter(): Promise<{
  address: string;
  network?: string;
}> {
  const conn = await isConnected();
  if (!conn.isConnected) {
    throw new Error(
      "Freighter wallet extension was not detected. Please install Freighter and reload."
    );
  }

  const access = await requestAccess();
  if (access.error) {
    throw new Error(access.error.message || "Freighter access was denied.");
  }

  const addrRes = await getAddress();
  if (addrRes.error || !addrRes.address) {
    throw new Error(addrRes.error?.message || "Could not read address from Freighter.");
  }

  const net = await getNetworkDetails();
  return {
    address: addrRes.address,
    network: net.network,
  };
}

export async function checkFreighterSession(): Promise<{
  address: string | null;
  network: string | null;
}> {
  try {
    const conn = await isConnected();
    if (!conn.isConnected) return { address: null, network: null };
    const [addrRes, netRes] = await Promise.all([getAddress(), getNetworkDetails()]);
    return {
      address: addrRes.address || null,
      network: netRes.network || null,
    };
  } catch {
    return { address: null, network: null };
  }
}

export async function checkFreighterAddress(): Promise<string | null> {
  const session = await checkFreighterSession();
  return session.address;
}

/**
 * Simulate a read-only Soroban contract call without requiring a user signature.
 */
export async function simulateContractRead<T = unknown>(
  contractId: string,
  method: string,
  args: xdr.ScVal[] = [],
  sourceAddress?: string
): Promise<T> {
  if (!contractId) {
    throw new Error("Contract ID is not configured.");
  }

  const server = getRpcServer();
  const contract = new Contract(contractId);
  const source = new Account(sourceAddress || DUMMY_SOURCE_ACCOUNT, "0");

  const tx = new TransactionBuilder(source, {
    fee: "100",
    networkPassphrase: NETWORK_PASSPHRASE,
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

/**
 * Build, simulate, sign with Freighter, submit, and await confirmation of a Soroban contract call.
 */
export async function executeContractWrite(
  contractId: string,
  sourceAddress: string,
  method: string,
  args: xdr.ScVal[] = []
): Promise<{ hash: string; result?: unknown }> {
  if (!contractId) {
    throw new Error("Contract ID is not configured.");
  }

  const server = getRpcServer();
  let account: Account;
  try {
    account = await server.getAccount(sourceAddress);
  } catch {
    throw new Error(
      EXPECTED_NETWORK === "TESTNET"
        ? "Account not funded on Stellar Testnet. Click Friendbot in the top bar to fund it."
        : "Account not found on Stellar Mainnet."
    );
  }
  const contract = new Contract(contractId);

  const tx = new TransactionBuilder(account, {
    fee: "10000",
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  const signed = await signTransaction(prepared.toXDR(), {
    networkPassphrase: NETWORK_PASSPHRASE,
    address: sourceAddress,
  });

  if (signed.error || !signed.signedTxXdr) {
    throw new Error(signed.error?.message || "Transaction signing was cancelled.");
  }

  const signedTx = TransactionBuilder.fromXDR(signed.signedTxXdr, NETWORK_PASSPHRASE);
  const sendRes = await server.sendTransaction(signedTx);

  if (sendRes.status === "ERROR") {
    throw new Error("Soroban RPC rejected the transaction.");
  }

  // Poll for transaction finality
  const hash = sendRes.hash;
  for (let i = 0; i < 30; i++) {
    const statusRes = await server.getTransaction(hash);
    if (statusRes.status === "SUCCESS") {
      const result = statusRes.returnValue ? scValToNative(statusRes.returnValue) : undefined;
      return { hash, result };
    }
    if (statusRes.status === "FAILED") {
      throw new Error(`Transaction ${hash} failed on-chain.`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  throw new Error(`Timed out waiting for transaction ${hash}`);
}
