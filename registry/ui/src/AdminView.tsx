import { useState, type ReactNode } from "react";
import type { Port } from "./ports.ts";
import { answer, launch, offerMint, type Instruction, type Instrument, type Snapshot } from "./registry.ts";
import { Amount, Card, PartyName, PartyPicker, amountProblem, type Action, type Names } from "./parts.tsx";

interface Props {
  port: Port;
  snapshot: Snapshot;
  instrument: Instrument;
  names: Names;
  act: Action;
  busy: boolean;
}

export function AdminView({ port, snapshot, instrument, names, act, busy }: Props) {
  const symbol = instrument.symbol;
  const supply = snapshot.holders.reduce((total, holder) => total + holder.available + holder.locked, 0);

  if (snapshot.rules === null)
    return (
      <Card title="Launch the registry" hint="The registry has no rules contract yet.">
        <p>
          The rules contract is the registry's entry point: wallets exercise its transfer factory to send {symbol}, and you exercise it to mint. You sign it alone, and the
          registry's backend hands it to wallets as a disclosure.
        </p>
        <button disabled={busy} onClick={() => void act("Launching the registry", () => launch(port), "The registry is launched. Mint some tokens.")}>
          Launch the registry
        </button>
      </Card>
    );

  return (
    <div className="grid">
      <section className="stats">
        <Stat label="Supply" value={<Amount value={supply} symbol={symbol} />} />
        <Stat label="Holders" value={snapshot.holders.length} />
        <Stat label="Burns to confirm" value={snapshot.burnRequests.length} attention={snapshot.burnRequests.length > 0} />
        <Stat label="Mint offers out" value={snapshot.mintOffers.length} />
      </section>

      {snapshot.burnRequests.length > 0 && (
        <Card title="Burns to confirm" hint="Confirming archives the locked tokens. Rejecting gives them back to the holder." className="attention">
          <Rows
            items={snapshot.burnRequests}
            symbol={symbol}
            describe={(item) => (
              <>
                from <PartyName party={item.state.transfer.sender.owner ?? ""} names={names} />
              </>
            )}
            actions={(item) => (
              <>
                <button
                  className="danger"
                  disabled={busy}
                  onClick={() => void act("Burning", () => answer(port, item.contractId, "accept"), `Burned ${Number(item.state.transfer.amount).toFixed(2)} ${symbol}.`)}
                >
                  Burn
                </button>
                <button className="secondary" disabled={busy} onClick={() => void act("Rejecting the burn", () => answer(port, item.contractId, "reject"), "Rejected: the holder has the tokens back.")}>
                  Reject
                </button>
              </>
            )}
          />
        </Card>
      )}

      <div className="grid two">
        <MintCard port={port} snapshot={snapshot} symbol={symbol} names={names} act={act} busy={busy} />
        <Card title="Mint offers out" hint="Each waits for its receiver to accept it from their wallet.">
          {snapshot.mintOffers.length === 0 ? (
            <p className="muted">None.</p>
          ) : (
            <Rows
              items={snapshot.mintOffers}
              symbol={symbol}
              describe={(item) => (
                <>
                  to <PartyName party={item.state.transfer.receiver.owner ?? ""} names={names} />
                </>
              )}
              actions={(item) => (
                <button className="secondary" disabled={busy} onClick={() => void act("Withdrawing the offer", () => answer(port, item.contractId, "withdraw"), "Offer withdrawn.")}>
                  Withdraw
                </button>
              )}
            />
          )}
        </Card>
      </div>

      <Card title="Holders" hint="You sign every holding of your token, so your validator sees them all.">
        {snapshot.holders.length === 0 ? (
          <p className="muted">Nobody holds {symbol} yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Holder</th>
                <th className="num">Available</th>
                <th className="num">Locked</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.holders.map((holder) => (
                <tr key={holder.party}>
                  <td>
                    <PartyName party={holder.party} names={names} />
                  </td>
                  <td className="num">
                    <Amount value={holder.available} />
                  </td>
                  <td className="num">
                    <Amount value={holder.locked} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {snapshot.transfers.length > 0 && (
        <Card title="Transfers between holders" hint="Pending until their receivers answer. Only the holders act on them.">
          <Rows
            items={snapshot.transfers}
            symbol={symbol}
            describe={(item) => (
              <>
                <PartyName party={item.state.transfer.sender.owner ?? ""} names={names} /> to <PartyName party={item.state.transfer.receiver.owner ?? ""} names={names} />
              </>
            )}
          />
        </Card>
      )}
    </div>
  );
}

function MintCard({ port, snapshot, symbol, names, act, busy }: Omit<Props, "instrument"> & { symbol: string }) {
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("issuance");
  const problem = amountProblem(amount);
  const ready = to.includes("::") && problem === null && snapshot.rules !== null;
  return (
    <Card title="Mint" hint="An offer of new tokens. They exist once the receiver accepts it.">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready || snapshot.rules === null) return;
          const value = Number(amount);
          const name = names.of(to)?.name ?? "that party";
          void act("Offering a mint", () => offerMint(port, snapshot.rules!, to, value, reason.trim() || "issuance"), `Offered ${value.toFixed(2)} ${symbol} to ${name}. It waits for them to accept.`).then(
            () => setAmount(""),
          );
        }}
      >
        <label htmlFor="mint-to">To</label>
        <PartyPicker id="mint-to" names={names} value={to} onChange={setTo} />
        <label htmlFor="mint-amount">Amount</label>
        <input id="mint-amount" inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} />
        {problem !== null && problem !== "" && <p className="field-error">{problem}</p>}
        <label htmlFor="mint-reason">Reason</label>
        <input id="mint-reason" value={reason} onChange={(event) => setReason(event.target.value)} />
        <button type="submit" disabled={!ready || busy}>
          Offer {amount.trim() === "" ? "" : `${amount} `}
          {symbol}
        </button>
      </form>
    </Card>
  );
}

function Stat({ label, value, attention = false }: { label: string; value: ReactNode; attention?: boolean }) {
  return (
    <div className={`stat ${attention ? "stat-attention" : ""}`}>
      <div className="muted small">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  );
}

function Rows({
  items,
  symbol,
  describe,
  actions,
}: {
  items: Instruction[];
  symbol: string;
  describe: (item: Instruction) => ReactNode;
  actions?: (item: Instruction) => ReactNode;
}) {
  return (
    <ul className="rows">
      {items.map((item) => (
        <li key={item.contractId}>
          <div className="row-main">
            <Amount value={Number(item.state.transfer.amount)} symbol={symbol} />
            <span className="muted">{describe(item)}</span>
          </div>
          {actions !== undefined && <div className="row-actions">{actions(item)}</div>}
        </li>
      ))}
    </ul>
  );
}
