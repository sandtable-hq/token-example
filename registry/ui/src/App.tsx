import { useCallback, useEffect, useRef, useState } from "react";
import { backendPort, connectWallet, restoreWallet, type DirectoryAccount, type Port } from "./ports.ts";
import { directory as loadDirectory, instrumentInfo, snapshot as loadSnapshot, type Directory, type Instrument, type Snapshot } from "./registry.ts";
import { AdminView } from "./AdminView.tsx";
import { HolderView } from "./HolderView.tsx";
import { ConnectView } from "./ConnectView.tsx";
import { Amount, Names, NoticeBar, PartyName, type Action, type Notice } from "./parts.tsx";

// What this page remembers between visits: how it last connected.
type Saved = { mode: "wallet"; url: string } | { mode: "backend"; name: string };
const SAVED = "token-registry.connection";
function saved(): Saved | null {
  try {
    return JSON.parse(localStorage.getItem(SAVED) ?? "null") as Saved | null;
  } catch {
    return null;
  }
}
function save(value: Saved | null): void {
  try {
    if (value === null) localStorage.removeItem(SAVED);
    else localStorage.setItem(SAVED, JSON.stringify(value));
  } catch {
    // Private windows may refuse storage: the page then forgets, and works.
  }
}

export function App() {
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [instrument, setInstrument] = useState<Instrument | null>(null);
  const [unreachable, setUnreachable] = useState<string | null>(null);
  const [port, setPort] = useState<Port | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);

  // The registry and its accounts, from the backend.
  useEffect(() => {
    Promise.all([loadDirectory(), instrumentInfo()]).then(
      ([loadedDirectory, loadedInstrument]) => {
        setDirectory(loadedDirectory);
        setInstrument(loadedInstrument);
      },
      (error: unknown) => setUnreachable(error instanceof Error ? error.message : String(error)),
    );
  }, []);

  const onWalletChange = useCallback((next: Port | null) => {
    setPort(next);
    if (next === null) setNotice({ kind: "info", text: "The wallet ended the connection." });
    else setNotice({ kind: "info", text: `The wallet switched to ${next.name}.` });
  }, []);

  // The connection of the last visit, without asking again.
  useEffect(() => {
    if (directory === null) return;
    const last = saved();
    const restore = async (): Promise<Port | null> => {
      if (last?.mode === "backend") {
        const found = directory.accounts.find((candidate) => candidate.name === last.name);
        return found === undefined ? null : backendPort(found);
      }
      if (last?.mode === "wallet") return restoreWallet(last.url, onWalletChange).catch(() => null);
      return null;
    };
    restore().then((restored) => {
      setPort(restored);
      setRestoring(false);
    });
  }, [directory, onWalletChange]);

  const connect = {
    async wallet(url: string) {
      setNotice({ kind: "waiting", text: "Approve the connection on Sandtable's Wallet screen, under Waiting for you." });
      try {
        const connected = await connectWallet(url, onWalletChange);
        save({ mode: "wallet", url });
        setPort(connected);
        setNotice(null);
      } catch (error) {
        setNotice({ kind: "error", text: `The wallet did not connect: ${error instanceof Error ? error.message : String(error)}` });
      }
    },
    backend(account: DirectoryAccount) {
      save({ mode: "backend", name: account.name });
      setPort(backendPort(account));
      setNotice(null);
    },
  };

  async function disconnect() {
    await port?.disconnect();
    save(port?.mode === "wallet" ? { mode: "wallet", url: (saved() as { url?: string } | null)?.url ?? "" } : null);
    setPort(null);
    setNotice(null);
  }

  const { snapshot, refresh, error: readError } = useSnapshot(port, directory?.admin ?? null);

  // The supply in the header, read again with each snapshot.
  useEffect(() => {
    if (snapshot !== null) instrumentInfo().then(setInstrument, () => undefined);
  }, [snapshot]);

  // Runs one action at a time, and says how it went.
  const act: Action = async (what, run, done) => {
    if (port === null) return;
    setBusy(true);
    setNotice(
      port.mode === "wallet"
        ? { kind: "waiting", text: `${what}: approve it on Sandtable's Wallet screen, under Waiting for you.` }
        : { kind: "waiting", text: `${what}…` },
    );
    try {
      const updateId = await run();
      setNotice({ kind: "ok", text: done, updateId });
      await refresh();
    } catch (error) {
      setNotice({ kind: "error", text: `${what} failed: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setBusy(false);
    }
  };

  const names = directory === null ? null : new Names(directory);
  const isAdmin = port !== null && directory !== null && port.party === directory.admin;

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="mark" aria-hidden="true">
            {instrument?.symbol.slice(0, 1) ?? "T"}
          </span>
          <div>
            <h1>Token registry</h1>
            <p className="muted">
              {instrument === null ? "…" : `${instrument.name} (${instrument.symbol})`}
              {instrument?.totalSupply !== undefined && (
                <>
                  {" · "}
                  <Amount value={Number(instrument.totalSupply)} symbol={instrument.symbol} /> issued
                </>
              )}
            </p>
          </div>
        </div>
        {port !== null && names !== null && (
          <div className="who">
            <div>
              <div className="who-name">
                {port.name}
                <span className={`badge ${isAdmin ? "badge-admin" : ""}`}>{isAdmin ? "Registry admin" : "Holder"}</span>
              </div>
              <div className="muted small">
                <PartyName party={port.party} names={names} idOnly /> · {port.mode === "wallet" ? "through your wallet (CIP-103)" : "through the registry's backend"}
              </div>
            </div>
            <button className="quiet" onClick={() => void disconnect()}>
              {port.mode === "wallet" ? "Disconnect" : "Switch account"}
            </button>
          </div>
        )}
      </header>

      <main>
        <NoticeBar notice={notice} onClose={() => setNotice(null)} />
        {unreachable !== null ? (
          <section className="card">
            <h2>The registry's backend does not answer</h2>
            <p>{unreachable}</p>
            <p>
              Start it from the example's folder, with the network up and <code>scripts/config.json</code> written: <code>npm run backend</code>.
            </p>
          </section>
        ) : directory === null || instrument === null || names === null || restoring ? (
          <p className="muted">Loading…</p>
        ) : port === null ? (
          <ConnectView directory={directory} names={names} lastWalletUrl={(saved() as { url?: string } | null)?.url ?? ""} onWallet={connect.wallet} onBackend={connect.backend} />
        ) : readError !== null && snapshot === null ? (
          <section className="card">
            <h2>Cannot read the ledger as {port.name}</h2>
            <p>{readError}</p>
          </section>
        ) : snapshot === null ? (
          <p className="muted">Reading the ledger…</p>
        ) : isAdmin ? (
          <AdminView port={port} snapshot={snapshot} instrument={instrument} names={names} act={act} busy={busy} />
        ) : (
          <HolderView port={port} admin={directory.admin} snapshot={snapshot} instrument={instrument} names={names} act={act} busy={busy} />
        )}
      </main>

      <footer className="muted small">
        OpenZeppelin's CIP-112 token, through the Token Standard's registry API. Every action is a Daml transaction on your local network: see it in Sandtable's Ledger
        screen.
      </footer>
    </div>
  );
}

// What the connected party sees, read again every few seconds and after each action.
function useSnapshot(port: Port | null, admin: string | null) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<Port | null>(port);
  current.current = port;

  const refresh = useCallback(async () => {
    if (port === null || admin === null) return;
    try {
      const next = await loadSnapshot(port, admin);
      if (current.current === port) {
        setSnapshot(next);
        setError(null);
      }
    } catch (failure) {
      if (current.current === port) setError(failure instanceof Error ? failure.message : String(failure));
    }
  }, [port, admin]);

  useEffect(() => {
    setSnapshot(null);
    setError(null);
    if (port === null) return;
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => clearInterval(timer);
  }, [port, refresh]);

  return { snapshot, refresh, error };
}
