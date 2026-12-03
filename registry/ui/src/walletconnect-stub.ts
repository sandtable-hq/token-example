// The dApp SDK imports WalletConnect's client at load, though it is an optional peer dependency and
// only its WalletConnect adapter uses it. This page connects to remote wallets only, such as
// Sandtable's, so vite.config.ts points that import here instead of installing WalletConnect.
export default class SignClient {
  static init(): never {
    throw new Error("WalletConnect is not part of this page: connect a remote wallet, such as Sandtable's");
  }
}
