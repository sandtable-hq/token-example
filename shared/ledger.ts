// What the scripts, the registry's backend, and its UI need of the JSON Ledger API (v2), whatever
// carries the request: fetch with a token in Node, a CIP-103 wallet's `ledgerApi` in the browser, or
// the registry's backend. No Node and no browser API.

// One read of the JSON Ledger API, as whoever carries it: a method, a path, and a JSON body.
export type Read = (method: "get" | "post", resource: string, body?: unknown) => Promise<unknown>;

export interface Contract {
  contractId: string;
  // As the node reports it: <package id>:<module>:<entity>.
  templateId: string;
  argument: unknown;
  // The serialized created event, when asked for: what a disclosure carries.
  createdEventBlob: string | null;
  synchronizerId: string;
}

// A contract handed to a submitter whose validator does not see it.
export interface Disclosure {
  templateId: string;
  contractId: string;
  createdEventBlob: string;
  synchronizerId: string;
}

export type Command =
  | { CreateCommand: { templateId: string; createArguments: unknown } }
  | { ExerciseCommand: { templateId: string; contractId: string; choice: string; choiceArgument: unknown } };

export const createCommand = (templateId: string, argument: unknown): Command => ({ CreateCommand: { templateId, createArguments: argument } });
export const exerciseCommand = (templateId: string, contractId: string, choice: string, argument: unknown): Command => ({
  ExerciseCommand: { templateId, contractId, choice, choiceArgument: argument },
});

// GET /v2/state/ledger-end -> { offset }.
export async function ledgerEndOf(read: Read): Promise<number> {
  return ((await read("get", "/v2/state/ledger-end")) as { offset: number }).offset;
}

// The active contracts of a template that a party sees, every page of one snapshot.
// POST /v2/state/active-contracts-page { activeAtOffset, eventFormat, maxPageSize, pageToken }.
// `templateId` may name the package by name, as #<package name>:<module>:<entity>.
export async function activeContracts(read: Read, party: string, templateId: string, options: { blobs?: boolean } = {}): Promise<Contract[]> {
  const at = await ledgerEndOf(read);
  const filter = { cumulative: [{ identifierFilter: { TemplateFilter: { value: { templateId, includeCreatedEventBlob: options.blobs === true } } } }] };
  const contracts: Contract[] = [];
  let pageToken: string | null = null;
  do {
    const request: Record<string, unknown> = {
      activeAtOffset: at,
      eventFormat: { filtersByParty: { [party]: filter }, verbose: false },
      maxPageSize: 500,
    };
    if (pageToken !== null) request["pageToken"] = pageToken;
    const page = (await read("post", "/v2/state/active-contracts-page", request)) as {
      activeContracts?: { contractEntry?: Record<string, unknown> }[];
      nextPageToken?: string | null;
    };
    for (const entry of page.activeContracts ?? []) {
      const activeContract = entry.contractEntry?.["JsActiveContract"] as
        | { synchronizerId: string; createdEvent: { contractId: string; templateId: string; createArgument: unknown; createdEventBlob?: string } }
        | undefined;
      if (activeContract === undefined) continue;
      const created = activeContract.createdEvent;
      contracts.push({
        contractId: created.contractId,
        templateId: created.templateId,
        argument: created.createArgument,
        createdEventBlob: created.createdEventBlob ?? null,
        synchronizerId: activeContract.synchronizerId,
      });
    }
    pageToken = page.nextPageToken ?? null;
  } while (pageToken !== null && pageToken !== "");
  return contracts;
}

export function disclosure(contract: Contract): Disclosure {
  if (contract.createdEventBlob === null) throw new Error(`${contract.contractId} was read without its created event blob`);
  return {
    templateId: contract.templateId,
    contractId: contract.contractId,
    createdEventBlob: contract.createdEventBlob,
    synchronizerId: contract.synchronizerId,
  };
}
