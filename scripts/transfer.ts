// Moves DEMO from one account to another, through the registry's transfer factory.
//
//   node scripts/transfer.ts <from> <to> <amount> [--pending]
//   node scripts/transfer.ts alice bob 10       # within Wallet A
//   node scripts/transfer.ts alice carol 25     # from Wallet A to Wallet B
//
// 1. The sender's wallet picks unlocked holdings that cover the amount and exercises
//    TransferFactory_Transfer on the registry's rules contract, which the registry discloses to it.
//    That locks the funding and creates a pending transfer instruction.
// 2. The receiver's wallet accepts it (TransferInstruction_Accept), with the locked funding the
//    registry discloses. With --pending, it is left for the receiver, and shows as pending.

import { active, disclosure, exercise } from "./ledger.ts";
import {
  INSTRUMENT,
  TOKEN_TRANSFER_INSTRUCTION,
  TRANSFER_FACTORY,
  TRANSFER_INSTRUCTION,
  account,
  accountOf,
  emptyExtraArgs,
  fundingFor,
  holdingsOf,
  instructionOf,
  loadConfig,
  pickInputs,
  registryRules,
  transferArgument,
  run,
} from "./token.ts";

run(async () => {
  const [fromName, toName, amountText, ...flags] = process.argv.slice(2);
  if (fromName === undefined || toName === undefined || amountText === undefined || Number.isNaN(Number(amountText))) {
    console.error("Usage: node scripts/transfer.ts <from> <to> <amount> [--pending]");
    process.exit(2);
  }
  const amount = Number(amountText);
  const config = await loadConfig();
  const registry = config.registry;
  const from = accountOf(config, fromName);
  const to = accountOf(config, toName);

  const rules = await registryRules(registry);
  if (rules === null) throw new Error("the registry has no rules contract yet: run node scripts/setup.ts first");

  // The sender's unlocked holdings that cover the amount, and the factory's argument.
  let inputs: string[];
  try {
    inputs = pickInputs(await holdingsOf(from, registry.party), amount);
  } catch (error) {
    throw new Error(`${fromName} holds ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  await exercise(from, {
    templateId: TRANSFER_FACTORY,
    contractId: rules.contractId,
    choice: "TransferFactory_Transfer",
    argument: transferArgument({ sender: from.party, receiver: account(to.party), amount, admin: registry.party, inputs }),
    disclosed: [disclosure(rules)],
  });
  console.log(`${fromName} (${from.app}) sent ${amount} ${INSTRUMENT} to ${toName} (${to.app}): pending until ${toName} accepts`);

  if (flags.includes("--pending")) return;

  for (const instruction of await active(to, TOKEN_TRANSFER_INSTRUCTION)) {
    const state = instructionOf(instruction);
    if (state.transfer.receiver.owner !== to.party || state.transfer.sender.owner !== from.party) continue;
    await exercise(to, {
      templateId: TRANSFER_INSTRUCTION,
      contractId: instruction.contractId,
      choice: "TransferInstruction_Accept",
      argument: { actors: [to.party], extraArgs: emptyExtraArgs },
      disclosed: await fundingFor(registry, state),
    });
    console.log(`${toName} accepted ${Number(state.transfer.amount)} ${INSTRUMENT} from ${fromName}`);
  }
});
