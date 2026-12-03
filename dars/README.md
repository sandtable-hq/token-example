# dars/

The token's DAR, which the three app specs name by path:

```
openzeppelin-token-cip112-v1-0.1.0.dar
```

It is OpenZeppelin's CIP-112 token package, built from source until OpenZeppelin publishes releases,
and it is not committed. Build it into this folder from a checkout of
https://github.com/OpenZeppelin/canton-contracts, with dpm and Java 21:

```sh
node scripts/build-dar.ts ../canton-contracts
```

It bundles the package's types and utils packages and the Splice Token Standard V2 packages, so it is
the only file the specs need. Its license is MIT AND Apache-2.0: see the library's `RELEASING.md`.

Once OpenZeppelin publishes a release, the app specs can name the DAR by its URL and sha256 instead,
and this folder goes away.
