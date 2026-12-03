// What the UI does with the token, through a Port: read what the party sees, and the actions each
// role has. Every action a wallet takes goes through the registry's Token Standard API first, which
// answers the contract to exercise and the contracts to disclose, as with any CIP-112 registry.

import { activeContracts, createCommand, exerciseCommand, type Contract, type Disclosure } from "../../../shared/ledger.ts";
import {
  BURN_ACCOUNT,
  INSTRUMENT,
  TOKEN_HOLDING,
  TOKEN_RULES,
  TOKEN_TRANSFER_INSTRUCTION,
  TRANSFER_FACTORY,
  TRANSFER_INSTRUCTION,
  account,
  decimal,
  extraArgsWith,
  holdingOf,
  instructionOf,
  isBurnRequest,
  isLocked,
  isMintOffer,
  isOurs,
  pickInputs,
  relTime,
  transferArgument,
  window,
  type AccountValue,
  type InstructionState,
} from "../../../shared/token.ts";
import type { DirectoryAccount, Port } from "./ports.ts";

// ---------------------------------------------------------------------------------------------
// The registry's HTTP API

async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const answer = (await response.json().catch(() => ({ error: `HTTP ${response.status}` }))) as T & { error?: string };
  if (!response.ok) throw new Error(answer.error ?? `HTTP ${response.status}`);
  return answer;
}

export interface Instrument {
  id: string;
  name: string;
  symbol: string;
  decimals: number;
  totalSupply?: string;
}

export interface Directory {
  admin: string;
  accounts: DirectoryAccount[];
}

interface ChoiceContext {
  choiceContextData: unknown;
  disclosedContracts: Disclosure[];
}

export const registryInfo = () => api<{ adminId: string }>("/registry/metadata/v1/info");
export const instrumentInfo = () => api<Instrument>(`/registry/metadata/v1/instruments/${INSTRUMENT}`);
// The example's own accounts. A registry would not know a wallet's accounts: this one reads them
// from scripts/config.json, to name parties and to act as them through the backend.
export const directory = () => api<Directory>("/app/directory");

// ---------------------------------------------------------------------------------------------
// What a party sees

export interface Instruction {
  contractId: string;
  state: InstructionState;
  kind: "mint" | "burn" | "transfer";
}

export interface Holder {
  party: string;
  available: number;
  locked: number;
}

export interface Snapshot {
  // The party's own holdings of the token, unlocked and locked.
  available: number;
  locked: number;
  holdings: Contract[];
  // Pending transfers the party is to answer, and the ones it sent.
  incoming: Instruction[];
  outgoing: Instruction[];
  // What the admin sees of the whole registry: empty for anyone else.
  rules: Contract | null;
  holders: Holder[];
  burnRequests: Instruction[];
  mintOffers: Instruction[];
  transfers: Instruction[];
}

const sum = (holdings: Contract[]) => holdings.reduce((total, holding) => total + Number(holdingOf(holding).amount), 0);

function instruction(contract: Contract): Instruction {
  const state = instructionOf(contract);
  return { contractId: contract.contractId, state, kind: isMintOffer(state) ? "mint" : isBurnRequest(state) ? "burn" : "transfer" };
}

export async function snapshot(port: Port, admin: string): Promise<Snapshot> {
  const isAdmin = port.party === admin;
  const [holdings, instructions, rules] = await Promise.all([
    activeContracts(port.read, port.party, TOKEN_HOLDING),
    activeContracts(port.read, port.party, TOKEN_TRANSFER_INSTRUCTION),
    isAdmin ? activeContracts(port.read, port.party, TOKEN_RULES) : Promise.resolve([]),
  ]);
  const ours = holdings.filter((holding) => isOurs(holdingOf(holding), admin));
  const mine = ours.filter((holding) => holdingOf(holding).account.owner === port.party);
  const pending = instructions.map(instruction).filter((item) => item.state.transfer.instrumentId.admin === admin);

  const holders = new Map<string, Holder>();
  if (isAdmin)
    for (const holding of ours) {
      const owner = holdingOf(holding).account.owner;
      if (owner === null) continue;
      const holder = holders.get(owner) ?? { party: owner, available: 0, locked: 0 };
      if (isLocked(holding)) holder.locked += Number(holdingOf(holding).amount);
      else holder.available += Number(holdingOf(holding).amount);
      holders.set(owner, holder);
    }

  return {
    available: sum(mine.filter((holding) => !isLocked(holding))),
    locked: sum(mine.filter(isLocked)),
    holdings: mine,
    incoming: pending.filter((item) => item.state.transfer.receiver.owner === port.party),
    outgoing: pending.filter((item) => item.state.transfer.sender.owner === port.party),
    rules: rules[0] ?? null,
    holders: [...holders.values()].sort((a, b) => b.available + b.locked - (a.available + a.locked)),
    burnRequests: isAdmin ? pending.filter((item) => item.kind === "burn") : [],
    mintOffers: isAdmin ? pending.filter((item) => item.kind === "mint") : [],
    transfers: isAdmin ? pending.filter((item) => item.kind === "transfer") : [],
  };
}

// ---------------------------------------------------------------------------------------------
// A holder's actions

// Sends tokens to another account, or to the burn account to burn them. The wallet asks the
// registry's transfer factory for the contract to exercise and its disclosures, then exercises
// TransferFactory_Transfer. That locks the amount and leaves a pending transfer for the receiver,
// or for the admin when it is a burn.
export async function send(port: Port, admin: string, holdings: Contract[], receiver: AccountValue, amount: number): Promise<string> {
  const argument = transferArgument({ sender: port.party, receiver, amount, admin, inputs: pickInputs(holdings, amount) });
  const factory = await api<{ factoryId: string; choiceContext: ChoiceContext }>("/registry/transfer-instruction/v2/transfer-factory", {
    choiceArguments: argument,
    excludeDebugFields: true,
  });
  const command = exerciseCommand(TRANSFER_FACTORY, factory.factoryId, "TransferFactory_Transfer", {
    ...argument,
    extraArgs: extraArgsWith(factory.choiceContext.choiceContextData),
  });
  return port.execute([command], factory.choiceContext.disclosedContracts);
}

export const burn = (port: Port, admin: string, holdings: Contract[], amount: number) => send(port, admin, holdings, BURN_ACCOUNT, amount);

// Accepts or rejects a pending transfer as its receiver, or withdraws it as its sender. The admin
// answers burn requests, and withdraws mint offers, the same way.
export async function answer(port: Port, instructionId: string, choice: "accept" | "reject" | "withdraw"): Promise<string> {
  const context = await api<ChoiceContext>(`/registry/transfer-instruction/v2/${encodeURIComponent(instructionId)}/choice-contexts/${choice}`, {
    excludeDebugFields: true,
  });
  const name = `TransferInstruction_${choice[0]!.toUpperCase()}${choice.slice(1)}`;
  const command = exerciseCommand(TRANSFER_INSTRUCTION, instructionId, name, { actors: [port.party], extraArgs: extraArgsWith(context.choiceContextData) });
  return port.execute([command], context.disclosedContracts);
}

// ---------------------------------------------------------------------------------------------
// The admin's actions

// Launches the registry: its rules contract, which is its transfer factory. Transfers may be
// requested 90 days ahead at most, and a lock outlives its transfer's deadline by an hour.
export function launch(port: Port): Promise<string> {
  return port.execute([createCommand(TOKEN_RULES, { config: { admin: port.party, maxTTL: relTime(90 * 24 * 3600), lockGrace: relTime(3600) } })], []);
}

// Offers new tokens to an account: a pending transfer from the mint account, which the receiver
// accepts or rejects from its own wallet.
export function offerMint(port: Port, rules: Contract, receiver: string, amount: number, reason: string): Promise<string> {
  return port.execute(
    [exerciseCommand(TOKEN_RULES, rules.contractId, "TokenRules_OfferMint", { receiver: account(receiver), instrumentId: INSTRUMENT, amount: decimal(amount), ...window(), reason })],
    [],
  );
}
