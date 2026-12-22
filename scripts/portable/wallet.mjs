// Input fixtures only. The original test installs its own page/panel spies
// and the original implementation builds the URLs and selects a handler.
let proxy = {};
export default function getAPIProxy() { return proxy; }
export function resetAPIProxy() { proxy = {}; }

globalThis.S = Object.freeze({ BRAVE_WALLET_TRANSACTION_EXPLORER_MISSING: "Missing explorer" });
export function getLocale(key) {
  if (key !== globalThis.S.BRAVE_WALLET_TRANSACTION_EXPLORER_MISSING) throw new Error("Unexpected string");
  return key;
}

// These stand-ins for generated identifiers only need to be distinct.
export const BraveWallet = {};
function network(name, host) {
  const chainId = Symbol(name);
  BraveWallet[name] = chainId;
  return { chainId, blockExplorerUrls: ["https://" + host] };
}
export const mockNetwork = network("MAINNET", "etherscan.io");
export const mockFilecoinMainnetNetwork = network("FILECOIN_MAINNET", "filscan.io/tipset/message-detail");
export const mockFilecoinTestnetNetwork = network("FILECOIN_TESTNET", "calibration.filscan.io/tipset/message-detail");
export const mockSolanaMainnetNetwork = network("SOLANA_MAINNET", "explorer.solana.com");
export const mockSolanaTestnetNetwork = network("SOLANA_TESTNET", "explorer.solana.com?cluster=testnet");
export const mockBtcMainnetNetwork = network("BITCOIN_MAINNET", "www.blockchain.com/explorer");
export const mockZecMainnetNetwork = network("Z_CASH_MAINNET", "3xpl.com/zcash/transaction");
export const mockZecTestnetNetwork = network("Z_CASH_TESTNET", "blockexplorer.one/zcash/testnet/tx");
export const mockPolkadotMainnetNetwork = network("POLKADOT_MAINNET", "polkadot.subscan.io");
Object.freeze(BraveWallet);
