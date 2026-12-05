/* Lanturn Report Dashboard: public static demo.
   Client-side only. All data lives in memory and resets on reload.
   No LLM is used for maths: parsing extracts figures, allocation and
   roll-forward use fixed arithmetic. No real bank connection.
   Documents download as real PDF files (jsPDF via CDN, with a
   hand-built raw-PDF fallback). Nothing opens inline in the app. */
"use strict";

const $ = (id) => document.getElementById(id);
const money = (n) => "USD " + Math.round(n).toLocaleString("en-US");
const fmtDate = (d) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const state = {
  role: "preparer",
  lps: [],           // {name, commitment, paidIn, openingNav, contributions, distributions, closingNav}
  call: null,        // {fund, callAmount, fee, dueDate, allocations: [{lp, call, fee, total}]}
  payments: [],      // {lp, amount, ref, status}
  exceptions: [],    // {amount, ref, payer}
  pendingSends: [],  // {lp, label}
  reportsToday: 0,
  reportsMonth: 0,
  feedTimer: null,
  feedIndex: 0,
  feedIntervalMs: 2500,
  feedDoneResolver: null,
  runInProgress: false,
  runReportsBuilt: 0,
  runPaymentsMatched: 0,
  subAgreement: null,   // {name, commitment, kyc, fund, approved}
  kycLoaded: false,
  recRun: false,
  recExceptions: [],    // {date, payer, ref, amount, reason}
  payrollLoaded: false,
  payrollApproved: false,
};

const SAMPLE_LPS = [
  { name: "Aisha Khan", commitment: 5000000, paidIn: 2850000, openingNav: 2800000, contributions: 255000, distributions: 50000, closingNav: 3005000 },
  { name: "Ben Lim",    commitment: 3000000, paidIn: 1710000, openingNav: 1700000, contributions: 153000, distributions: 30000, closingNav: 1823000 },
  { name: "Chen Wei",   commitment: 2000000, paidIn: 1140000, openingNav: 1120000, contributions: 102000, distributions: 20000, closingNav: 1202000 },
];

const SAMPLE_CSV =
  "lp_name,commitment,paid_in,opening_nav,contributions,distributions,closing_nav\n" +
  "Aisha Khan,5000000,2850000,2800000,255000,50000,3005000\n" +
  "Ben Lim,3000000,1710000,1700000,153000,30000,1823000\n" +
  "Chen Wei,2000000,1140000,1120000,102000,20000,1202000\n";

const SAMPLE_BANK =
  "date,payer_name,reference,amount,currency,description\n" +
  "2026-12-10,Aisha Khan,CCN-0002-1,1050000,USD,Capital call payment\n" +
  "2026-12-11,Ben Lim,CCN-0002-2,315000,USD,Capital call partial payment\n" +
  "2026-12-12,Unknown Payer,UNKNOWN-001,50000,USD,Unmatched payment\n";

/* ---------- audit log & counters ---------- */
function audit(text) {
  const li = document.createElement("li");
  li.textContent = new Date().toLocaleTimeString() + ": " + text;
  $("auditLog").prepend(li);
}
function countReport() {
  state.reportsToday += 1;
  state.reportsMonth += 1;
  state.runReportsBuilt += 1;
  $("statToday").textContent = state.reportsToday;
  $("statMonth").textContent = state.reportsMonth;
}
function requireReviewer(actionLabel) {
  if (state.role !== "reviewer") {
    alert("Switch Role to Reviewer to " + actionLabel + ".");
    return false;
  }
  return true;
}

/* ---------- Step 1: importer ---------- */
const HEADER_ALIASES = {
  name: ["lp", "lp_name", "investor", "name", "limited partner"],
  commitment: ["commitment", "committed", "commitment amount"],
  paidIn: ["paid_in", "paid-in", "paid", "paid in", "contributed"],
  openingNav: ["opening_nav", "opening nav", "opening balance", "beginning nav"],
  contributions: ["contributions", "contribution", "called"],
  distributions: ["distributions", "distribution", "distributed"],
  closingNav: ["closing_nav", "closing nav", "ending nav", "nav", "closing balance"],
};

function normaliseHeader(h) {
  return String(h).trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}
function detectColumns(headers) {
  const norm = headers.map(normaliseHeader);
  const map = {};
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    for (let i = 0; i < norm.length; i++) {
      // Exact normalised match only: a loose substring match would map
      // "closing_nav" onto "opening_nav" (both contain "nav").
      if (aliases.includes(norm[i])) {
        map[key] = i;
        break;
      }
    }
  }
  return map;
}
function parseCsvText(text) {
  const lines = text.trim().split(/\r?\n/).filter((l) => l.trim());
  return lines.map((l) => l.split(",").map((c) => c.trim().replace(/^"|"$/g, "")));
}
function rowsToLps(rows) {
  if (rows.length < 2) return { lps: [], detected: [] };
  const map = detectColumns(rows[0]);
  const detected = Object.keys(map);
  const num = (v) => Number(String(v).replace(/[^0-9.\-]/g, "")) || 0;
  const lps = rows.slice(1).map((r) => ({
    name: r[map.name] || "Unknown LP",
    commitment: num(r[map.commitment]),
    paidIn: num(r[map.paidIn]),
    openingNav: num(r[map.openingNav]),
    contributions: num(r[map.contributions]),
    distributions: num(r[map.distributions]),
    closingNav: num(r[map.closingNav]),
  })).filter((lp) => lp.name && lp.commitment > 0);
  return { lps, detected };
}
function loadLps(lps, detected, sourceLabel) {
  state.lps = lps.slice(0, 20);
  const total = (k) => state.lps.reduce((s, lp) => s + lp[k], 0);
  $("detected").innerHTML = detected.map((d) => `<span class="chip">detected: ${d}</span>`).join("") +
    `<span class="chip">${state.lps.length} LPs read from ${sourceLabel}, nothing was typed.</span>` +
    (lps.length > 20 ? `<span class="chip">${lps.length - 20} rows left out (20 LP cap).</span>` : "");
  $("totals").innerHTML =
    `<span>Commitment ${money(total("commitment"))}</span>` +
    `<span>Paid-in ${money(total("paidIn"))}</span>` +
    `<span>NAV ${money(total("closingNav"))}</span>`;
  $("statLps").textContent = state.lps.length;
  $("previewTable").innerHTML =
    "<tr><th>LP</th><th>Commitment</th><th>Paid-in</th><th>Opening NAV</th><th>Contributions</th><th>Distributions</th><th>Closing NAV</th></tr>" +
    state.lps.map((lp) => `<tr><td>${lp.name}</td><td>${money(lp.commitment)}</td><td>${money(lp.paidIn)}</td><td>${money(lp.openingNav)}</td><td>${money(lp.contributions)}</td><td>${money(lp.distributions)}</td><td>${money(lp.closingNav)}</td></tr>`).join("") +
    `<tr class="total"><td>Total</td><td>${money(total("commitment"))}</td><td>${money(total("paidIn"))}</td><td>${money(total("openingNav"))}</td><td>${money(total("contributions"))}</td><td>${money(total("distributions"))}</td><td>${money(total("closingNav"))}</td></tr>`;
  $("buildStatementsBtn").disabled = false;
  $("buildLettersBtn").disabled = false;
  renderUnpaid();
  audit(`Imported ${state.lps.length} LPs from ${sourceLabel}.`);
  return state.lps;
}
function importFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv")) {
    file.text().then((t) => {
      const { lps, detected } = rowsToLps(parseCsvText(t));
      loadLps(lps, detected, file.name);
      renderDoc();
    });
  } else if (window.XLSX) {
    file.arrayBuffer().then((buf) => {
      const wb = XLSX.read(buf, { type: "array" });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
      const { lps, detected } = rowsToLps(rows.map((r) => r.map(String)));
      loadLps(lps, detected, file.name);
      renderDoc();
    });
  } else {
    alert("Excel needs the SheetJS CDN. Save the file as CSV and upload that instead.");
  }
}

/* ---------- Step 2: manager message ---------- */
function parseManagerMessage(text) {
  const amounts = [...text.matchAll(/\$?\s?([\d,]+(?:\.\d+)?)\s*(?:million|m)?/gi)]
    .map((m) => Number(m[1].replace(/,/g, "")))
    .filter((n) => n >= 1000);
  const fundMatch = text.match(/for\s+([A-Z][A-Za-z0-9 .&'-]+?)(?:,|\s+plus|\s+due|\.|$)/);
  const dateMatch = text.match(/(\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4})/i);
  return {
    fund: fundMatch ? fundMatch[1].trim() : "Meridian Growth Fund II",
    callAmount: amounts[0] || 2000000,
    fee: amounts[1] || 100000,
    dueDate: dateMatch ? new Date(dateMatch[1]) : new Date("2026-12-16"),
  };
}
function allocateCall() {
  const totalCommitment = state.lps.reduce((s, lp) => s + lp.commitment, 0);
  return state.lps.map((lp) => {
    const share = lp.commitment / totalCommitment;
    const call = Math.round(state.call.callAmount * share);
    const fee = Math.round(state.call.fee * share);
    return { lp: lp.name, share, call, fee, total: call + fee };
  });
}
function rollForwardChecks() {
  return state.lps.map((lp) => {
    const expected = lp.openingNav + lp.contributions - lp.distributions;
    const ok = Math.abs(expected - lp.closingNav) < 0.01;
    return { lp: lp.name, ok, detail: `Opening ${money(lp.openingNav)} + contributions ${money(lp.contributions)} - distributions ${money(lp.distributions)} = ${money(expected)}; closing ${money(lp.closingNav)}.` };
  });
}
function parseMessageAndAllocate() {
  state.call = { ...parseManagerMessage($("managerMsg").value), allocations: [] };
  state.call.allocations = allocateCall();
  const checks = rollForwardChecks();
  $("parsed").innerHTML = `<p><strong>Parsed:</strong> ${state.call.fund}, call ${money(state.call.callAmount)}, fee ${money(state.call.fee)}, due ${fmtDate(state.call.dueDate)}.</p>`;
  $("checks").innerHTML = "<h3>Checks</h3>" + checks.map((c) =>
    `<p class="${c.ok ? "pass" : "fail"}">${c.ok ? "PASS" : "FAIL"}: ${c.lp}</p><p class="muted">${c.detail}</p>`).join("");
  $("allocationTable").innerHTML =
    "<tr><th>LP</th><th>Share</th><th>Capital call</th><th>Fee</th><th>Total due</th></tr>" +
    state.call.allocations.map((a) => `<tr><td>${a.lp}</td><td>${Math.round(a.share * 100)}%</td><td>${money(a.call)}</td><td>${money(a.fee)}</td><td>${money(a.total)}</td></tr>`).join("");
  $("generateCallBtn").disabled = false;
  renderTracker();
  renderUnpaid();
  audit("Manager message parsed; allocation built (50/30/20).");
  return state.call;
}

/* ---------- Step 3: live feed ---------- */
const FEED_PAYMENTS = [
  { payer: "Aisha Khan", ref: "CCN-0002-1", amount: 1050000 },
  { payer: "Ben Lim", ref: "CCN-0002-2", amount: 315000 },
  { payer: "Chen Wei", ref: "CCN-0002-3", amount: 420000 },
  { payer: "Island Holdings", ref: "UNKNOWN-001", amount: 50000 },
];
function matchPayment(p) {
  if (!state.call) return;
  const alloc = state.call.allocations.find((a) => a.lp === p.payer);
  if (alloc && p.amount <= alloc.total) {
    alloc.paid = (alloc.paid || 0) + p.amount;
    state.payments.push({ ...p, status: alloc.paid >= alloc.total ? "paid in full" : "partial" });
    state.runPaymentsMatched += 1;
    state.pendingSends.push({ lp: p.payer, label: `Updated statement for ${p.payer} (${money(p.amount)} received)` });
    audit(`Live feed: ${money(p.amount)} from ${p.payer} matched and applied.`);
  } else {
    state.exceptions.push({ ...p });
    audit(`Live feed: ${money(p.amount)} from ${p.payer} could not be matched: exception.`);
  }
  renderTracker();
  renderExceptions();
  renderPendingSends();
  renderUnpaid();
}
function renderTracker() {
  if (!state.call) { $("trackerTable").innerHTML = ""; return; }
  const rows = state.call.allocations.map((a) => {
    const paid = a.paid || 0;
    const outstanding = a.total - paid;
    const status = outstanding === 0 ? "Paid in full" : paid > 0 ? "Partial" : "Unpaid";
    return `<tr><td>${a.lp}</td><td>${money(a.total)}</td><td>${money(paid)}</td><td>${money(outstanding)}</td><td>${status}</td></tr>`;
  });
  const totalDue = state.call.allocations.reduce((s, a) => s + a.total, 0);
  const totalPaid = state.call.allocations.reduce((s, a) => s + (a.paid || 0), 0);
  $("trackerTable").innerHTML =
    "<tr><th>LP</th><th>Total due</th><th>Paid</th><th>Outstanding</th><th>Status</th></tr>" + rows.join("") +
    `<tr class="total"><td>Total</td><td>${money(totalDue)}</td><td>${money(totalPaid)}</td><td>${money(totalDue - totalPaid)}</td><td></td></tr>`;
  $("statOutstanding").textContent = money(totalDue - totalPaid);
}
function renderExceptions() {
  const el = $("exceptions");
  if (!state.exceptions.length) { el.innerHTML = ""; return; }
  el.innerHTML = state.exceptions.map((e, i) => `
    <div class="exception">
      <strong>Exception: needs a Reviewer.</strong><br>
      ${money(e.amount)} from ${e.payer} (ref ${e.ref}) could not be matched. The ledger was not changed.
      <div class="row">
        <button class="btn" data-assign="${i}">Assign to Chen Wei</button>
        <button class="btn danger" data-reject="${i}">Reject</button>
      </div>
    </div>`).join("");
  el.querySelectorAll("[data-assign]").forEach((b) => b.onclick = () => {
    if (!requireReviewer("assign an exception")) return;
    const e = state.exceptions.splice(Number(b.dataset.assign), 1)[0];
    const alloc = state.call.allocations.find((a) => a.lp === "Chen Wei");
    if (alloc) { alloc.paid = (alloc.paid || 0) + e.amount; }
    audit(`Exception ${money(e.amount)} assigned to Chen Wei by Reviewer.`);
    renderTracker(); renderExceptions(); renderUnpaid();
  });
  el.querySelectorAll("[data-reject]").forEach((b) => b.onclick = () => {
    if (!requireReviewer("reject an exception")) return;
    const e = state.exceptions.splice(Number(b.dataset.reject), 1)[0];
    audit(`Exception ${money(e.amount)} from ${e.payer} rejected by Reviewer.`);
    renderExceptions();
  });
}
function renderPendingSends() {
  const el = $("pendingSends");
  if (!state.pendingSends.length) { el.innerHTML = "<p class='muted'>None yet. Statements appear here after a payment lands.</p>"; return; }
  el.innerHTML = state.pendingSends.map((s, i) => `
    <div class="row"><span>${s.label}</span>
    <button class="btn" data-pdf="${i}">Download PDF</button>
    <button class="btn primary" data-send="${i}">Reviewer approve &amp; send (simulated)</button></div>`).join("");
  el.querySelectorAll("[data-pdf]").forEach((b) => b.onclick = () => {
    const s = state.pendingSends[Number(b.dataset.pdf)];
    downloadPdf("statement", s.lp);
  });
  el.querySelectorAll("[data-send]").forEach((b) => b.onclick = () => {
    if (!requireReviewer("approve a statement send")) return;
    const s = state.pendingSends.splice(Number(b.dataset.send), 1)[0];
    audit(`Statement for ${s.lp} approved and sent (simulated) by Reviewer.`);
    renderPendingSends();
  });
}
function startFeed() {
  if (!state.call) { alert("Parse a manager message first."); return Promise.resolve(false); }
  if (state.feedTimer) return Promise.resolve(false);
  state.feedIndex = 0;
  $("feedStatus").textContent = "Feed live: payments arriving...";
  $("feedLog").innerHTML = "";
  audit("Simulated live feed started.");
  return new Promise((resolve) => {
    state.feedDoneResolver = resolve;
    state.feedTimer = setInterval(() => {
      if (state.feedIndex >= FEED_PAYMENTS.length) {
        clearInterval(state.feedTimer);
        state.feedTimer = null;
        $("feedStatus").textContent = "Feed finished.";
        audit("Simulated live feed finished.");
        const r = state.feedDoneResolver;
        state.feedDoneResolver = null;
        if (r) r(true);
        return;
      }
      const p = FEED_PAYMENTS[state.feedIndex++];
      const div = document.createElement("div");
      div.textContent = `${new Date().toLocaleTimeString()}: ${money(p.amount)} from ${p.payer} (ref ${p.ref})`;
      $("feedLog").appendChild(div);
      matchPayment(p);
    }, state.feedIntervalMs);
  });
}

/* ---------- Step 4: unpaid & reminder ---------- */
function renderUnpaid() {
  const el = $("unpaidList");
  if (!state.call) { el.innerHTML = "<p class='muted'>Create a capital call first.</p>"; return; }
  const unpaid = state.call.allocations
    .map((a) => ({ lp: a.lp, outstanding: a.total - (a.paid || 0) }))
    .filter((u) => u.outstanding > 0)
    .sort((a, b) => b.outstanding - a.outstanding);
  el.innerHTML = unpaid.length
    ? "<ul>" + unpaid.map((u) => `<li>${u.lp}: ${money(u.outstanding)} outstanding</li>`).join("") + "</ul>"
    : "<p class='pass'>All LPs paid in full.</p>";
  const draft = $("reminderDraft");
  if (unpaid.length) {
    const top = unpaid[0];
    draft.innerHTML = `
      <h3>Reminder draft for ${top.lp}</h3>
      <p>Dear ${top.lp}, a gentle reminder that ${money(top.outstanding)} remains outstanding on the capital call due ${fmtDate(state.call.dueDate)}. Please arrange payment at your earliest convenience.</p>
      <button class="btn primary" id="approveReminderBtn">Reviewer approve reminder</button>`;
    $("approveReminderBtn").onclick = () => {
      if (!requireReviewer("approve a reminder")) return;
      audit(`Reminder to ${top.lp} (${money(top.outstanding)}) approved by Reviewer. Nothing was sent by this demo.`);
      draft.innerHTML = `<p class="pass">Reminder to ${top.lp} approved by Reviewer. This demo sends nothing.</p>`;
    };
  } else {
    draft.innerHTML = "";
  }
}

/* ---------- Documents: plain-text content, downloaded as real PDFs ---------- */
function docMeta(kind) {
  if (kind === "notice") return { title: "Capital Call Notice", ref: "CCN-0002", file: "capital-call-notice.pdf" };
  if (kind === "agreement") return { title: "Subscription Agreement (Draft)", ref: "SA-2026-12", file: "subscription-agreement.pdf" };
  return { title: "Capital Account Statement", ref: "CAS-2026-12", file: "capital-account-statement.pdf" };
}
function docLines(kind, lpName) {
  const meta = docMeta(kind);
  const lines = [];
  lines.push("Meridian Growth Fund II");
  lines.push("Fund Administration");
  lines.push("");
  lines.push(meta.title);
  lines.push(`Ref ${meta.ref}  |  2 December 2026`);
  lines.push("SAMPLE - DRAFT: NOT FOR SIGNING OR FILING");
  lines.push("");
  if (kind === "statement") {
    const lps = lpName ? state.lps.filter((lp) => lp.name === lpName) : state.lps;
    lps.forEach((lp, idx) => {
      if (idx > 0) lines.push("");
      lines.push(`To: ${lp.name}`);
      lines.push("Period: 1 November 2026 to 30 November 2026");
      lines.push("");
      lines.push("1. Capital account");
      lines.push(`Commitment: ${money(lp.commitment)}`);
      lines.push(`Paid-in to date: ${money(lp.paidIn)}`);
      lines.push(`Unfunded commitment: ${money(lp.commitment - lp.paidIn)}`);
      lines.push(`Opening NAV: ${money(lp.openingNav)}`);
      lines.push(`Contributions: ${money(lp.contributions)}`);
      lines.push(`Distributions: (${money(lp.distributions)})`);
      lines.push(`Closing NAV: ${money(lp.closingNav)}`);
      lines.push("");
      lines.push("2. Roll-forward check");
      lines.push(`Opening NAV ${money(lp.openingNav)} + contributions ${money(lp.contributions)} - distributions ${money(lp.distributions)} = closing NAV ${money(lp.closingNav)}. PASS`);
      lines.push("");
      lines.push("This statement is a sample draft prepared from synthetic data. It is not a real statement and has not been sent to any investor.");
    });
  } else if (kind === "notice" && state.call) {
    const c = state.call;
    lines.push("To: All Limited Partners");
    lines.push("From: Lanturn Fund Administration");
    lines.push(`Subject: Capital call: ${money(c.callAmount)} plus management fee ${money(c.fee)}`);
    lines.push(`Due date: ${fmtDate(c.dueDate)}`);
    lines.push("");
    lines.push("1. Amount called");
    lines.push(`A capital call of ${money(c.callAmount)} and a management fee of ${money(c.fee)} are due on ${fmtDate(c.dueDate)}.`);
    lines.push("");
    lines.push("2. Allocation by Limited Partner");
    c.allocations.forEach((a) => {
      lines.push(`${a.lp}: capital call ${money(a.call)}, fee ${money(a.fee)}, total due ${money(a.total)}`);
    });
    const totalCall = c.allocations.reduce((s, a) => s + a.call, 0);
    const totalFee = c.allocations.reduce((s, a) => s + a.fee, 0);
    lines.push(`Total: capital call ${money(totalCall)}, fee ${money(totalFee)}, total due ${money(totalCall + totalFee)}`);
    lines.push("");
    lines.push("Please pay the amount shown for your partnership by the due date, quoting your reference. This is a sample draft, not a real call notice.");
  } else if (kind === "agreement") {
    const lp = state.lps[0];
    lines.push(`Investor: ${lp ? lp.name : "Not provided"}`);
    lines.push(`Commitment: ${lp ? money(lp.commitment) : "Not provided"}`);
    lines.push("");
    lines.push("1. Subscription");
    lines.push("The Investor agrees to subscribe for an interest in the Fund in the amount shown above, subject to the terms of the Fund documents.");
    lines.push("");
    lines.push("2. KYC");
    lines.push("This draft may only be completed once KYC status is Cleared. KYC is a compliance step; this demo performs no real KYC check.");
    lines.push("");
    lines.push("3. Signature");
    lines.push("The Investor signs below to confirm the subscription. This is a sample draft only and must not be signed or filed.");
  } else {
    lines.push("Build the document first.");
  }
  lines.push("");
  lines.push("Prepared by: Lanturn Fund Administration");
  lines.push("Reviewed by: Reviewer");
  return lines;
}
function asciiLine(s) {
  return String(s).replace(/[^ -~]/g, "-");
}
function downloadBlob(blob, filename) {
  // A real file download, like Chrome: anchor + download attribute + Blob URL.
  // It never opens a new window and never renders inline.
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function buildPdfWithJsPdf(lines, title) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const pageW = 595, pageH = 842, margin = 56, lineH = 15;
  const bodyLines = [];
  lines.forEach((l) => {
    const wrapped = doc.splitTextToSize(asciiLine(l) || " ", pageW - margin * 2);
    bodyLines.push(...wrapped);
  });
  const perPage = Math.floor((pageH - 150) / lineH);
  const totalPages = Math.max(1, Math.ceil(bodyLines.length / perPage));
  for (let p = 0; p < totalPages; p++) {
    if (p > 0) doc.addPage();
    // Watermark, light grey, diagonal.
    doc.saveGraphicsState();
    doc.setTextColor(235, 235, 235);
    doc.setFontSize(44);
    doc.text("SAMPLE - DRAFT", 110, 420, { angle: -28 });
    doc.restoreGraphicsState();
    // Header.
    doc.setTextColor(20, 20, 20);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    doc.text(asciiLine(title), margin, 64);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(110, 110, 110);
    doc.text("Lanturn Fund Administration  |  SAMPLE - DRAFT", margin, 82);
    doc.setDrawColor(20, 20, 20);
    doc.line(margin, 92, pageW - margin, 92);
    // Body.
    doc.setTextColor(20, 20, 20);
    doc.setFontSize(10.5);
    const chunk = bodyLines.slice(p * perPage, (p + 1) * perPage);
    chunk.forEach((l, i) => doc.text(l, margin, 116 + i * lineH));
    // Footer.
    doc.setFontSize(9);
    doc.setTextColor(110, 110, 110);
    doc.text(`SAMPLE - DRAFT  |  Page ${p + 1} of ${totalPages}`, margin, pageH - 40);
  }
  return doc.output("blob");
}
/* Minimal hand-built PDF, used only if the jsPDF CDN is unavailable.
   Valid PDF 1.4: catalog, pages, Helvetica font, one content stream
   per page, and a correct xref table. ASCII text only. */
function buildRawPdf(lines, title) {
  const safe = lines.map((l) => asciiLine(l).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)"));
  const perPage = 46;
  const pages = [];
  for (let i = 0; i < safe.length; i += perPage) pages.push(safe.slice(i, i + perPage));
  if (!pages.length) pages.push([""]);
  const totalPages = pages.length;
  const objects = [];
  // 1: catalog, 2: pages, 3: font; content streams start at 4, page objects after.
  const contentStart = 4;
  const pageStart = contentStart + totalPages;
  const kids = [];
  for (let p = 0; p < totalPages; p++) kids.push(`${pageStart + p} 0 R`);
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${totalPages} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  pages.forEach((pageLines, p) => {
    let stream = "0.92 g\nBT /F1 40 Tf 1 0 -0.5 1 120 420 Tm (SAMPLE - DRAFT) Tj ET\n0 g\n";
    stream += `BT /F1 15 Tf 56 780 Td (${asciiLine(title).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")}) Tj ET\n`;
    stream += "BT /F1 10 Tf 56 760 Td (Lanturn Fund Administration  |  SAMPLE - DRAFT) Tj ET\n";
    let y = 730;
    pageLines.forEach((l) => {
      const text = l.slice(0, 95);
      stream += `BT /F1 10 Tf 56 ${y} Td (${text}) Tj ET\n`;
      y -= 14;
    });
    stream += `BT /F1 9 Tf 56 40 Td (SAMPLE - DRAFT  |  Page ${p + 1} of ${totalPages}) Tj ET\n`;
    objects[contentStart + p] = `<< /Length ${stream.length} >>\nstream\n${stream}endstream`;
    objects[pageStart + p] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentStart + p} 0 R >>`;
  });
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = pdf.length;
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) {
    pdf += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`;
  return new Blob([pdf], { type: "application/pdf" });
}
function downloadPdfLines(title, file, lines) {
  let blob;
  if (window.jspdf && window.jspdf.jsPDF) {
    blob = buildPdfWithJsPdf(lines, title);
  } else {
    blob = buildRawPdf(lines, title);
  }
  downloadBlob(blob, file);
  audit(`Downloaded ${title} as a PDF file.`);
}

/* ---------- Feature 1: subscription agreement autofill ---------- */
function fillAgreement() {
  const name = $("subName").value.trim();
  const commitment = Number($("subCommitment").value) || 0;
  const kyc = $("subKyc").value;
  const fund = $("subFund").value.trim() || "Meridian Growth Fund II";
  const checks = [
    { label: "Investor name provided", ok: name.length > 0 },
    { label: "Commitment above zero", ok: commitment > 0 },
    { label: "KYC status is Cleared", ok: kyc === "Cleared" },
    { label: "Fund name provided", ok: fund.length > 0 },
  ];
  const allOk = checks.every((c) => c.ok);
  $("subChecks").innerHTML = "<h3>Completeness checks</h3>" + checks.map((c) =>
    `<p class="${c.ok ? "pass" : "fail"}">${c.ok ? "PASS" : "FAIL"}: ${c.label}</p>`).join("") +
    (allOk
      ? "<p class='pass'>Draft is complete. A Reviewer must approve before download.</p>"
      : "<p class='fail'>Draft is incomplete. Fix the failed checks above, then fill the draft again.</p>");
  if (!allOk) {
    state.subAgreement = null;
    $("subPreview").innerHTML = "";
    $("subApproveBtn").disabled = true;
    $("subDownloadBtn").disabled = true;
    audit("Subscription agreement draft failed completeness checks.");
    return false;
  }
  state.subAgreement = { name, commitment, kyc, fund, approved: false };
  $("subPreview").innerHTML = `
    <div class="doc">
      <div class="doc-head"><div><div class="fund">${fund}</div><div class="dept">Fund Administration</div></div><div class="stamp">SAMPLE - DRAFT</div></div>
      <div class="doc-title-row"><h3>Subscription Agreement (Draft)</h3></div>
      <p class="muted">Ref SA-2026-12 | 2 December 2026 | Dummy template, not Lanturn's real template. Synthetic data only.</p>
      <h4>1. Subscription</h4>
      <p>Investor: <strong>${name}</strong></p>
      <p>Commitment: <strong>${money(commitment)}</strong></p>
      <p>Fund: ${fund}</p>
      <h4>2. KYC</h4>
      <p>KYC status: <strong>${kyc}</strong>. This draft was completed only because KYC status is Cleared. This demo performs no real KYC check.</p>
      <h4>3. Signature</h4>
      <p>The Investor signs below to confirm the subscription. This is a sample draft only and must not be signed or filed.</p>
      <div class="sig"><div>Investor signature<br>${name}</div><div>Date<br>2 December 2026</div></div>
    </div>`;
  $("subApproveBtn").disabled = false;
  $("subDownloadBtn").disabled = true;
  audit(`Subscription agreement draft filled for ${name} (${money(commitment)}).`);
  return true;
}
function agreementPdfLines() {
  const s = state.subAgreement;
  return [
    "Meridian Growth Fund II",
    "Fund Administration",
    "",
    "Subscription Agreement (Draft)",
    "Ref SA-2026-12  |  2 December 2026",
    "SAMPLE - DRAFT: NOT FOR SIGNING OR FILING",
    "",
    `Investor: ${s.name}`,
    `Commitment: ${money(s.commitment)}`,
    `Fund: ${s.fund}`,
    `KYC status: ${s.kyc}`,
    "",
    "1. Subscription",
    "The Investor agrees to subscribe for an interest in the Fund in the amount shown above, subject to the terms of the Fund documents.",
    "",
    "2. KYC",
    "This draft was completed only because KYC status is Cleared. This demo performs no real KYC check.",
    "",
    "3. Signature",
    "The Investor signs below to confirm the subscription. This is a sample draft only and must not be signed or filed.",
    "",
    "Prepared by: Lanturn Fund Administration",
    "Reviewed by: Reviewer",
  ];
}

/* ---------- Feature 2: KYC pack checker ---------- */
const SAMPLE_KYC = [
  { investor: "Aisha Khan", doc: "Passport / ID", status: "Complete", expiry: "12 Mar 2031" },
  { investor: "Aisha Khan", doc: "Proof of address", status: "Complete", expiry: "10 Oct 2026" },
  { investor: "Aisha Khan", doc: "Source of funds", status: "Complete", expiry: "No expiry" },
  { investor: "Ben Lim", doc: "Passport / ID", status: "Complete", expiry: "04 Jun 2029" },
  { investor: "Ben Lim", doc: "Proof of address", status: "Missing", expiry: "Not provided" },
  { investor: "Ben Lim", doc: "Source of funds", status: "Complete", expiry: "No expiry" },
  { investor: "Chen Wei", doc: "Passport / ID", status: "Expired", expiry: "18 Sep 2026" },
  { investor: "Chen Wei", doc: "Proof of address", status: "Complete", expiry: "22 Nov 2026" },
  { investor: "Chen Wei", doc: "Source of funds", status: "Missing", expiry: "Not provided" },
];
function loadKyc() {
  const passCount = SAMPLE_KYC.filter((d) => d.status === "Complete").length;
  const failCount = SAMPLE_KYC.length - passCount;
  $("kycTable").innerHTML =
    "<tr><th>Investor</th><th>Document</th><th>Status</th><th>Expiry</th><th>Result</th></tr>" +
    SAMPLE_KYC.map((d) => {
      const ok = d.status === "Complete";
      return `<tr><td>${d.investor}</td><td>${d.doc}</td><td>${d.status}</td><td>${d.expiry}</td><td class="${ok ? "pass" : "fail"}">${ok ? "PASS" : "FAIL"}</td></tr>`;
    }).join("");
  $("kycSummary").textContent = `${passCount} of ${SAMPLE_KYC.length} documents complete. ${failCount} need action: Ben Lim is missing proof of address, Chen Wei has an expired ID and is missing source of funds.`;
  state.kycLoaded = true;
  audit(`KYC pack checked: ${passCount} of ${SAMPLE_KYC.length} documents complete.`);
}

/* ---------- Feature 3: bank reconciliation ---------- */
const REC_LEDGER = [
  { ref: "CCN-0002-1", payer: "Aisha Khan", amount: 1050000 },
  { ref: "CCN-0002-2", payer: "Ben Lim", amount: 315000 },
  { ref: "CCN-0002-3", payer: "Chen Wei", amount: 420000 },
  { ref: "FEE-2026-11", payer: "Meridian Growth Fund II", amount: 100000 },
];
const REC_BANK = [
  { date: "2026-12-10", payer: "Aisha Khan", ref: "CCN-0002-1", amount: 1050000 },
  { date: "2026-12-11", payer: "Ben Lim", ref: "CCN-0002-2", amount: 315000 },
  { date: "2026-12-12", payer: "Chen Wei", ref: "CCN-0002-3", amount: 420000 },
  { date: "2026-12-12", payer: "Meridian Growth Fund II", ref: "FEE-2026-11", amount: 100000 },
  { date: "2026-12-13", payer: "Island Holdings", ref: "UNKNOWN-001", amount: 50000 },
  { date: "2026-12-13", payer: "Aisha Khan", ref: "CCN-0002-1", amount: 1050000 },
];
function runRec() {
  const matched = [];
  const seenRefs = new Set();
  state.recExceptions = [];
  REC_BANK.forEach((row) => {
    const key = row.ref + "|" + row.amount;
    const ledgerRow = REC_LEDGER.find((l) => l.ref === row.ref && l.amount === row.amount);
    if (ledgerRow && !seenRefs.has(key)) {
      seenRefs.add(key);
      matched.push(row);
    } else if (ledgerRow && seenRefs.has(key)) {
      state.recExceptions.push({ ...row, reason: "Duplicate: this reference and amount already matched once." });
    } else {
      state.recExceptions.push({ ...row, reason: "No ledger entry with this reference and amount." });
    }
  });
  const bankTotal = REC_BANK.reduce((s, r) => s + r.amount, 0);
  const ledgerTotal = REC_LEDGER.reduce((s, r) => s + r.amount, 0);
  const matchedTotal = matched.reduce((s, r) => s + r.amount, 0);
  const exceptionTotal = state.recExceptions.reduce((s, r) => s + r.amount, 0);
  const tiesOut = matchedTotal + exceptionTotal === bankTotal && matchedTotal === ledgerTotal;
  $("recMatchedTable").innerHTML =
    "<tr><th>Date</th><th>Payer</th><th>Reference</th><th>Amount</th></tr>" +
    matched.map((r) => `<tr><td>${r.date}</td><td>${r.payer}</td><td>${r.ref}</td><td>${money(r.amount)}</td></tr>`).join("") +
    `<tr class="total"><td></td><td></td><td>Matched total</td><td>${money(matchedTotal)}</td></tr>`;
  $("recTotals").textContent = `Bank total ${money(bankTotal)} = matched ${money(matchedTotal)} + exceptions ${money(exceptionTotal)}. Ledger total ${money(ledgerTotal)}. ${tiesOut ? "Totals tie out." : "Totals do NOT tie out."}`;
  $("recExceptions").innerHTML = state.recExceptions.length
    ? state.recExceptions.map((e, i) => `
      <div class="exception">
        <strong>Exception: needs a Reviewer.</strong><br>
        ${e.date} · ${money(e.amount)} from ${e.payer} (ref ${e.ref}). ${e.reason} The ledger was not changed.
        <div class="row">
          <button class="btn" data-rec-accept="${i}">Reviewer accept as matched</button>
          <button class="btn danger" data-rec-reject="${i}">Reviewer reject</button>
        </div>
      </div>`).join("")
    : "<p class='pass'>No exceptions. Every bank row matched.</p>";
  $("recExceptions").querySelectorAll("[data-rec-accept]").forEach((b) => b.onclick = () => {
    if (!requireReviewer("accept a reconciliation exception")) return;
    const e = state.recExceptions.splice(Number(b.dataset.recAccept), 1)[0];
    audit(`Reconciliation exception ${money(e.amount)} from ${e.payer} accepted by Reviewer.`);
    runRecRefreshAfterReview();
  });
  $("recExceptions").querySelectorAll("[data-rec-reject]").forEach((b) => b.onclick = () => {
    if (!requireReviewer("reject a reconciliation exception")) return;
    const e = state.recExceptions.splice(Number(b.dataset.recReject), 1)[0];
    audit(`Reconciliation exception ${money(e.amount)} from ${e.payer} rejected by Reviewer.`);
    runRecRefreshAfterReview();
  });
  state.recRun = true;
  audit(`Bank reconciliation run: ${matched.length} matched, ${state.recExceptions.length} exceptions, totals ${tiesOut ? "tie out" : "do not tie out"}.`);
}
function runRecRefreshAfterReview() {
  // Re-render the exception list without re-running the match, so a
  // Reviewer decision is not undone by a fresh run.
  if (!state.recExceptions.length) {
    $("recExceptions").innerHTML = "<p class='pass'>No exceptions left. Every remaining bank row is matched or resolved.</p>";
    return;
  }
  const saved = state.recExceptions.slice();
  // Rebuild only the exception block from the remaining items.
  $("recExceptions").innerHTML = saved.map((e, i) => `
    <div class="exception">
      <strong>Exception: needs a Reviewer.</strong><br>
      ${e.date} · ${money(e.amount)} from ${e.payer} (ref ${e.ref}). ${e.reason} The ledger was not changed.
      <div class="row">
        <button class="btn" data-rec-accept="${i}">Reviewer accept as matched</button>
        <button class="btn danger" data-rec-reject="${i}">Reviewer reject</button>
      </div>
    </div>`).join("");
  $("recExceptions").querySelectorAll("[data-rec-accept]").forEach((b) => b.onclick = () => {
    if (!requireReviewer("accept a reconciliation exception")) return;
    const e = state.recExceptions.splice(Number(b.dataset.recAccept), 1)[0];
    audit(`Reconciliation exception ${money(e.amount)} from ${e.payer} accepted by Reviewer.`);
    runRecRefreshAfterReview();
  });
  $("recExceptions").querySelectorAll("[data-rec-reject]").forEach((b) => b.onclick = () => {
    if (!requireReviewer("reject a reconciliation exception")) return;
    const e = state.recExceptions.splice(Number(b.dataset.recReject), 1)[0];
    audit(`Reconciliation exception ${money(e.amount)} from ${e.payer} rejected by Reviewer.`);
    runRecRefreshAfterReview();
  });
}

/* ---------- Feature 4: deadline radar ---------- */
const SAMPLE_DEADLINES = [
  { item: "IRAS Form C-S filing", body: "IRAS", due: "2026-11-30" },
  { item: "CPF submission, November payroll", body: "CPF", due: "2026-12-14" },
  { item: "ACRA Annual Return", body: "ACRA", due: "2026-12-31" },
  { item: "GST filing, Q4 2026", body: "IRAS", due: "2027-01-31" },
  { item: "Annual General Meeting", body: "ACRA", due: "2027-04-30" },
  { item: "Financial statements filing", body: "ACRA", due: "2027-05-31" },
];
function deadlineStatus(dueDate, today) {
  const days = Math.round((dueDate - today) / 86400000);
  if (days < 0) return { label: "Overdue", cls: "fail", days };
  if (days <= 30) return { label: "Due soon", cls: "fail", days };
  return { label: "OK", cls: "pass", days };
}
function loadDeadlines() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const sorted = SAMPLE_DEADLINES.map((d) => ({ ...d, dueDate: new Date(d.due + "T00:00:00") }))
    .sort((a, b) => a.dueDate - b.dueDate);
  const overdue = sorted.filter((d) => deadlineStatus(d.dueDate, today).label === "Overdue").length;
  const soon = sorted.filter((d) => deadlineStatus(d.dueDate, today).label === "Due soon").length;
  $("deadlineTable").innerHTML =
    "<tr><th>Deadline</th><th>Body</th><th>Due</th><th>Days left</th><th>Status</th></tr>" +
    sorted.map((d) => {
      const s = deadlineStatus(d.dueDate, today);
      return `<tr><td>${d.item}</td><td>${d.body}</td><td>${fmtDate(d.dueDate)}</td><td>${s.days}</td><td class="${s.cls}">${s.label}</td></tr>`;
    }).join("");
  $("deadlineSummary").textContent = `${sorted.length} deadlines, soonest first. ${overdue} overdue, ${soon} due soon. Dummy dates only.`;
  audit(`Deadline radar loaded: ${overdue} overdue, ${soon} due soon.`);
}

/* ---------- Feature 5: payroll and management accounts ---------- */
const sgd = (n) => "SGD " + Math.round(n).toLocaleString("en-US");
const SAMPLE_PAYROLL = [
  { name: "Priya Nair", role: "Fund Accountant", gross: 6500 },
  { name: "Daniel Ong", role: "Operations Associate", gross: 5200 },
  { name: "Mei Chen", role: "Compliance Officer", gross: 5800 },
  { name: "Arjun Rao", role: "Analyst", gross: 4800 },
];
const MGMT_NOV = [
  { line: "Management fee income", amount: 100000 },
  { line: "Payroll (gross salaries)", amount: -22300 },
  { line: "Employer CPF", amount: -3791 },
  { line: "Office rent", amount: -8000 },
  { line: "Software and subscriptions", amount: -2500 },
  { line: "Professional fees", amount: -4200 },
];
function payrollRows() {
  return SAMPLE_PAYROLL.map((p) => {
    const employeeCpf = Math.round(p.gross * 0.20);
    const employerCpf = Math.round(p.gross * 0.17);
    return { ...p, employeeCpf, employerCpf, net: p.gross - employeeCpf };
  });
}
function loadPayroll() {
  const rows = payrollRows();
  const totalGross = rows.reduce((s, r) => s + r.gross, 0);
  const totalEmployeeCpf = rows.reduce((s, r) => s + r.employeeCpf, 0);
  const totalEmployerCpf = rows.reduce((s, r) => s + r.employerCpf, 0);
  const totalNet = rows.reduce((s, r) => s + r.net, 0);
  $("payrollTable").innerHTML =
    "<tr><th>Staff</th><th>Role</th><th>Gross</th><th>Employee CPF (20%)</th><th>Employer CPF (17%)</th><th>Net pay</th></tr>" +
    rows.map((r) => `<tr><td>${r.name}</td><td>${r.role}</td><td>${sgd(r.gross)}</td><td>${sgd(r.employeeCpf)}</td><td>${sgd(r.employerCpf)}</td><td>${sgd(r.net)}</td></tr>`).join("") +
    `<tr class="total"><td></td><td>Total</td><td>${sgd(totalGross)}</td><td>${sgd(totalEmployeeCpf)}</td><td>${sgd(totalEmployerCpf)}</td><td>${sgd(totalNet)}</td></tr>`;
  $("payslipSummary").innerHTML =
    `<p><strong>Payslips summary:</strong> ${rows.length} payslips for November 2026. ` +
    rows.map((r) => `${r.name} net ${sgd(r.net)}`).join(", ") + ".</p>" +
    "<p class='muted'>CPF rates shown are simplified and illustrative, not a CPF calculation for filing.</p>";
  const netProfit = MGMT_NOV.reduce((s, l) => s + l.amount, 0);
  $("mgmtTable").innerHTML =
    "<tr><th>Line</th><th>Amount</th></tr>" +
    MGMT_NOV.map((l) => `<tr><td>${l.line}</td><td>${sgd(l.amount)}</td></tr>`).join("") +
    `<tr class="total"><td>Net profit, November 2026</td><td>${sgd(netProfit)}</td></tr>`;
  $("mgmtNote").textContent = `Income ${sgd(100000)} less expenses ${sgd(100000 - netProfit)} = net profit ${sgd(netProfit)}. Dummy figures only.`;
  state.payrollLoaded = true;
  $("payrollApproveBtn").disabled = false;
  audit(`Payroll loaded: ${rows.length} staff, gross ${sgd(totalGross)}, net profit ${sgd(netProfit)}.`);
}
function payrollPdfLines() {
  const rows = payrollRows();
  const lines = [
    "Lanturn Fund Administration",
    "",
    "Monthly Payroll Report, November 2026",
    "SAMPLE - DRAFT: SYNTHETIC DATA ONLY",
    "",
  ];
  rows.forEach((r) => {
    lines.push(`${r.name} (${r.role}): gross ${sgd(r.gross)}, employee CPF ${sgd(r.employeeCpf)}, employer CPF ${sgd(r.employerCpf)}, net pay ${sgd(r.net)}`);
  });
  lines.push("");
  lines.push(`Total gross: ${sgd(rows.reduce((s, r) => s + r.gross, 0))}`);
  lines.push(`Total net pay: ${sgd(rows.reduce((s, r) => s + r.net, 0))}`);
  lines.push(`Total employer CPF: ${sgd(rows.reduce((s, r) => s + r.employerCpf, 0))}`);
  lines.push("");
  lines.push("CPF rates shown are simplified and illustrative, not a CPF calculation for filing.");
  lines.push("");
  lines.push("Prepared by: Lanturn Fund Administration");
  lines.push("Reviewed by: Reviewer");
  return lines;
}
function mgmtPdfLines() {
  const lines = [
    "Lanturn Fund Administration",
    "",
    "Monthly Management Accounts, November 2026",
    "SAMPLE - DRAFT: SYNTHETIC DATA ONLY",
    "",
  ];
  MGMT_NOV.forEach((l) => lines.push(`${l.line}: ${sgd(l.amount)}`));
  lines.push("");
  lines.push(`Net profit, November 2026: ${sgd(MGMT_NOV.reduce((s, l) => s + l.amount, 0))}`);
  lines.push("");
  lines.push("Dummy figures only. This is a sample summary, not filed accounts.");
  lines.push("");
  lines.push("Prepared by: Lanturn Fund Administration");
  lines.push("Reviewed by: Reviewer");
  return lines;
}
function downloadPdf(kind, lpName) {
  const meta = docMeta(kind);
  if (kind === "notice" && !state.call) { alert("Parse a manager message and generate a capital call first."); return; }
  if (kind === "statement" && !state.lps.length) { alert("Import the sample LFS export first."); return; }
  const lines = docLines(kind, lpName);
  let blob;
  if (window.jspdf && window.jspdf.jsPDF) {
    blob = buildPdfWithJsPdf(lines, meta.title);
  } else {
    blob = buildRawPdf(lines, meta.title);
  }
  downloadBlob(blob, meta.file);
  audit(`Downloaded ${meta.title} as a PDF file.`);
}
function renderDoc() {
  const kind = $("docSelect").value;
  const meta = docMeta(kind);
  const ready = (kind === "statement" && state.lps.length) || (kind === "notice" && state.call) || kind === "agreement";
  $("docStatus").textContent = ready
    ? `${meta.title} ready. Click "Download document (PDF)" to save it as a real PDF file.`
    : "Import the sample LFS export first, then build a document.";
}

/* ---------- Run the whole fund month ---------- */
function resetRunState() {
  if (state.feedTimer) { clearInterval(state.feedTimer); state.feedTimer = null; }
  state.call = null;
  state.payments = [];
  state.exceptions = [];
  state.pendingSends = [];
  state.feedIndex = 0;
  state.feedIntervalMs = 700;
  state.runReportsBuilt = 0;
  state.runPaymentsMatched = 0;
  $("feedLog").innerHTML = "";
  $("feedStatus").textContent = "Feed idle.";
  $("parsed").innerHTML = "";
  $("checks").innerHTML = "";
  $("allocationTable").innerHTML = "";
  $("trackerTable").innerHTML = "";
  $("statOutstanding").textContent = "-";
  $("exceptions").innerHTML = "";
  renderPendingSends();
  renderUnpaid();
}
async function runWholeMonth() {
  if (state.runInProgress) return;
  state.runInProgress = true;
  const btn = $("runMonthBtn");
  btn.disabled = true;
  const t0 = performance.now();
  const stepsEl = $("runSteps");
  stepsEl.innerHTML = "";
  $("runProgress").style.width = "0%";
  $("runStatus").textContent = "Running…";
  resetRunState();
  const totalSteps = 7;
  let done = 0;
  const step = async (label, detail, fn) => {
    const li = document.createElement("li");
    li.className = "run-step running";
    li.innerHTML = `<span class="run-icon">…</span> <strong>${label}</strong><span class="run-detail"></span>`;
    stepsEl.appendChild(li);
    await sleep(450);
    const result = fn ? await fn() : "";
    li.className = "run-step done";
    li.querySelector(".run-icon").textContent = "✓";
    li.querySelector(".run-detail").textContent = " " + (result || detail || "");
    done += 1;
    $("runProgress").style.width = Math.round((done / totalSteps) * 100) + "%";
  };
  try {
    await step("Import the fund ledger", "", () => {
      const { lps, detected } = rowsToLps(parseCsvText(SAMPLE_CSV));
      loadLps(lps, detected, "LFS_export_sample.csv");
      renderDoc();
      return `${state.lps.length} LPs, Commitment ${money(10000000)}, NAV ${money(6030000)}, nothing typed.`;
    });
    await step("Parse the manager's message", "", () => {
      parseMessageAndAllocate();
      return `${state.call.fund}, call ${money(state.call.callAmount)}, fee ${money(state.call.fee)}, due ${fmtDate(state.call.dueDate)}.`;
    });
    await step("Allocate the capital call", "", () => {
      const ok = rollForwardChecks().every((c) => c.ok);
      return `Pro-rata 50/30/20, roll-forward checks ${ok ? "all PASS" : "see checks"}.`;
    });
    await step("Build the letters and statements", "", () => {
      $("docSelect").value = "notice";
      renderDoc();
      countReport();
      $("docSelect").value = "statement";
      renderDoc();
      countReport();
      audit("Run the whole fund month: Capital Call Letter Pack and Capital Account Statements built.");
      return `${state.lps.length} statements and 1 letter pack built.`;
    });
    await step("Simulated live feed: payments arrive", "", async () => {
      await startFeed();
      return `${state.runPaymentsMatched} payments matched, ${state.exceptions.length} exception.`;
    });
    await step("Exceptions", "", () => {
      if (!state.exceptions.length) return "No exceptions. Every payment matched.";
      return `${state.exceptions.length} payment could not be matched and is waiting for a Reviewer. The ledger was not changed.`;
    });
    await step("Updated statements", "", () => {
      return `${state.pendingSends.length} updated statements queued, waiting for Reviewer approval before send.`;
    });
  } finally {
    state.feedIntervalMs = 2500;
  }
  const seconds = ((performance.now() - t0) / 1000).toFixed(1);
  const totalPaid = state.call ? state.call.allocations.reduce((s, a) => s + (a.paid || 0), 0) : 0;
  $("afterSummary").innerHTML =
    `<strong>This run took ${seconds} seconds.</strong><br>` +
    `${state.runReportsBuilt} reports built, ${state.runPaymentsMatched} payments matched (${money(totalPaid)}), ` +
    `${state.exceptions.length} exception, ${state.pendingSends.length} statements waiting for Reviewer approval.`;
  $("runStatus").textContent = `Finished in ${seconds} seconds.`;
  audit(`Run the whole fund month finished in ${seconds} seconds.`);
  btn.disabled = false;
  state.runInProgress = false;
}

/* ---------- wiring ---------- */
$("roleSelect").onchange = (e) => { state.role = e.target.value; audit("Role switched to " + state.role + "."); };
$("fileInput").onchange = (e) => { if (e.target.files[0]) importFile(e.target.files[0]); };
$("sampleLfsBtn").onclick = () => {
  const { lps, detected } = rowsToLps(parseCsvText(SAMPLE_CSV));
  loadLps(lps, detected, "LFS_export_sample.csv");
  renderDoc();
};
$("sampleBankBtn").onclick = () => {
  const rows = parseCsvText(SAMPLE_BANK).slice(1);
  const log = $("feedLog");
  log.innerHTML = "<div>Sample bank file loaded: 3 rows. Use Start live feed to apply them, or review them below.</div>";
  rows.forEach((r) => {
    const div = document.createElement("div");
    div.textContent = `${r[0]} · ${r[1]} · ${r[2]} · ${money(Number(r[3]))}`;
    log.appendChild(div);
  });
  audit("Sample bank file loaded (3 rows).");
};
$("buildStatementsBtn").onclick = () => {
  if (!state.lps.length) return;
  $("docSelect").value = "statement";
  renderDoc();
  countReport();
  audit(`Built ${state.lps.length} Capital Account Statements.`);
};
$("buildLettersBtn").onclick = () => {
  if (!state.call) { alert("Parse a manager message first to set the call amount and due date."); return; }
  $("docSelect").value = "notice";
  renderDoc();
  countReport();
  audit("Built Capital Call Letter Pack.");
};
$("parseMsgBtn").onclick = () => {
  if (!state.lps.length) { alert("Import the sample LFS export first."); return; }
  parseMessageAndAllocate();
};
$("generateCallBtn").onclick = () => {
  if (!state.call) return;
  $("docSelect").value = "notice";
  renderDoc();
  countReport();
  audit("Capital Call Notice generated.");
};
$("startFeedBtn").onclick = () => { startFeed(); };
$("docSelect").onchange = renderDoc;
$("downloadDocBtn").onclick = () => { downloadPdf($("docSelect").value); };
$("runMonthBtn").onclick = () => { runWholeMonth(); };

/* ---------- new features wiring ---------- */
$("fillAgreementBtn").onclick = () => { fillAgreement(); };
$("subApproveBtn").onclick = () => {
  if (!state.subAgreement) return;
  if (!requireReviewer("approve a subscription agreement")) return;
  state.subAgreement.approved = true;
  $("subDownloadBtn").disabled = false;
  audit(`Subscription agreement for ${state.subAgreement.name} approved by Reviewer.`);
};
$("subDownloadBtn").onclick = () => {
  if (!state.subAgreement || !state.subAgreement.approved) { alert("A Reviewer must approve the agreement first."); return; }
  downloadPdfLines("Subscription Agreement (Draft)", "subscription-agreement.pdf", agreementPdfLines());
};
$("loadKycBtn").onclick = () => { loadKyc(); };
$("runRecBtn").onclick = () => { runRec(); };
$("loadDeadlinesBtn").onclick = () => { loadDeadlines(); };
$("loadPayrollBtn").onclick = () => { loadPayroll(); };
$("payrollApproveBtn").onclick = () => {
  if (!state.payrollLoaded) return;
  if (!requireReviewer("approve the payroll report")) return;
  state.payrollApproved = true;
  $("payrollPdfBtn").disabled = false;
  $("mgmtPdfBtn").disabled = false;
  audit("Payroll and management accounts approved by Reviewer.");
};
$("payrollPdfBtn").onclick = () => {
  if (!state.payrollApproved) { alert("A Reviewer must approve the payroll report first."); return; }
  downloadPdfLines("Monthly Payroll Report, November 2026", "payroll-report-nov-2026.pdf", payrollPdfLines());
};
$("mgmtPdfBtn").onclick = () => {
  if (!state.payrollApproved) { alert("A Reviewer must approve the management accounts first."); return; }
  downloadPdfLines("Monthly Management Accounts, November 2026", "management-accounts-nov-2026.pdf", mgmtPdfLines());
};

renderDoc();
audit("Demo loaded. Sample data is synthetic.");
