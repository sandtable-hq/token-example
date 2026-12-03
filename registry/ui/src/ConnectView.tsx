import { useEffect, useState } from "react";
import { preloadWallet, type DirectoryAccount } from "./ports.ts";
import type { Directory } from "./registry.ts";
import { Card, type Names } from "./parts.tsx";

export function ConnectView({
  directory,
  names,
  lastWalletUrl,
  onWallet,
  onBackend,
}: {
  directory: Directory;
  names: Names;
  lastWalletUrl: string;
  onWallet: (url: string) => Promise<void>;
  onBackend: (account: DirectoryAccount) => void;
}) {
  const [url, setUrl] = useState(lastWalletUrl);
  const [connecting, setConnecting] = useState(false);
  const valid = /^https?:\/\/[^/]+\/.+/.test(url.trim());
  useEffect(preloadWallet, []);

  // The accounts, by the app whose validator hosts them, the registry first.
  const apps = new Map<string, DirectoryAccount[]>();
  for (const account of [...directory.accounts].sort((a, b) => (a.role === b.role ? 0 : a.role === "admin" ? -1 : 1)))
    apps.set(account.app, [...(apps.get(account.app) ?? []), account]);

  return (
    <div className="connect">
      <div className="intro">
        <h2>Connect as a party</h2>
        <p>
          What you can do depends on who you are. The <strong>registry admin</strong> mints tokens and confirms burns. A <strong>holder</strong> sees its balance,
          sends tokens to other holders, in its own wallet or another, asks to burn, and accepts what it is sent.
        </p>
      </div>
      <div className="grid two">
        <Card title="With your wallet" hint="CIP-103: the page talks to the validator through a wallet, which holds the ledger access token.">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setConnecting(true);
              void onWallet(url.trim()).finally(() => setConnecting(false));
            }}
          >
            <label htmlFor="wallet-url">Wallet URL</label>
            <input id="wallet-url" placeholder="http://127.0.0.1:52011/api/v0/dapp" value={url} onChange={(event) => setUrl(event.target.value)} spellCheck={false} />
            <p className="muted small">
              Copy it from Sandtable's <strong>Wallet</strong> screen, <strong>Connect a dApp</strong> tab. You approve the connection there, and pick the account this page
              acts as: its primary account. You approve each transaction there too.
            </p>
            <button type="submit" disabled={!valid || connecting}>
              {connecting ? "Waiting for your approval…" : "Connect wallet"}
            </button>
          </form>
        </Card>
        <Card title="As an example account" hint="Through the registry's backend, which logs in to the ledger as each account with the access tokens in scripts/config.json, as a custodial wallet would. Actions run without asking you.">
          <div className="accounts">
            {[...apps].map(([app, accounts]) => (
              <div key={app} className="account-group">
                <div className="muted small group-name">{app}</div>
                {accounts.map((account) => (
                  <button key={account.name} className="account" onClick={() => onBackend(account)}>
                    <span>{account.name}</span>
                    <span className="muted small">{account.role === "admin" ? "Registry admin" : "Holder"}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
          <p className="muted small">{names.directory.accounts.length} accounts, from <code>scripts/config.json</code>.</p>
        </Card>
      </div>
    </div>
  );
}
