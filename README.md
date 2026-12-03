# Token example

A token registry and two wallet providers on a local Canton network, run with Sandtable. The
registry issues a token built on OpenZeppelin's CIP-112 implementation, `openzeppelin-token-cip112-v1`
(Token Standard V2), and the two wallets' parties hold it and send it to each other, within a wallet
and across wallets.

Each app is described in an app spec of its own, as it would be in its own repository, and
`sandtable.json` composes the three on one synchronizer:

| App                        | Validator  | Parties          | Users                   |
| -------------------------- | ---------- | ---------------- | ----------------------- |
| `registry`, Token registry | `registry` | `registry-admin` | `registry-app`          |
| `wallet-a`, Wallet A       | `wallet-a` | `alice`, `bob`   | `alice-app`, `bob-app`  |
| `wallet-b`, Wallet B       | `wallet-b` | `carol`, `dave`  | `carol-app`, `dave-app` |

Every validator gets the token's DAR, because a validator hosts holders of a token only with its
package. The seed creates the parties and their users, each user acting as its party, with it as
primary party, so Sandtable's CIP-103 wallet offers them as accounts too.

## What you need

- Sandtable, as its `sandtable` command, and Node 22.18 or newer.
- Docker with about 5 GB of memory for the network: an SV and three validators.
- To build the token's DAR, until OpenZeppelin publishes releases: dpm and Java 21, and a checkout of
  https://github.com/OpenZeppelin/canton-contracts.

## Run it

Build the token's DAR into `dars/`, from a checkout of OpenZeppelin's library next to this folder:

```sh
git clone https://github.com/OpenZeppelin/canton-contracts.git ../canton-contracts
(cd ../canton-contracts && dpm install)   # the Daml SDK the library pins, once
node scripts/build-dar.ts ../canton-contracts
```

Then, from this folder, start the network:

```sh
sandtable start .
```

It checks the four spec files and the DAR they name, starts Sandtable, and asks before it brings the
network up. The first time, Docker downloads the images, and the SV takes about
two minutes before the validators join. Leave it running.

In another terminal, from this folder, write the scripts' configuration: each account's JSON Ledger
API, party id, and a ledger access token for its user. Party ids differ on every new network, so write it again
after you create the network anew.

```sh
sandtable env --template scripts/config.json.tmpl --out scripts/config.json
```

Then launch the registry, issue 1000 DEMO to each account, and move some around:

```sh
node scripts/setup.ts
node scripts/transfer.ts alice bob 10          # within Wallet A
node scripts/transfer.ts alice carol 25        # from Wallet A to Wallet B
node scripts/transfer.ts dave alice 5 --pending # left for alice to accept
node scripts/balances.ts
```

`setup.ts` is safe to run again: it creates the registry's rules contract once, offers a mint only to
an account that holds nothing and has no offer, and accepts only mint offers.

## The registry's app

The registry has a web app of its own: a backend, and a UI in React. Connect as a party, and the UI
shows what that party can do:

- **The registry admin** sees the supply and every holder, offers mints, confirms or rejects the burns
  holders ask for, and withdraws mint offers. With no rules contract yet, it launches the registry.
- **A holder** sees its balance, sends tokens to any other holder, in its own wallet or the other, asks
  to burn, accepts or rejects what it is sent, and withdraws what it sent while it waits.

With `scripts/config.json` written, start the backend, build the UI once, and open it:

```sh
npm run backend      # http://127.0.0.1:5301
npm run ui:build     # in another terminal
```

Open http://127.0.0.1:5301 and connect in one of two ways:

- **With your wallet.** The UI talks to the validators through a CIP-103 wallet, Sandtable's: copy the
  wallet's URL from Sandtable's **Wallet** screen, **Connect a dApp** tab, and choose **Connect wallet**.
  Approve the connection on the **Wallet** screen, where you pick the account the app acts as, and
  approve each transaction there too. The wallet holds the ledger access tokens: the page never sees one.
- **As an example account.** The registry's backend logs in to the ledger as the account you pick,
  with the access token `scripts/config.json` holds for it, as a custodial wallet's backend would.
  Actions run without asking you.

To work on the UI, run its dev server instead of building it: `npm run ui` serves it on
http://127.0.0.1:5300 and passes the API to the backend, which must be running.

### How the app works

- `registry/backend/server.ts` serves, on the loopback address only:
  - The registry API the Token Standard asks of every registry, which any CIP-112 wallet calls:
    `GET /registry/metadata/v1/info`, `/instruments`, and `/instruments/{id}` with the total supply;
    `POST /registry/transfer-instruction/v2/transfer-factory`, which answers the rules contract to
    exercise and discloses it; and `POST /registry/transfer-instruction/v2/{id}/choice-contexts/{accept|reject|withdraw}`,
    which discloses a pending transfer's locked funding. It reads them as the registry admin, on the
    registry's validator.
  - `/app/*`, for the UI's example accounts: the accounts, their reads (the ledger end and active
    contracts only), and their commands.
  - The built UI, from `registry/ui/dist`.
- `registry/ui` is the UI, built with Vite. `src/ports.ts` is the one place that knows how the page
  reaches the ledger: the dApp SDK's `ledgerApi` and `prepareExecuteAndWait` with a wallet, or the
  backend's `/app/as/{account}` routes. `src/registry.ts` does the rest the same way for both:
  - **Send**: the sender's unlocked holdings that cover the amount, the registry's transfer factory,
    then `TransferFactory_Transfer` with the disclosure it answered. The amount is locked until the
    receiver answers.
  - **Burn**: a send to the token standard's burn account, which the admin accepts or rejects.
  - **Accept, reject, withdraw**: the registry's choice context, then `TransferInstruction_Accept`,
    `_Reject`, or `_Withdraw`, with the funding it disclosed.
  - **Mint**: `TokenRules_OfferMint` on the admin's rules contract, accepted by the receiver.
- `shared/` holds the token's ids, its Daml values, and the JSON Ledger API reads, for the scripts,
  the backend, and the UI alike.
- The dApp SDK imports WalletConnect's client when it loads, although it is an optional peer
  dependency. The page connects to remote wallets only, so `vite.config.ts` points that import at
  `src/walletconnect-stub.ts` instead of installing it.

## What to look at in Sandtable

- **Network**: the three apps as outlines around their validators.
- **Ledger, Live**: the **Apps** column. The registry admin signs every holding, so the registry's
  validator holds every transfer: alice to bob is between the Token registry and Wallet A, and alice
  to carol between the Token registry, Wallet A, and Wallet B.
- **The app filter**: with only Wallet B, alice to bob is gone, and alice to carol stays.
- **Privacy**: open alice to bob, and see that Wallet B's validator holds nothing of it.
- **Connect**: the endpoints grouped by app, and each app's parties under its id.

## How it works

- `shared/ledger.ts` and `shared/token.ts`: the JSON Ledger API reads, and the token's ids and values,
  which the registry's app uses too. `scripts/ledger.ts` makes the reads and submits commands with fetch.
- `scripts/token.ts`: the configuration, and the registry's side. A registry serves its rules contract and the funding of pending transfers to wallets as
  disclosures, over the HTTP API Token Standard V2 asks of it. Here `registryRules` and `fundingFor`
  play that part for the scripts: they read the registry admin's contracts on the registry's
  validator, as OpenZeppelin's trading example does. The registry's backend serves the same
  disclosures over that API.
- `scripts/setup.ts`: `TokenRules`, then `TokenRules_OfferMint` per account, accepted from each
  account's own validator with `TransferInstruction_Accept`.
- `scripts/transfer.ts`: the sender's wallet exercises `TransferFactory_Transfer` on the rules
  contract, which locks the funding and creates a pending instruction, and the receiver's wallet
  accepts it with that funding disclosed. Each user acts only as its own party, so every transfer
  takes the two steps, within a wallet too.

## Checked so far

- 2026-12-02, on a `dpm sandbox` (Canton 3.5.15, one participant, no auth): setup, the three transfers,
  a pending one, balances, setup run again, and the errors for an unknown account and too large an
  amount. A sandbox hosts every party on one participant, so it proves the commands, the values, and
  the disclosures, not who sees what.
- `sandtable check .`, with the DAR built from source by `scripts/build-dar.ts`: three apps, an SV and three validators, five parties, five users, one DAR.
- 2026-12-02, on the Sandtable network `tokens` (an SV and three validators), with the rules contract
  and holdings already created: `scripts/balances.ts`, and the registry's app through the backend.
  alice accepted a mint offer; alice sent 25 to carol, on Wallet B's validator, and carol accepted it
  with the funding the registry disclosed; alice asked to burn 5 and the admin burned it; the admin
  offered 10 to bob and withdrew the offer; bob sent 3 to dave and withdrew it; bob sent 2 and dave
  rejected it. The registry API answered the metadata, the factory for an offer, a burn, and a
  self-transfer, the three choice contexts, and 404 for an unknown instrument and instruction.
- The registry's app with a wallet: the dApp SDK loads, finds Sandtable's wallet, and opens the
  wallet's window for the approval. Approving the connection, and a transaction sent through the
  wallet, are not tried yet.

### Still to check on Sandtable

1. `sandtable start .` brings up the SV and three validators, and uploads the DAR to all three.
2. `node scripts/setup.ts` prints the rules contract, four offers, and four accepts.
3. `node scripts/balances.ts` shows 1000.00 available for each account.
4. The transfers print their accepts, and balances add up to 4000.
5. In Sandtable: the outlines, the Apps column, the app filter, and the privacy view, as above.

## When OpenZeppelin publishes

The three app specs can name the DAR by the release's URL and sha256 instead of `../dars/...`, and the
build step goes away:

```json
{
  "url": "https://github.com/OpenZeppelin/canton-contracts/releases/download/<tag>/openzeppelin-token-cip112-v1-0.1.0.dar",
  "sha256": "<sha256>",
  "on": ["registry"]
}
```
