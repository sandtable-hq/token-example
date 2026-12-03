import { useState, type ReactNode } from "react";
import type { Directory } from "./registry.ts";

// Runs an action that ends in a transaction: what it is, the action, and what to say once it ran.
export type Action = (what: string, run: () => Promise<string>, done: string) => Promise<void>;

export interface Notice {
  kind: "ok" | "error" | "waiting" | "info";
  text: string;
  updateId?: string;
}

// Names for parties: the example's account names, and the app each one is in.
export class Names {
  readonly #byParty: Map<string, { name: string; app: string }>;
  readonly directory: Directory;
  constructor(directory: Directory) {
    this.directory = directory;
    this.#byParty = new Map(directory.accounts.map((account) => [account.party, { name: account.name, app: account.app }]));
  }
  of(party: string): { name: string; app: string } | undefined {
    return this.#byParty.get(party);
  }
  // The holders, to send to or mint for: every account but the admin and the one given.
  holders(except?: string) {
    return this.directory.accounts.filter((account) => account.role === "holder" && account.party !== except);
  }
}

export const short = (party: string) => {
  const [hint, fingerprint] = party.split("::");
  return fingerprint === undefined ? party : `${hint}::${fingerprint.slice(0, 8)}…`;
};

export function PartyName({ party, names, idOnly = false }: { party: string; names: Names; idOnly?: boolean }) {
  const known = names.of(party);
  if (idOnly || known === undefined)
    return (
      <code className="party" title={party}>
        {short(party)}
      </code>
    );
  return (
    <span className="party-name" title={party}>
      {known.name}
      <span className="app-tag">{known.app}</span>
    </span>
  );
}

export function Amount({ value, symbol }: { value: number; symbol?: string }) {
  return (
    <span className="amount">
      {value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
      {symbol !== undefined && <span className="symbol"> {symbol}</span>}
    </span>
  );
}

export function Card({ title, hint, children, className = "" }: { title: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      <h2>{title}</h2>
      {hint !== undefined && <p className="muted small hint">{hint}</p>}
      {children}
    </section>
  );
}

export function NoticeBar({ notice, onClose }: { notice: Notice | null; onClose: () => void }) {
  if (notice === null) return null;
  return (
    <div className={`notice notice-${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
      {notice.kind === "waiting" && <span className="spinner" aria-hidden="true" />}
      <span className="notice-text">
        {notice.text}
        {notice.updateId !== undefined && <span className="muted small"> Update {notice.updateId.slice(0, 12)}…</span>}
      </span>
      {notice.kind !== "waiting" && (
        <button className="quiet close" aria-label="Dismiss" onClick={onClose}>
          ×
        </button>
      )}
    </div>
  );
}

// A party to send to: one of the example's accounts, or any party id.
export function PartyPicker({ names, except, value, onChange, id }: { names: Names; except?: string; value: string; onChange: (party: string) => void; id: string }) {
  const holders = names.holders(except);
  const [other, setOther] = useState(false);
  const known = holders.some((holder) => holder.party === value);
  return (
    <div className="picker">
      <select
        id={id}
        value={other || (!known && value !== "") ? "other" : value}
        onChange={(event) => {
          if (event.target.value === "other") {
            setOther(true);
            onChange("");
          } else {
            setOther(false);
            onChange(event.target.value);
          }
        }}
      >
        <option value="" disabled>
          Choose an account
        </option>
        {holders.map((holder) => (
          <option key={holder.party} value={holder.party}>
            {holder.name} ({holder.app})
          </option>
        ))}
        <option value="other">Another party id…</option>
      </select>
      {(other || (!known && value !== "")) && (
        <input aria-label="Party id" placeholder="party::1220…" value={value} onChange={(event) => onChange(event.target.value.trim())} spellCheck={false} />
      )}
    </div>
  );
}

// An amount field that says when the amount is not one it can send.
export function amountProblem(text: string, available?: number): string | null {
  if (text.trim() === "") return "";
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) return "Enter an amount above 0.";
  if (!/^\d+(\.\d{1,2})?$/.test(text.trim())) return "At most 2 decimals.";
  if (available !== undefined && value > available) return `More than the ${available.toFixed(2)} available.`;
  return null;
}
