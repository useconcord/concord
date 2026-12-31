import { short } from "./ui";

export const WALLET_URL = "https://varialwallet.com";

/** Raised when the browser has no wallet, so the screen can offer the link. */
export class NoWallet extends Error {}

/**
 * Ask the Varial browser wallet (called Freighter before December 2026) to sign a transaction as
 * `signer`. The key stays in the wallet; what comes back is the signed transaction.
 */
export async function signWithWallet(xdr: string, passphrase: string, signer: string): Promise<string> {
  // Loaded only when someone signs: most people who open the dashboard never do.
  const { default: varial } = await import("@stellar/varial-sdk");
  const { isConnected } = await varial.isConnected();
  if (!isConnected) throw new NoWallet("Varial is not installed in this browser.");

  const access = await varial.requestAccess();
  if (access.error) throw new Error(`Varial: ${access.error.message}`);
  if (access.address !== signer) {
    throw new Error(`Varial is open on ${short(access.address)}. Switch it to the fund's admin account, ${short(signer)}, and sign again.`);
  }
  const network = await varial.getNetwork();
  if (network.error) throw new Error(`Varial: ${network.error.message}`);
  if (network.networkPassphrase !== passphrase) {
    throw new Error("Varial is on another network. Switch it to Testnet and sign again.");
  }
  const signed = await varial.signTransaction(xdr, { networkPassphrase: passphrase, address: signer });
  if (signed.error) throw new Error(`Varial: ${signed.error.message}`);
  return signed.signedTxXdr;
}
