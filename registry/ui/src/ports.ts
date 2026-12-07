// How the UI reaches the ledger, as one party: through a CIP-103 wallet, or through the registry's
// backend. The rest of the UI sees a Port and does not know which.
//
// - Wallet: the dApp SDK, with Sandtable's wallet as a remote wallet. The wallet holds the ledger
//   access token. The UI reads with `ledgerApi`, as the wallet's primary account, and sends commands with
//   `prepareExecuteAndWait`, which waits for you to approve them on Sandtable's Wallet screen.
// - Backend: the registry's backend acts as one of the example's accounts, with the ledger access
//   token scripts/config.json holds for it, as a custodial wallet's backend would.

import type { Command, Disclosure, Read } from "../../../shared/ledger.ts";

export interface Port {
  readonly mode: "wallet" | "backend";
  readonly party: string;
  // The account's name: its alias in the wallet, or its name in scripts/config.json.
  readonly name: string;
  readonly read: Read;
  // Runs the commands as the party, and answers the update id once the node commits them.
  execute(commands: Command[], disclosed: readonly Disclosure[]): Promise<string>;
  disconnect(): Promise<void>;
}

// ---------------------------------------------------------------------------------------------
// Through the registry's backend

export interface DirectoryAccount {
  name: string;
  party: string;
  app: string;
  role: "admin" | "holder";
}

async function backend<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const answer = (await response.json().catch(() => ({ error: `HTTP ${response.status}` }))) as T & { error?: string };
  if (!response.ok) throw new Error(answer.error ?? `HTTP ${response.status}`);
  return answer;
}

export function backendPort(account: DirectoryAccount): Port {
  const base = `/app/as/${encodeURIComponent(account.name)}`;
  return {
    mode: "backend",
    party: account.party,
    name: account.name,
    read: (requestMethod, resource, body) => backend(`${base}/ledger`, { requestMethod, resource, body }),
    async execute(commands, disclosedContracts) {
      return (await backend<{ updateId: string }>(`${base}/execute`, { commands, disclosedContracts })).updateId;
    },
    async disconnect() {},
  };
}

// ---------------------------------------------------------------------------------------------
// Through a CIP-103 wallet

type SdkModule = typeof import("@canton-network/dapp-sdk");
type Sdk = InstanceType<SdkModule["DappSDK"]>;

let loaded: Promise<SdkModule> | null = null;
const instances = new Map<string, Promise<Sdk>>();

// Loads the SDK ahead of the click that connects: the wallet's approval window opens from that click,
// and a browser blocks a window a page opens long after one.
export function preloadWallet(): void {
  loaded ??= import("@canton-network/dapp-sdk");
  loaded.catch(() => {
    loaded = null;
  });
}

// An SDK with one remote wallet, the one at `rpcUrl`. One instance per URL: the SDK's own singleton
// keeps the adapters of its first init.
function sdkFor(rpcUrl: string): Promise<Sdk> {
  let instance = instances.get(rpcUrl);
  if (instance === undefined) {
    instance = (async () => {
      preloadWallet();
      const module = await loaded!;
      const sdk = new module.DappSDK();
      // No default gateways: the wallet picker offers Sandtable's wallet only.
      await sdk.init({ defaultAdapters: [], additionalAdapters: [new module.RemoteAdapter({ name: "Sandtable", rpcUrl })] });
      return sdk;
    })();
    instance.catch(() => instances.delete(rpcUrl));
    instances.set(rpcUrl, instance);
  }
  return instance;
}

// `ledgerApi` answers the node's JSON. Some wallets wrap it as { response: "<json>" }.
function unwrap(result: unknown): unknown {
  const response = (result as { response?: unknown } | null)?.response;
  return typeof response === "string" ? (JSON.parse(response) as unknown) : result;
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : String(error);
}

async function walletPort(sdk: Sdk): Promise<Port> {
  const accounts = await sdk.listAccounts();
  const primary = accounts.find((account) => account.primary) ?? accounts[0];
  if (primary === undefined) throw new Error("the wallet gave this page no account");
  return {
    mode: "wallet",
    party: primary.partyId,
    name: primary.hint,
    read: async (requestMethod, resource, body) => {
      try {
        return unwrap(await sdk.ledgerApi({ requestMethod, resource, ...(body === undefined ? {} : { body: body as Record<string, unknown> }) }));
      } catch (error) {
        throw new Error(messageOf(error), { cause: error });
      }
    },
    async execute(commands, disclosedContracts) {
      try {
        const result = await sdk.prepareExecuteAndWait({ commands: commands as never, actAs: [primary.partyId], disclosedContracts: [...disclosedContracts] });
        return result.tx.payload.updateId;
      } catch (error) {
        throw new Error(messageOf(error), { cause: error });
      }
    },
    async disconnect() {
      await sdk.disconnect().catch(() => null);
    },
  };
}

// Connects to the wallet: opens its picker, and waits until you approve the connection on
// Sandtable's Wallet screen. `onChange` hears the account the wallet switches to, or null when the
// connection ends.
export async function connectWallet(rpcUrl: string, onChange: (port: Port | null) => void): Promise<Port> {
  const sdk = await sdkFor(rpcUrl);
  const result = await sdk.connect();
  if (!result.isConnected) throw new Error(result.reason ?? "the wallet did not connect");
  await follow(sdk, onChange);
  return walletPort(sdk);
}

// The connection the SDK kept from an earlier visit, if the wallet still has it. Opens nothing.
export async function restoreWallet(rpcUrl: string, onChange: (port: Port | null) => void): Promise<Port | null> {
  const sdk = await sdkFor(rpcUrl);
  const state = await sdk.isConnected().catch(() => null);
  if (state?.isConnected !== true) return null;
  await follow(sdk, onChange);
  return walletPort(sdk);
}

// Each SDK's events are registered once, and go to the latest listener.
let listener: ((port: Port | null) => void) | null = null;
const following = new WeakSet<Sdk>();
async function follow(sdk: Sdk, onChange: (port: Port | null) => void): Promise<void> {
  listener = onChange;
  if (following.has(sdk)) return;
  following.add(sdk);
  await sdk.onAccountsChanged(() => {
    walletPort(sdk).then(
      (port) => listener?.(port),
      () => listener?.(null),
    );
  });
  await sdk.onStatusChanged((status) => {
    if (!status.connection.isConnected) listener?.(null);
  });
}
