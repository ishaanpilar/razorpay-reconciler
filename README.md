# Razorpay Settlement → Order Reconciler

A tiny, **local-first** web app that ties each Razorpay settlement payout back to
the individual orders it paid for — and flags the exceptions — so you can stop
doing the monthly "download the settlement report → VLOOKUP against orders"
ritual in a spreadsheet.

Drag in the two files you already download:

1. **Settlement report** — Razorpay Dashboard → *Settlements* → download report (`.csv`)
2. **Orders export** — your WooCommerce / Shopify orders export (`.csv`)

…and get back a reconciled table plus an exceptions report you can download.

> 🔒 **Everything runs in your browser.** The CSVs are parsed and matched with
> client-side JavaScript — nothing is uploaded to any server, and no Razorpay
> API keys or bank credentials are needed.

## What it does

- **Matches** each order to its settlement line (by order receipt/number, falling
  back to payment/transaction ID).
- **Reconciles** the net payout per settlement UTR: gross − fees − GST − refunds
  ± adjustments.
- **Flags exceptions:**
  | Flag | Meaning |
  |------|---------|
  | `Not settled` | Order looks paid but has no settlement line (held, unsettled, or a later cycle) |
  | `On hold` | Payment captured but the payout is on hold |
  | `Amount mismatch` | Order total ≠ the gross amount that settled |
  | `Fee mismatch` | Effective fee % deviates from your expected rate (default 2% + 18% GST ≈ 2.36%) |
  | `Refund` | A refund reduced this payout |
  | `Unmatched payout` | A settlement line with no matching order in the export |

Column names vary across Razorpay report variants and store platforms, so the
matcher resolves columns by a list of aliases (case/space/punctuation-insensitive)
rather than fixed positions.

## Try it

Open the app and click **“Load sample data.”** Synthetic files under
[`samples/`](samples/) exercise every exception type. Regenerate them with:

```bash
node tools/generate-samples.js
node tools/verify.js   # asserts each edge case is caught
```

## Run locally

Because the app `fetch`es the sample files, open it over HTTP (not `file://`):

```bash
python3 -m http.server 8000
# then visit http://localhost:8000
```

Loading your own two files via drag-and-drop works even without a server.

## Deploy to GitHub Pages

The app is fully static (`index.html`, `css/`, `js/`, `samples/`), so GitHub Pages
serves it straight from the `main` branch root — no build step or workflow needed:

```bash
gh repo create razorpay-reconciler --public --source=. --push
# Settings → Pages → Build and deployment → Source: "Deploy from a branch",
# Branch: main / (root)
```

It can equally be hosted from any static host.

## Notes / limitations (v1)

- Amounts are assumed to be in **rupees** (the dashboard CSV export format), not paise.
- Single-cycle reconciliation. Refunds are matched to the payment's receipt/ID
  within the loaded files; refunds spanning cycles you didn't load will show as
  standalone lines.
- The expected fee rate is configurable in the UI to match your Razorpay plan.

MIT licensed.
