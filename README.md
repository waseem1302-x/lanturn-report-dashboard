# Lanturn Report Dashboard — Demo

A standalone, client-side demo of a fund-administration workflow for Lanturn (Singapore): import a fund ledger, turn a manager's message into a capital call, watch payments arrive on a simulated live bank feed, and build official-format reports.

**Demo only. Synthetic data. No real bank connection, no live filing, no database.** All data lives in the browser tab and resets on reload.

## What it does

1. **Importer** — Upload an LFS export, ledger CSV or Excel file (SheetJS via CDN, with a CSV fallback), or tap **Sample LFS export**. Columns are auto-detected (LP, commitment, paid-in, distributions, opening NAV, NAV) and totals plus a preview table are shown. One tap builds Capital Account Statements and one tap builds the Capital Call Letter Pack.
2. **Manager message** — Paste the manager's message. Figures are extracted (fund, $2m call, $100k fee, due 16 Dec 2026); all maths is fixed arithmetic — pro-rata allocation 50/30/20 and roll-forward checks. No LLM does any maths.
3. **Simulated live bank feed** — Clearly badged **SIMULATED LIVE FEED**. Tap **Start live feed** and payments arrive every few seconds: Aisha $1,050,000 in full, Ben $315,000 partial, Chen $420,000 in full. They auto-match by reference, name and amount; the tracker and paid-in figures update live. The unknown $50,000 payment from Island Holdings stops in a red **Exceptions** block for a Reviewer to assign or reject. Updated statements wait for Reviewer approval before a simulated send.
4. **Unpaid tracker & reminder** — Largest unpaid LP first, with a reminder draft behind the same Reviewer gate. The demo sends nothing.
5. **Official documents** — Capital Account Statement, Capital Call Notice and Subscription Agreement in official format: letterhead, Ref/date, SAMPLE — DRAFT stamp box, numbered sections, double-rule totals, signature block, footer with page number, and diagonal SAMPLE watermark tiles.

A Reviewer approves before any statement is sent, any reminder is approved, or any exception is applied.

## Sample data

- 3 LPs, Commitment $10,000,000, Paid-in $5,700,000, NAV $6,030,000.
- Aisha Khan: opening NAV $2,800,000 + contributions $255,000 − distributions $50,000 = closing NAV $3,005,000.
- `samples/sample-lfs-export.csv` — the sample fund ledger.
- `samples/sample-bank-payments.csv` — the sample bank payments (Aisha full, Ben partial, one unmatched row).

## Run locally

No build step, no dependencies to install (SheetJS loads from a CDN for Excel files; CSV works offline).

```bash
cd lanturn-report-dashboard-repo
python3 -m http.server 8000
```

Then open http://localhost:8000 in your browser.

Or with Node:

```bash
npx serve .
```

## Deploy

This is a static site — `index.html`, `styles.css`, `app.js` and `samples/`. Deploy it anywhere static hosting works:

- **GitHub Pages:** Settings → Pages → Deploy from a branch → `main` → `/ (root)`.
- **Netlify / Vercel / Cloudflare Pages:** drag the folder in, or connect the repo; no build command needed.
- **Any static host:** copy the folder to the web root.

## Notes

- Lanturn's real report templates, LP data and bank formats are private and were not available; the document layout is a plausible official format built from public research.
- Excel (.xlsx) upload needs internet access for the SheetJS CDN. CSV upload works fully offline.
