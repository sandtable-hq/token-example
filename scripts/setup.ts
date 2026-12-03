// Launches the registry and issues the starting balances. Safe to run again: each step looks first.
//
//   node scripts/setup.ts [amount]       # default 1000 DEMO to each account
//
// 1. The registry admin creates the registry's rules contract, TokenRules, once.
// 2. For each wallet account that holds no DEMO yet and has no pending offer, the admin offers a
//    mint: a pending transfer from the CIP-0112 mint account (TokenRules_OfferMint).
// 3. Each account accepts its pending mint offers from its own wallet's validator
//    (TransferInstruction_Accept), which creates its holding.

import { active, create, exercise } from "./ledger.ts";
import {
  INSTRUMENT,
  TOKEN_RULES,
  TOKEN_TRANSFER_INSTRUCTION,
  TRANSFER_INSTRUCTION,
  account,
  decimal,
  emptyExtraArgs,
  fundingFor,
  holdingsOf,
  instructionOf,
  isMintOffer,
  loadConfig,
  registryRules,
  relTime,
  window,
  run,
} from "./token.ts";

run(async () => {
  const amount = process.argv[2] ?? "1000";
  const config = await loadConfig();
  const registry = config.registry;

  let rules = await registryRules(registry);
  if (rules === null) {
    await create(registry, TOKEN_RULES, {
      config: { admin: registry.party, maxTTL: relTime(90 * 24 * 3600), lockGrace: relTime(3600) },
    });
    rules = await registryRules(registry);
    if (rules === null) throw new Error("the rules contract was created, but the registry does not see it");
    console.log(`Created the registry's rules contract ${rules.contractId.slice(0, 16)}… as registry-admin`);
  } else console.log(`The registry's rules contract is there: ${rules.contractId.slice(0, 16)}…`);

  for (const [name, owner] of Object.entries(config.accounts)) {
    const held = await holdingsOf(owner, registry.party);
    const incoming = (await active(owner, TOKEN_TRANSFER_INSTRUCTION)).filter((contract) => {
      const state = instructionOf(contract);
      return state.transfer.receiver.owner === owner.party && isMintOffer(state);
    });
    if (held.length === 0 && incoming.length === 0) {
      await exercise(registry, {
        templateId: TOKEN_RULES,
        contractId: rules.contractId,
        choice: "TokenRules_OfferMint",
        argument: { receiver: account(owner.party), instrumentId: INSTRUMENT, amount: decimal(amount), ...window(), reason: "initial supply" },
      });
      console.log(`Offered ${amount} ${INSTRUMENT} to ${name} (${owner.app})`);
    }
    // Accept the pending mint offers to this account, and nothing else: a transfer from another
    // account is that account's business and its receiver's.
    for (const offer of await active(owner, TOKEN_TRANSFER_INSTRUCTION)) {
      const state = instructionOf(offer);
      if (state.transfer.receiver.owner !== owner.party || !isMintOffer(state)) continue;
      await exercise(owner, {
        templateId: TRANSFER_INSTRUCTION,
        contractId: offer.contractId,
        choice: "TransferInstruction_Accept",
        argument: { actors: [owner.party], extraArgs: emptyExtraArgs },
        disclosed: await fundingFor(registry, state),
      });
      console.log(`${name} accepted ${Number(state.transfer.amount)} ${INSTRUMENT}`);
    }
  }

  console.log("Done. Balances: node scripts/balances.ts");
});
