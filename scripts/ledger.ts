// A small client for the JSON Ledger API (v2), with fetch and nothing else: the ledger end, active
// contracts of a template, and commands with disclosed contracts. Each call acts as one actor: a
// ledger user on one validator, with a token for it, acting as one party.

import { activeContracts, ledgerEndOf, type Command, type Contract, type Disclosure, type Read } from "../shared/ledger.ts";
import { createCommand, exerciseCommand } from "../shared/ledger.ts";

export { disclosure, type Command, type Contract, type Disclosure } from "../shared/ledger.ts";

export interface Actor {
  // The validator's JSON Ledger API, such as http://127.0.0.1:22175.
  jsonApi: string;
  user: string;
  token: string;
  party: string;
}

export class LedgerError extends Error {
  readonly status: number;
  readonly body: string;
  constructor(what: string, status: number, body: string) {
    super(`${what}: HTTP ${status}: ${body.slice(0, 2000)}`);
    this.name = "LedgerError";
    this.status = status;
    this.body = body;
  }
}

// One request as the actor's user, with its token. An error names the user, never the token.
export async function call(actor: Actor, method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(`${actor.jsonApi}${path}`, {
    method,
    headers: { authorization: `Bearer ${actor.token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) throw new LedgerError(`${method} ${path} as ${actor.user}`, response.status, text);
  return text === "" ? null : (JSON.parse(text) as unknown);
}

// The actor's reads, for the shared readers.
export const readerOf =
  (actor: Actor): Read =>
  (method, resource, body) =>
    call(actor, method === "get" ? "GET" : "POST", resource, body);

export const ledgerEnd = (actor: Actor): Promise<number> => ledgerEndOf(readerOf(actor));

// The active contracts of a template that the actor's party sees.
export const active = (actor: Actor, templateId: string, options: { blobs?: boolean } = {}): Promise<Contract[]> =>
  activeContracts(readerOf(actor), actor.party, templateId, options);

// POST /v2/commands/submit-and-wait: the commands run as the actor's party, and the answer is the
// update id once the transaction is committed.
export async function submit(actor: Actor, commands: readonly Command[], disclosed: readonly Disclosure[]): Promise<{ updateId: string }> {
  return (await call(actor, "POST", "/v2/commands/submit-and-wait", {
    commands,
    commandId: crypto.randomUUID(),
    userId: actor.user,
    actAs: [actor.party],
    disclosedContracts: disclosed,
  })) as { updateId: string };
}

export function create(actor: Actor, templateId: string, argument: unknown): Promise<{ updateId: string }> {
  return submit(actor, [createCommand(templateId, argument)], []);
}

export function exercise(
  actor: Actor,
  input: { templateId: string; contractId: string; choice: string; argument: unknown; disclosed?: readonly Disclosure[] },
): Promise<{ updateId: string }> {
  return submit(actor, [exerciseCommand(input.templateId, input.contractId, input.choice, input.argument)], input.disclosed ?? []);
}
