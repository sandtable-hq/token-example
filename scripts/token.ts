// The token: OpenZeppelin's CIP-112 registry (openzeppelin-token-cip112-v1) driven through the Token
// Standard V2 interfaces, and the configuration `sandtable env` fills in for these scripts.
//
// The registry's off-ledger half, which a production registry serves over its HTTP API (factory
// discovery and the disclosures a wallet attaches), is played here by `registryRules` and
// `fundingFor`: they read the registry admin's contracts on the registry's own validator and hand
// them out as disclosures, as the library's trading example does.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { INSTRUMENT, TOKEN_HOLDING, TOKEN_RULES, holdingOf, type InstructionState } from "../shared/token.ts";
import { active, disclosure, type Actor, type Contract, type Disclosure } from "./ledger.ts";

// The token's ids, values, and contracts, shared with the registry's backend and UI.
export * from "../shared/token.ts";

// Runs a script's body, and prints a failure as one line rather than a stack trace.
export function run(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}

export interface Account extends Actor {
  // The app whose validator hosts the party: wallet-a or wallet-b.
  app: string;
}

export interface Config {
  registry: Account;
  accounts: Record<string, Account>;
}

// scripts/config.json, which `sandtable env --template scripts/config.json.tmpl` writes.
export async function loadConfig(): Promise<Config> {
  const path = join(import.meta.dirname, "config.json");
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    throw new Error(
      `${path} is missing. Write it from the template, with the network up:\n  sandtable env --template scripts/config.json.tmpl --out scripts/config.json`,
    );
  }
  return JSON.parse(text) as Config;
}

export function accountOf(config: Config, name: string): Account {
  const account = config.accounts[name];
  if (account === undefined) throw new Error(`no account ${name}: the accounts are ${Object.keys(config.accounts).join(", ")}`);
  return account;
}

// The unlocked holdings of a party's own account, of the example's instrument.
export async function holdingsOf(owner: Account, admin: string): Promise<Contract[]> {
  return (await active(owner, TOKEN_HOLDING)).filter((contract) => {
    const holding = holdingOf(contract);
    return holding.account.owner === owner.party && holding.instrumentId.admin === admin && holding.instrumentId.id === INSTRUMENT;
  });
}

// ---------------------------------------------------------------------------------------------
// The registry's side

// The registry's rules contract, with its created event, for disclosure. Null before setup.
export async function registryRules(registry: Account): Promise<Contract | null> {
  const rules = await active(registry, TOKEN_RULES, { blobs: true });
  return rules[0] ?? null;
}

// The locked funding of a pending transfer, as the registry serves it to the receiver: the
// holdings the instruction names that the admin still sees.
export async function fundingFor(registry: Account, state: InstructionState): Promise<Disclosure[]> {
  const wanted = new Set([...state.lockedHoldingCids, ...state.transfer.inputHoldingCids]);
  if (wanted.size === 0) return [];
  const holdings = await active(registry, TOKEN_HOLDING, { blobs: true });
  return holdings.filter((holding) => wanted.has(holding.contractId)).map(disclosure);
}
