# Lanturn Report Dashboard - Demo

A standalone, client-side demo of a fund-administration workflow for Lanturn (Singapore): import a fund ledger, turn a manager's message into a capital call, watch payments arrive on a simulated live bank feed, and build official-format reports.

**Demo only. Synthetic data. No real bank connection, no live filing, no database.** All data lives in the browser tab and resets on reload.

## The wow moment: Run the whole fund month

At the top of the page is one big button: **Run the whole fund month**. One click runs the full pipeline live, step by step, with a spinner, a tick and a detail line for each step, plus a progress bar:

1. Import the fund ledger (sample LFS export, 3 LPs, nothing typed).
2. Parse the manager's message (fund, $2m call, $100k fee, due 16 Dec 2026).
3. Allocate the capital call pro-rata (50/30/20) with roll-forward checks.
4. Build the Capital Call Letter Pack and the Capital Account Statements.
5. Simulated live feed: payments arrive, auto-match, and update the tracker.
6. Exceptions: the one payment that cannot be matched waits for a Reviewer.
7. Updated statements: queued, waiting for Reviewer approval before send.

A **Before / After** strip shows the contrast: the manual way (message → re-type → letters one by one → chase investors → match bank rows by hand → rebuild statements) versus what the run just did, with the live time taken and live counts.

> **The "about 2 days" Before figure is illustrative demo text, NOT Lanturn's measured time.** Lanturn's real internal timings were never available. Do not quote it as a Lanturn fact.

## What it does

1. **Importer**: Upload an LFS export, ledger CSV or Excel file (SheetJS via CDN, with a CSV fallback), or tap **Sample LFS export**. Columns are auto-detected (LP, commitment, paid-in, distributions, opening NAV, NAV) and totals plus a preview table are shown. One tap builds Capital Account Statements and one tap builds the Capital Call Letter Pack.
2. **Manager message**: Paste the manager's message. Figures are extracted (fund, $2m call, $100k fee, due 16 Dec 2026); all maths is fixed arithmetic: pro-rata allocation 50/30/20 and roll-forward checks. No LLM does any maths.
3. **Simulated live bank feed**: Clearly badged **SIMULATED LIVE FEED**. Tap **Start live feed** and payments arrive every few seconds: Aisha $1,050,000 in full, Ben $315,000 partial, Chen $420,000 in full. They auto-match by reference, name and amount; the tracker and paid-in figures update live. The unknown $50,000 payment from Island Holdings stops in a red **Exceptions** block for a Reviewer to assign or reject. Updated statements wait for Reviewer approval before a simulated send.
4. **Unpaid tracker & reminder**: Largest unpaid LP first, with a reminder draft behind the same Reviewer gate. The demo sends nothing.
5. **Official documents, downloaded as real PDFs**: Capital Account Statement, Capital Call Notice and Subscription Agreement in official format: letterhead, Ref/date, SAMPLE - DRAFT stamp box, numbered sections, double-rule totals, signature block, footer with page number, and diagonal SAMPLE watermark tiles. Clicking **Download document (PDF)** saves a real PDF file to your device, like Chrome does. It never opens inside the app. PDFs are built with jsPDF (CDN); if the CDN is unavailable, a hand-built raw-PDF fallback still triggers the download.

A Reviewer approves before any statement is sent, any reminder is approved, or any exception is applied.

## Five new features (December 2026)

All five use dummy, synthetic data only, are labelled SAMPLE - DRAFT, and sit behind the same Reviewer approval gate where a send or download happens.

1. **Subscription agreement autofill**: Enter a dummy investor name, commitment and KYC status (pre-filled with Aisha Khan, USD 5,000,000, Cleared) and click **Fill agreement draft**. Completeness checks run first: name provided, commitment above zero, KYC status Cleared, fund name provided. A failed check blocks the draft and says which check failed. A complete draft shows as an official-format preview, then a Reviewer approves it, then **Download agreement (PDF)** saves it as a real PDF. The template is a dummy template, not Lanturn's real template.
2. **KYC pack checker**: Click **Load sample KYC pack** to see 9 dummy documents for Aisha Khan, Ben Lim and Chen Wei. Each row shows the document, its status (Complete, Missing or Expired), its expiry date and a clear PASS or FAIL. Summary: 6 of 9 complete. Ben Lim is missing proof of address; Chen Wei has an expired ID and is missing source of funds. This demo performs no real KYC check.
3. **Bank reconciliation**: Click **Run sample reconciliation** to match 6 dummy bank statement rows to 4 ledger entries by reference and amount. 4 rows match, 2 stop as exceptions for a Reviewer: an unknown USD 50,000 payment from Island Holdings, and a duplicate USD 1,050,000 Aisha Khan row that already matched once. Totals tie out: bank total USD 2,985,000 = matched USD 1,885,000 + exceptions USD 1,100,000, and matched total equals ledger total USD 1,885,000. A Reviewer can accept or reject each exception; the ledger is not changed by an unmatched row.
4. **Deadline radar**: Click **Show sample deadlines** to see 6 dummy ACRA, IRAS, CPF, GST and AGM dates, sorted by soonest, with days left and a status of Overdue, Due soon (30 days or less) or OK. On 5 December 2026 the IRAS Form C-S filing (30 November 2026) shows as Overdue. Nothing here files with ACRA or IRAS.
5. **Monthly payroll and management accounts**: Click **Load sample payroll** for November 2026 dummy salary data for 4 staff. The payroll report shows gross pay, employee CPF at 20 percent, employer CPF at 17 percent and net pay: total gross SGD 22,300, total employee CPF SGD 4,460, total employer CPF SGD 3,791, total net pay SGD 17,840, plus a payslips summary naming each person's net pay. The management accounts summary shows management fee income SGD 100,000 less expenses SGD 40,791, giving net profit SGD 59,209. A Reviewer approves once, then both reports download as real PDFs. CPF rates shown are simplified and illustrative, not a CPF calculation for filing.

## What it does NOT automate

- **No real bank connection.** The live feed is a simulation with fixed sample payments.
- **No real Lanturn template.** Lanturn's real report templates, LP data and bank formats are private and were not available; the document layout is a plausible official format built from public research.
- **No real KYC, filing or sending.** Nothing here files with ACRA, IRAS, CPF or MOM, and the demo sends no emails or messages.
- **New features are dummy data only.** The subscription agreement uses a dummy template, not Lanturn's real template. The KYC pack, bank reconciliation, deadline radar, payroll and management accounts all use fixed synthetic sample data. The CPF rates are simplified and illustrative. The deadline dates are dummy dates, not real filing dates.
- **No real timings.** The "about 2 days" Before figure is illustrative demo text, not a measured Lanturn number. The After time is measured live in the tab.
- **No database.** Everything resets on reload.

## Sample data

- 3 LPs, Commitment $10,000,000, Paid-in $5,700,000, NAV $6,030,000.
- Aisha Khan: opening NAV $2,800,000 + contributions $255,000 - distributions $50,000 = closing NAV $3,005,000.
- `samples/sample-lfs-export.csv`: the sample fund ledger.
- `samples/sample-bank-payments.csv`: the sample bank payments (Aisha full, Ben partial, one unmatched row).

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
3. In Step 3, open the red **Exceptions** block: switch Role to Reviewer, assign the $50,000 payment to Chen Wei or reject it.
4. Under "Updated statements ready to send", click **Download PDF** on a statement. It downloads as a real PDF file. Then, as Reviewer, approve the simulated send.
5. In Step 4, approve the reminder draft for the largest unpaid LP (Ben Lim, $315,000 outstanding after his partial payment).

## Project structure

- `index.html`: page structure, including the Run-the-whole-fund-month hero and the Before/After strip.
- `app.js`: all logic: importer, message parsing, allocation, live feed, exceptions, Reviewer gates, PDF generation (jsPDF + raw-PDF fallback).
- `styles.css`: clean Apple-style layout, mobile-first.
- `samples/`: sample LFS export and sample bank payments CSVs.

## Deploy

This is a static site: `index.html`, `styles.css`, `app.js` and `samples/`. Deploy it anywhere static hosting works:

- **GitHub Pages:** Settings → Pages → Deploy from a branch → `main` → `/ (root)`.
- **Netlify / Vercel / Cloudflare Pages:** drag the folder in, or connect the repo; no build command needed.
- **Any static host:** copy the folder to the web root.

## Notes

- Lanturn's real report templates, LP data and bank formats are private and were not available; the document layout is a plausible official format built from public research.
- Excel (.xlsx) upload needs internet access for the SheetJS CDN. CSV upload works fully offline.
- PDF generation needs internet access for the jsPDF CDN; if it is unavailable, the built-in raw-PDF fallback still produces a valid downloadable PDF.
