// The token, as every part of the example sees it: OpenZeppelin's CIP-112 registry
// (openzeppelin-token-cip112-v1), driven through the Token Standard V2 interfaces. Its ids, the Daml
// values the JSON Ledger API writes for it, and what its contracts hold. No Node and no browser API,
// so the scripts, the registry's backend, and its UI share it.

// Templates and interfaces, by package name, so they do not depend on package ids.
export const TOKEN_RULES = "#openzeppelin-token-cip112-v1:OpenZeppelin.Token.Cip112.V1.Registry:TokenRules";
export const TOKEN_HOLDING = "#openzeppelin-token-cip112-v1:OpenZeppelin.Token.Cip112.V1.Holding:TokenHolding";
export const TOKEN_TRANSFER_INSTRUCTION = "#openzeppelin-token-cip112-v1:OpenZeppelin.Token.Cip112.V1.Transfer:TokenTransferInstruction";
export const TRANSFER_FACTORY = "#splice-api-token-transfer-instruction-v2:Splice.Api.Token.TransferInstructionV2:TransferFactory";
export const TRANSFER_INSTRUCTION = "#splice-api-token-transfer-instruction-v2:Splice.Api.Token.TransferInstructionV2:TransferInstruction";

// The instrument this example issues. The registry can issue more under the same rules: an
// instrument is only an id under the admin.
export const INSTRUMENT = "DEMO";

// ---------------------------------------------------------------------------------------------
// Daml values, as the JSON Ledger API writes them

export interface AccountValue {
  owner: string | null;
  provider: string | null;
  id: string;
}

// A basic account (Splice's basicAccount): an owner, no provider, no id.
export const account = (party: string): AccountValue => ({ owner: party, provider: null, id: "" });
// The standard's special accounts, which no party owns: tokens come from the mint account and go to
// the burn account (Splice's tokenStandardV2Namespace is "cip-112/").
export const MINT_ACCOUNT: AccountValue = { owner: null, provider: null, id: "cip-112/mint" };
export const BURN_ACCOUNT: AccountValue = { owner: null, provider: null, id: "cip-112/burn" };

export const emptyMetadata = { values: {} };
export const emptyExtraArgs = { context: { values: {} }, meta: emptyMetadata };
export const decimal = (value: number | string): string => (typeof value === "number" ? value.toFixed(10) : value);
export const time = (date: Date): string => date.toISOString();
export const relTime = (seconds: number) => ({ microseconds: String(seconds * 1_000_000) });

// A transfer's window: requested a minute ago, which the registry requires to be in the past by
// ledger time, and to execute within the hour.
export function window(): { requestedAt: string; executeBefore: string } {
  const now = Date.now();
  return { requestedAt: time(new Date(now - 60_000)), executeBefore: time(new Date(now + 3_600_000)) };
}

// ---------------------------------------------------------------------------------------------
// What the contracts hold

export interface HoldingView {
  account: AccountValue;
  instrumentId: { admin: string; id: string };
  amount: string;
  lock: unknown;
}

export interface InstructionState {
  transfer: {
    sender: AccountValue;
    receiver: AccountValue;
    amount: string;
    instrumentId: { admin: string; id: string };
    requestedAt: string;
    executeBefore: string;
    inputHoldingCids: string[];
  };
  lockedHoldingCids: string[];
}

// Any contract as the JSON Ledger API returns it: its create argument.
export interface WithArgument {
  argument: unknown;
}

export const holdingOf = (contract: WithArgument): HoldingView => (contract.argument as { holding: HoldingView }).holding;
export const instructionOf = (contract: WithArgument): InstructionState => (contract.argument as { state: InstructionState }).state;
export const isLocked = (contract: WithArgument): boolean => holdingOf(contract).lock !== null;

// A mint offer: a pending transfer from the mint account. A burn request: one to the burn account.
export const isMintOffer = (state: InstructionState): boolean => state.transfer.sender.owner === null && state.transfer.sender.id.endsWith("/mint");
export const isBurnRequest = (state: InstructionState): boolean =>
  state.transfer.receiver.owner === null && state.transfer.receiver.id.endsWith("/burn");

// A holding of the example's instrument, issued by this admin.
export const isOurs = (holding: HoldingView, admin: string): boolean => holding.instrumentId.admin === admin && holding.instrumentId.id === INSTRUMENT;

// ---------------------------------------------------------------------------------------------
// A transfer, as a wallet builds it

// The sender's unlocked holdings that cover an amount, largest first. Throws when they do not.
export function pickInputs(holdings: readonly (WithArgument & { contractId: string })[], amount: number): string[] {
  const spendable = holdings.filter((holding) => !isLocked(holding)).sort((a, b) => Number(holdingOf(b).amount) - Number(holdingOf(a).amount));
  const inputs: string[] = [];
  let covered = 0;
  for (const holding of spendable) {
    if (covered >= amount) break;
    inputs.push(holding.contractId);
    covered += Number(holdingOf(holding).amount);
  }
  if (covered < amount) throw new Error(`${covered} ${INSTRUMENT} unlocked, less than ${amount}`);
  return inputs;
}

// TransferFactory_Transfer's argument, with empty extra arguments: what a wallet sends the
// registry's transfer-factory endpoint, and exercises once it puts the registry's context in.
// A transfer to BURN_ACCOUNT is a burn.
export function transferArgument(input: { sender: string; receiver: AccountValue; amount: number; admin: string; inputs: string[] }) {
  return {
    transfer: {
      sender: account(input.sender),
      receiver: input.receiver,
      amount: decimal(input.amount),
      instrumentId: { admin: input.admin, id: INSTRUMENT },
      ...window(),
      inputHoldingCids: input.inputs,
      meta: emptyMetadata,
    },
    actors: [input.sender],
    extraArgs: emptyExtraArgs,
  };
}

// The extra arguments of a choice, with the context the registry served for it.
export const extraArgsWith = (choiceContextData: unknown) => ({ context: choiceContextData ?? { values: {} }, meta: emptyMetadata });
