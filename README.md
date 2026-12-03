# Lanturn Report Dashboard — Demo

A standalone, client-side demo of a fund-administration workflow for Lanturn (Singapore): import a fund ledger, turn a manager's message into a capital call, watch payments arrive on a simulated live bank feed, and build official-format reports.

**Demo only. Synthetic data. No real bank connection, no live filing, no database.** All data lives in the browser tab and resets on reload.

## The wow moment: Run the whole fund month

At the top of the page is one big button: **Run the whole fund month**. One click runs the full pipeline live, step by step, with a spinner, a tick and a detail line for each step, plus a progress bar:

1. Import the fund ledger (sample LFS export, 3 LPs — nothing typed).
2. Parse the manager's message (fund, $2m call, $100k fee, due 16 Dec 2026).
3. Allocate the capital call pro-rata (50/30/20) with roll-forward checks.
4. Build the Capital Call Letter Pack and the Capital Account Statements.
5. Simulated live feed — payments arrive, auto-match, and update the tracker.
6. Exceptions — the one payment that cannot be matched waits for a Reviewer.
7. Updated statements — queued, waiting for Reviewer approval before send.

A **Before / After** strip shows the contrast: the manual way (message → re-type → letters one by one → chase investors → match bank rows by hand → rebuild statements) versus what the run just did, with the live time taken and live counts.

> **The "about 2 days" Before figure is illustrative demo text, NOT Lanturn's measured time.** Lanturn's real internal timings were never available. Do not quote it as a Lanturn fact.

## What it does

1. **Importer** — Upload an LFS export, ledger CSV or Excel file (SheetJS via CDN, with a CSV fallback), or tap **Sample LFS export**. Columns are auto-detected (LP, commitment, paid-in, distributions, opening NAV, NAV) and totals plus a preview table are shown. One tap builds Capital Account Statements and one tap builds the Capital Call Letter Pack.
2. **Manager message** — Paste the manager's message. Figures are extracted (fund, $2m call, $100k fee, due 16 Dec 2026); all maths is fixed arithmetic — pro-rata allocation 50/30/20 and roll-forward checks. No LLM does any maths.
3. **Simulated live bank feed** — Clearly badged **SIMULATED LIVE FEED**. Tap **Start live feed** and payments arrive every few seconds: Aisha $1,050,000 in full, Ben $315,000 partial, Chen $420,000 in full. They auto-match by reference, name and amount; the tracker and paid-in figures update live. The unknown $50,000 payment from Island Holdings stops in a red **Exceptions** block for a Reviewer to assign or reject. Updated statements wait for Reviewer approval before a simulated send.
4. **Unpaid tracker & reminder** — Largest unpaid LP first, with a reminder draft behind the same Reviewer gate. The demo sends nothing.
5. **Official documents, downloaded as real PDFs** — Capital Account Statement, Capital Call Notice and Subscription Agreement in official format: letterhead, Ref/date, SAMPLE — DRAFT stamp box, numbered sections, double-rule totals, signature block, footer with page number, and diagonal SAMPLE watermark tiles. Clicking **Download document (PDF)** saves a real PDF file to your device, like Chrome does — it never opens inside the app. PDFs are built with jsPDF (CDN); if the CDN is unavailable, a hand-built raw-PDF fallback still triggers the download.

A Reviewer approves before any statement is sent, any reminder is approved, or any exception is applied.

## What it does NOT automate

- **No real bank connection.** The live feed is a simulation with fixed sample payments.
- **No real Lanturn template.** Lanturn's real report templates, LP data and bank formats are private and were not available; the document layout is a plausible official format built from public research.
- **No real KYC, filing or sending.** Nothing here files with ACRA, IRAS, CPF or MOM, and the demo sends no emails or messages.
- **No real timings.** The "about 2 days" Before figure is illustrative demo text, not a measured Lanturn number. The After time is measured live in the tab.
- **No database.** Everything resets on reload.

## Sample data

- 3 LPs, Commitment $10,000,000, Paid-in $5,700,000, NAV $6,030,000.
- Aisha Khan: opening NAV $2,800,000 + contributions $255,000 − distributions $50,000 = closing NAV $3,005,000.
- `samples/sample-lfs-export.csv` — the sample fund ledger.
- `samples/sample-bank-payments.csv` — the sample bank payments (Aisha full, Ben partial, one unmatched row).

## Run locally

No build step, no dependencies to install (SheetJS and jsPDF load from CDNs for Excel files and PDF generation; CSV import and the raw-PDF fallback work offline).

```bash
cd lanturn-report-dashboard-repo
python3 -m http.server 8000
```

Then open http://localhost:8000 in your browser.

Or with Node:

```bash
npx serve .
```

## How to demo it (2 minutes)

1. Click **Run the whole fund month** and watch the seven steps tick through.
2. Read the Before / After strip: manual work versus what the run just did.
3. In Step 3, open the red **Exceptions** block — switch Role to Reviewer, assign the $50,000 payment to Chen Wei or reject it.
4. Under "Updated statements ready to send", click **Download PDF** on a statement — it downloads as a real PDF file. Then, as Reviewer, approve the simulated send.
5. In Step 4, approve the reminder draft for the largest unpaid LP (Ben Lim, $315,000 outstanding after his partial payment).

## Project structure

- `index.html` — page structure, including the Run-the-whole-fund-month hero and the Before/After strip.
- `app.js` — all logic: importer, message parsing, allocation, live feed, exceptions, Reviewer gates, PDF generation (jsPDF + raw-PDF fallback).
- `styles.css` — clean Apple-style layout, mobile-first.
- `samples/` — sample LFS export and sample bank payments CSVs.

## Deploy

This is a static site — `index.html`, `styles.css`, `app.js` and `samples/`. Deploy it anywhere static hosting works:

- **GitHub Pages:** Settings → Pages → Deploy from a branch → `main` → `/ (root)`.
- **Netlify / Vercel / Cloudflare Pages:** drag the folder in, or connect the repo; no build command needed.
- **Any static host:** copy the folder to the web root.

## Notes

- Lanturn's real report templates, LP data and bank formats are private and were not available; the document layout is a plausible official format built from public research.
- Excel (.xlsx) upload needs internet access for the SheetJS CDN. CSV upload works fully offline.
- PDF generation needs internet access for the jsPDF CDN; if it is unavailable, the built-in raw-PDF fallback still produces a valid downloadable PDF.
