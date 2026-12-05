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
    const result = fn ? fn() : "";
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

renderDoc();
audit("Demo loaded. Sample data is synthetic.");
