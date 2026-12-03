// The token registry's backend: the off-ledger half of a Token Standard registry, and the registry's UI.
//
//   node registry/backend/server.ts          # http://127.0.0.1:5301, or PORT=...
//
// It reads scripts/config.json, which `sandtable env --template scripts/config.json.tmpl` writes, and
// serves, on the loopback address only:
//
// - The registry API the Token Standard asks of a registry, which wallets call before they exercise
//   one of its choices (splice-api-token-metadata-v1 and splice-api-token-transfer-instruction-v2):
//     GET  /registry/metadata/v1/info
//     GET  /registry/metadata/v1/instruments
//     GET  /registry/metadata/v1/instruments/{instrumentId}
//     POST /registry/transfer-instruction/v2/transfer-factory
//     POST /registry/transfer-instruction/v2/{transferInstructionId}/choice-contexts/{accept|reject|withdraw}
//   It reads the registry admin's contracts on the registry's own validator, and hands the ones a
//   wallet's validator does not see to the wallet as disclosures: the rules contract, which is the
//   transfer factory, and the locked funding of a pending transfer.
//
// - /app/*, for the UI when it acts through this backend rather than through a wallet: the example's
//   accounts, and reads and commands as one of them, with the ledger access tokens scripts/config.json
//   holds, as a custodial wallet's backend would. A wallet connected over CIP-103 needs none of it.
//     GET  /app/directory
//     POST /app/as/{account}/ledger     { requestMethod, resource, body }   reads only
//     POST /app/as/{account}/execute    { commands, disclosedContracts }
//
// - The UI, built into registry/ui/dist by `npm run ui:build`.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { activeContracts, disclosure, type Command, type Contract, type Disclosure } from "../../shared/ledger.ts";
import { LedgerError, readerOf, submit } from "../../scripts/ledger.ts";
import {
  BURN_ACCOUNT,
  INSTRUMENT,
  TOKEN_HOLDING,
  TOKEN_TRANSFER_INSTRUCTION,
  fundingFor,
  holdingOf,
  instructionOf,
  isOurs,
  loadConfig,
  registryRules,
  type Account,
  type Config,
} from "../../scripts/token.ts";

const PORT = Number(process.env["PORT"] ?? 5301);
const UI = resolve(import.meta.dirname, "..", "ui", "dist");

// What the registry says about its one instrument.
const SUPPORTED_APIS = { "splice-api-token-metadata-v1": 1, "splice-api-token-transfer-instruction-v2": 1 };
const INSTRUMENT_INFO = { id: INSTRUMENT, name: "Demo token", symbol: INSTRUMENT, decimals: 2 };

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const config: Config = await loadConfig();
const registry = config.registry;

// ---------------------------------------------------------------------------------------------
// The registry API

async function instrument() {
  // The admin signs every holding of its token, so its validator sees them all.
  const holdings = (await activeContracts(readerOf(registry), registry.party, TOKEN_HOLDING)).filter((holding) => isOurs(holdingOf(holding), registry.party));
  const totalSupply = holdings.reduce((total, holding) => total + Number(holdingOf(holding).amount), 0);
  return { ...INSTRUMENT_INFO, totalSupply: totalSupply.toFixed(10), totalSupplyAsOf: new Date().toISOString(), supportedApis: SUPPORTED_APIS };
}

function disclosedContract(contract: Disclosure, debug: Contract | undefined, excludeDebugFields: boolean) {
  if (excludeDebugFields || debug === undefined) return contract;
  return { ...contract, debugPayload: debug.argument };
}

// POST /registry/transfer-instruction/v2/transfer-factory { choiceArguments, excludeDebugFields }
async function transferFactory(body: Record<string, unknown>) {
  const transfer = (body["choiceArguments"] as { transfer?: Record<string, unknown> } | undefined)?.transfer;
  if (transfer === undefined) throw new HttpError(400, "choiceArguments.transfer is required");
  const instrumentId = transfer["instrumentId"] as { admin?: string; id?: string } | undefined;
  if (instrumentId?.admin !== registry.party || instrumentId.id !== INSTRUMENT)
    throw new HttpError(404, `this registry issues ${INSTRUMENT} under ${registry.party} only`);
  const rules = await registryRules(registry);
  if (rules === null) throw new HttpError(404, "the registry has no rules contract yet: launch it from the registry's page, or run node scripts/setup.ts");
  const sender = transfer["sender"] as { owner?: string } | undefined;
  const receiver = transfer["receiver"] as { owner?: string; id?: string } | undefined;
  const self = sender?.owner !== undefined && sender.owner === receiver?.owner && (receiver.id ?? "") === "";
  return {
    factoryId: rules.contractId,
    // A transfer to another account, or a burn, waits for its receiver: the other account's parties,
    // or the admin for the burn account.
    transferKind: self ? "self" : "offer",
    choiceContext: { choiceContextData: { values: {} }, disclosedContracts: [disclosedContract(disclosure(rules), rules, body["excludeDebugFields"] === true)] },
  };
}

// POST /registry/transfer-instruction/v2/{id}/choice-contexts/{accept|reject|withdraw}
async function choiceContext(instructionId: string, body: Record<string, unknown>) {
  const instruction = (await activeContracts(readerOf(registry), registry.party, TOKEN_TRANSFER_INSTRUCTION)).find(
    (contract) => contract.contractId === instructionId,
  );
  if (instruction === undefined) throw new HttpError(404, `no pending transfer instruction ${instructionId}`);
  // The locked funding, which the receiver's validator does not see. The admin and the sender do.
  const funding = await fundingFor(registry, instructionOf(instruction));
  const excludeDebugFields = body["excludeDebugFields"] === true;
  return { choiceContextData: { values: {} }, disclosedContracts: funding.map((contract) => disclosedContract(contract, undefined, excludeDebugFields)) };
}

// ---------------------------------------------------------------------------------------------
// The UI's accounts, when it acts through this backend

function accounts(): Map<string, Account> {
  const all = new Map<string, Account>([["registry-admin", registry]]);
  for (const [name, holder] of Object.entries(config.accounts)) all.set(name, holder);
  return all;
}

function directory() {
  return {
    admin: registry.party,
    instrument: { admin: registry.party, ...INSTRUMENT_INFO },
    burnAccount: BURN_ACCOUNT,
    accounts: [...accounts()].map(([name, actor]) => ({ name, party: actor.party, app: actor.app, role: actor.party === registry.party ? "admin" : "holder" })),
  };
}

function actorNamed(name: string): Account {
  const actor = accounts().get(name);
  if (actor === undefined) throw new HttpError(404, `no account ${name}`);
  return actor;
}

// The reads the UI makes, and nothing that changes the ledger: its commands go through execute.
const READS: readonly { method: "get" | "post"; resource: string }[] = [
  { method: "get", resource: "/v2/state/ledger-end" },
  { method: "post", resource: "/v2/state/active-contracts-page" },
];

async function ledgerAs(name: string, body: Record<string, unknown>) {
  const method = String(body["requestMethod"] ?? "").toLowerCase();
  const resource = String(body["resource"] ?? "");
  if (!READS.some((read) => read.method === method && read.resource === resource)) throw new HttpError(403, `${method.toUpperCase()} ${resource} is not a read this backend passes on`);
  return readerOf(actorNamed(name))(method as "get" | "post", resource, body["body"]);
}

function isCommand(value: unknown): value is Command {
  if (typeof value !== "object" || value === null) return false;
  const keys = Object.keys(value);
  return keys.length === 1 && (keys[0] === "CreateCommand" || keys[0] === "ExerciseCommand");
}

async function executeAs(name: string, body: Record<string, unknown>) {
  const commands = body["commands"];
  if (!Array.isArray(commands) || commands.length === 0 || !commands.every(isCommand)) throw new HttpError(400, "commands must be CreateCommand and ExerciseCommand objects");
  const disclosed = Array.isArray(body["disclosedContracts"]) ? (body["disclosedContracts"] as Disclosure[]) : [];
  return submit(actorNamed(name), commands, disclosed);
}

// ---------------------------------------------------------------------------------------------
// HTTP

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
};

function send(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}

async function bodyOf(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > 1_000_000) throw new HttpError(413, "request body over 1 MB");
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "the body must be a JSON object");
  }
}

// Pages from this machine only, so a site elsewhere cannot use the ledger access tokens this backend holds.
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.localhost)(:\d+)?$/i;
function fromThisMachine(request: IncomingMessage): boolean {
  if (!LOOPBACK.test(request.headers.host ?? "")) return false;
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  try {
    return LOOPBACK.test(new URL(origin).host);
  } catch {
    return false;
  }
}

async function serveUi(path: string, response: ServerResponse): Promise<void> {
  const file = resolve(UI, "." + path);
  const inside = file === UI || file.startsWith(UI + sep);
  const candidates = inside && extname(file) !== "" ? [file, join(UI, "index.html")] : [join(UI, "index.html")];
  for (const candidate of candidates) {
    try {
      const content = await readFile(candidate);
      response.writeHead(200, { "content-type": TYPES[extname(candidate)] ?? "application/octet-stream" });
      response.end(content);
      return;
    } catch {
      // Next candidate.
    }
  }
  response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  response.end("The UI is not built. Build it with `npm run ui:build`, or run `npm run ui` for its dev server.\n");
}

async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? "/", "http://localhost");
  const path = url.pathname;
  const method = request.method ?? "GET";
  let match: RegExpMatchArray | null;

  if (method === "GET" && path === "/registry/metadata/v1/info") return send(response, 200, { adminId: registry.party, supportedApis: SUPPORTED_APIS });
  if (method === "GET" && path === "/registry/metadata/v1/instruments") return send(response, 200, { instruments: [await instrument()] });
  if (method === "GET" && (match = path.match(/^\/registry\/metadata\/v1\/instruments\/([^/]+)$/)) !== null) {
    if (decodeURIComponent(match[1]!) !== INSTRUMENT) throw new HttpError(404, `no instrument ${decodeURIComponent(match[1]!)}`);
    return send(response, 200, await instrument());
  }
  if (method === "POST" && path === "/registry/transfer-instruction/v2/transfer-factory") return send(response, 200, await transferFactory(await bodyOf(request)));
  if (method === "POST" && (match = path.match(/^\/registry\/transfer-instruction\/v2\/([^/]+)\/choice-contexts\/(accept|reject|withdraw)$/)) !== null)
    return send(response, 200, await choiceContext(decodeURIComponent(match[1]!), await bodyOf(request)));

  if (method === "GET" && path === "/app/directory") return send(response, 200, directory());
  if (method === "POST" && (match = path.match(/^\/app\/as\/([^/]+)\/(ledger|execute)$/)) !== null) {
    const name = decodeURIComponent(match[1]!);
    const body = await bodyOf(request);
    return send(response, 200, match[2] === "ledger" ? await ledgerAs(name, body) : await executeAs(name, body));
  }

  if (path.startsWith("/registry/") || path.startsWith("/app/")) throw new HttpError(404, `no route ${method} ${path}`);
  if (method !== "GET") throw new HttpError(405, `${method} is not allowed here`);
  return serveUi(path, response);
}

const server = createServer((request, response) => {
  if (!fromThisMachine(request)) return send(response, 403, { error: "this backend answers pages from this machine only" });
  route(request, response).catch((error: unknown) => {
    if (error instanceof HttpError) return send(response, error.status, { error: error.message });
    // The node's refusal, such as a Daml error, goes back to the UI as it is.
    if (error instanceof LedgerError) return send(response, 502, { error: error.message });
    console.error(error);
    send(response, 500, { error: error instanceof Error ? error.message : String(error) });
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Token registry backend on http://127.0.0.1:${PORT}`);
  console.log(`  registry admin ${registry.party.slice(0, 32)}…, on ${registry.jsonApi}`);
  console.log(`  accounts: ${Object.keys(config.accounts).join(", ")}`);
});
