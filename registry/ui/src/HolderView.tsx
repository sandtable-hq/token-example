import { useState } from "react";
import { account } from "../../../shared/token.ts";
import type { Port } from "./ports.ts";
import { answer, burn, send, type Instruction, type Instrument, type Snapshot } from "./registry.ts";
import { Amount, Card, PartyName, PartyPicker, amountProblem, type Action, type Names } from "./parts.tsx";

interface Props {
  port: Port;
  admin: string;
  snapshot: Snapshot;
  instrument: Instrument;
  names: Names;
  act: Action;
  busy: boolean;
}

export function HolderView({ port, admin, snapshot, instrument, names, act, busy }: Props) {
  const symbol = instrument.symbol;
  const label = (party: string) => names.of(party)?.name ?? "that party";

  return (
    <div className="grid">
      <section className="card balance">
        <div>
          <div className="muted small">Available</div>
          <div className="big">
            <Amount value={snapshot.available} symbol={symbol} />
          </div>
        </div>
        <div className="balance-side">
          <div className="muted small">Locked in pending transfers</div>
          <Amount value={snapshot.locked} symbol={symbol} />
        </div>
      </section>

      {snapshot.incoming.length > 0 && (
        <Card title={`Waiting for you (${snapshot.incoming.length})`} hint="Accepting creates your holding. Rejecting gives the tokens back to the sender." className="attention">
          <ul className="rows">
            {snapshot.incoming.map((item) => (
              <li key={item.contractId}>
                <div className="row-main">
                  <Amount value={Number(item.state.transfer.amount)} symbol={symbol} />
                  <span className="muted">
                    {item.kind === "mint" ? (
                      "newly minted, from the registry"
                    ) : (
                      <>
                        from <PartyName party={item.state.transfer.sender.owner ?? ""} names={names} />
                      </>
                    )}
                  </span>
                </div>
                <div className="row-actions">
                  <button
                    disabled={busy}
                    onClick={() => void act("Accepting", () => answer(port, item.contractId, "accept"), `Accepted ${Number(item.state.transfer.amount).toFixed(2)} ${symbol}.`)}
                  >
                    Accept
                  </button>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => void act("Rejecting", () => answer(port, item.contractId, "reject"), "Rejected: the tokens went back.")}
                  >
                    Reject
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid two">
        <SendCard port={port} admin={admin} snapshot={snapshot} symbol={symbol} names={names} act={act} busy={busy} label={label} />
        <BurnCard port={port} admin={admin} snapshot={snapshot} symbol={symbol} act={act} busy={busy} />
      </div>

      <Card title="Sent, waiting for an answer" hint="The amount stays locked until the receiver answers. Withdraw to get it back.">
        {snapshot.outgoing.length === 0 ? <p className="muted">Nothing pending.</p> : <Outgoing items={snapshot.outgoing} port={port} symbol={symbol} names={names} act={act} busy={busy} />}
      </Card>
    </div>
  );
}

function SendCard({ port, admin, snapshot, symbol, names, act, busy, label }: Omit<Props, "instrument"> & { symbol: string; label: (party: string) => string }) {
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const problem = amountProblem(amount, snapshot.available);
  const ready = to.includes("::") && problem === null;
  return (
    <Card title="Send" hint="The receiver accepts it from their own wallet, in this app or another.">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          const value = Number(amount);
          void act("Sending", () => send(port, admin, snapshot.holdings, account(to), value), `Sent ${value.toFixed(2)} ${symbol} to ${label(to)}. It waits for them to accept.`).then(
            () => setAmount(""),
          );
        }}
      >
        <label htmlFor="send-to">To</label>
        <PartyPicker id="send-to" names={names} except={port.party} value={to} onChange={setTo} />
        <label htmlFor="send-amount">Amount</label>
        <input id="send-amount" inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} />
        {problem !== null && problem !== "" && <p className="field-error">{problem}</p>}
        <button type="submit" disabled={!ready || busy}>
          Send
        </button>
      </form>
    </Card>
  );
}

function BurnCard({ port, admin, snapshot, symbol, act, busy }: Omit<Props, "instrument" | "names"> & { symbol: string }) {
  const [amount, setAmount] = useState("");
  const problem = amountProblem(amount, snapshot.available);
  return (
    <Card title="Burn" hint="A transfer to the token standard's burn account. The registry admin confirms it, and the tokens are gone.">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (problem !== null) return;
          const value = Number(amount);
          void act("Asking to burn", () => burn(port, admin, snapshot.holdings, value), `Asked to burn ${value.toFixed(2)} ${symbol}. It waits for the registry admin.`).then(() =>
            setAmount(""),
          );
        }}
      >
        <label htmlFor="burn-amount">Amount</label>
        <input id="burn-amount" inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} />
        {problem !== null && problem !== "" && <p className="field-error">{problem}</p>}
        <button type="submit" className="danger" disabled={problem !== null || busy}>
          Ask to burn
        </button>
      </form>
    </Card>
  );
}

function Outgoing({ items, port, symbol, names, act, busy }: { items: Instruction[]; port: Port; symbol: string; names: Names; act: Action; busy: boolean }) {
  return (
    <ul className="rows">
      {items.map((item) => (
        <li key={item.contractId}>
          <div className="row-main">
            <Amount value={Number(item.state.transfer.amount)} symbol={symbol} />
            <span className="muted">
              {item.kind === "burn" ? (
                "to burn, waiting for the registry admin"
              ) : (
                <>
                  to <PartyName party={item.state.transfer.receiver.owner ?? ""} names={names} />, waiting for them
                </>
              )}
            </span>
          </div>
          <div className="row-actions">
            <button
              className="secondary"
              disabled={busy}
              onClick={() => void act("Withdrawing", () => answer(port, item.contractId, "withdraw"), "Withdrawn: the tokens are available again.")}
            >
              Withdraw
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}
