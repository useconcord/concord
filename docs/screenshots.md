# Regenerating the README screenshots

The README shows six screens of the dashboard, each in light and dark. They come from the
[testnet practice asset](./demo-testnet.md), so everything in them is invented and can be rebuilt.
[`apps/web/e2e/screenshots.mts`](../apps/web/e2e/screenshots.mts) takes all twelve in one run.
Retake them when a change to the dashboard makes them misleading.

| File in `docs/img/` | Screen |
|---|---|
| `overview-{light,dark}.png` | Watched assets on testnet |
| `reconciliation-{light,dark}.png` | Reconciliation tab with its breaks |
| `sign-off-{light,dark}.png` | Sign-off panel, open on the unrecorded movement |
| `corporate-action-{light,dark}.png` | Dividend detail |
| `controls-{light,dark}.png` | Controls log and its exceptions |
| `export-{light,dark}.png` | Audit export tab |

Two more, `proof-refused.png` and `proof-checked.png`, show the [register proof](../contracts/register-proof/README.md)
on testnet. The script does not take them: they need a published proof and a signature from the
asset's admin wallet.

## Steps

You need Google Chrome, the [usual setup](../CONTRIBUTING.md#set-up) and network access to Stellar
testnet. Use a data directory of its own, so your own workspaces stay out of the pictures.

1. Build, issue a fresh practice asset, and start the server:

   ```sh
   export CONCORD_DATA_DIR=/tmp/concord-screenshots
   pnpm build
   pnpm demo:testnet
   pnpm start
   ```

2. In a second terminal, load the books and take the pictures. Choose any password of at least ten
   characters; it is only for this throwaway workspace.

   ```sh
   export CONCORD_DATA_DIR=/tmp/concord-screenshots
   pnpm demo:load --password '<choose one>'
   node apps/web/e2e/screenshots.mts --password '<the same one>'
   ```

3. Stop the server, delete `/tmp/concord-screenshots`, and look at every picture before you commit it.

The script only reads: it types a note into the sign-off panel but never submits it, so it can be run
again on the same workspace. `--url`, `--email` and `--out` change the server, the account and the
output directory.

## Keeping them small and honest

- Each file must stay **under 200 KB**; the script stops if one is not. Pictures are one 1280-pixel-wide
  window at normal density, which keeps them small without a separate optimiser.
- Addresses, hashes and times differ on every run. The units and breaks do not. If those change, check
  the alt text in the README, which quotes them.
- Use only the practice asset. Never commit a picture of a real workspace.
