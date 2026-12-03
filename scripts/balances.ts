// Each account's DEMO, read from its own wallet's validator: what it can spend, what is locked in
// pending transfers, and the transfers waiting for it to accept.
//
//   node scripts/balances.ts

import { active } from "./ledger.ts";
import { INSTRUMENT, TOKEN_TRANSFER_INSTRUCTION, holdingOf, holdingsOf, instructionOf, isLocked, loadConfig, run } from "./token.ts";

run(async () => {
  const config = await loadConfig();
  const rows: string[][] = [["account", "wallet", "available", "locked", "waiting for it"]];
  for (const [name, owner] of Object.entries(config.accounts)) {
    const holdings = await holdingsOf(owner, config.registry.party);
    const sum = (locked: boolean) =>
      holdings
        .filter((holding) => isLocked(holding) === locked)
        .reduce((total, holding) => total + Number(holdingOf(holding).amount), 0)
        .toFixed(2);
    const waiting = (await active(owner, TOKEN_TRANSFER_INSTRUCTION)).filter((contract) => instructionOf(contract).transfer.receiver.owner === owner.party);
    rows.push([
      name,
      owner.app,
      sum(false),
      sum(true),
      waiting.length === 0 ? "-" : waiting.map((contract) => Number(instructionOf(contract).transfer.amount).toFixed(2)).join(", "),
    ]);
  }
  const widths = rows[0]!.map((_, column) => Math.max(...rows.map((row) => row[column]!.length)));
  for (const row of rows) console.log(row.map((cell, column) => cell.padEnd(widths[column]!)).join("  "));
  console.log(`\nAmounts in ${INSTRUMENT}, issued by the registry.`);
});
