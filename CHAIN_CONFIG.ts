export const CHAIN_CONFIG = {
  sepolia: {
    chainId: 11155111,
    name: "Sepolia",
    rpcUrlEnv: "SEPOLIA_RPC_URL",
    explorerBaseUrl: "https://sepolia.etherscan.io",
  },
  tachiSignet: {
    chainId: 0, // Set from official Tachi Signet artifact/docs when used
    name: "Tachi Signet",
    rpcUrl: "https://rpc-signet.tachibtc.com",
    explorerBaseUrl: "https://signet.tachibtcscan.com",
    gasCapPerTx: 1_000_000,
  },
} as const;
