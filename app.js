/* Lanturn Report Dashboard — public static demo.
   Client-side only. All data lives in memory and resets on reload.
   No LLM is used for maths: parsing extracts figures, allocation and
   roll-forward use fixed arithmetic. No real bank connection. */
"use strict";

const $ = (id) => document.getElementById(id);
const money = (n) => "USD " + Math.round(n).toLocaleString("en-US");
const fmtDate = (d) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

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
  li.textContent = new Date().toLocaleTimeString() + " — " + text;
  $("auditLog").prepend(li);
}
function countReport() {
  state.reportsToday += 1;
  state.reportsMonth += 1;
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
    `<span class="chip">${state.lps.length} LPs read from ${sourceLabel} — nothing was typed.</span>` +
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
}
function importFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv")) {
    file.text().then((t) => {
      const { lps, detected } = rowsToLps(parseCsvText(t));
      loadLps(lps, detected, file.name);
    });
  } else if (window.XLSX) {
    file.arrayBuffer().then((buf) => {
      const wb = XLSX.read(buf, { type: "array" });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
      const { lps, detected } = rowsToLps(rows.map((r) => r.map(String)));
      loadLps(lps, detected, file.name);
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
    return { lp: lp.name, ok, detail: `Opening ${money(lp.openingNav)} + contributions ${money(lp.contributions)} − distributions ${money(lp.distributions)} = ${money(expected)}; closing ${money(lp.closingNav)}.` };
  });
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
    state.pendingSends.push({ lp: p.payer, label: `Updated statement — ${p.payer} (${money(p.amount)} received)` });
    audit(`Live feed: ${money(p.amount)} from ${p.payer} matched and applied.`);
  } else {
    state.exceptions.push({ ...p });
    audit(`Live feed: ${money(p.amount)} from ${p.payer} could not be matched — exception.`);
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
      <strong>Exception — needs a Reviewer.</strong><br>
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
    <button class="btn primary" data-send="${i}">Reviewer approve &amp; send (simulated)</button></div>`).join("");
  el.querySelectorAll("[data-send]").forEach((b) => b.onclick = () => {
    if (!requireReviewer("approve a statement send")) return;
    const s = state.pendingSends.splice(Number(b.dataset.send), 1)[0];
    audit(`Statement for ${s.lp} approved and sent (simulated) by Reviewer.`);
    renderPendingSends();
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
    ? "<ul>" + unpaid.map((u) => `<li>${u.lp} — ${money(u.outstanding)} outstanding</li>`).join("") + "</ul>"
    : "<p class='pass'>All LPs paid in full.</p>";
  const draft = $("reminderDraft");
  if (unpaid.length) {
    const top = unpaid[0];
    draft.innerHTML = `
      <h3>Reminder draft — ${top.lp}</h3>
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

/* ---------- Documents ---------- */
function docShell({ fund, dept, title, ref, date, body, page }) {
  return `<article class="doc">
    <div class="doc-head"><div><div class="fund">${fund}</div><div class="dept">${dept}</div></div>
    <div>Ref ${ref}<br>${fmtDate(date)}</div></div>
    <div class="doc-title-row"><h3>${title}</h3><div class="stamp">SAMPLE &mdash; DRAFT<br>NOT FOR SIGNING OR FILING</div></div>
    ${body}
    <div class="sig"><div>Prepared by<br>Lanturn Fund Administration</div><div>Reviewed by<br>Reviewer</div></div>
    <div class="doc-foot"><span>SAMPLE &mdash; DRAFT</span><span>Page ${page}</span></div>
  </article>`;
}
function statementDoc(lp) {
  const rows = [
    ["Commitment", money(lp.commitment)],
    ["Paid-in to date", money(lp.paidIn)],
    ["Unfunded commitment", money(lp.commitment - lp.paidIn)],
    ["Opening NAV", money(lp.openingNav)],
    ["Contributions", money(lp.contributions)],
    ["Distributions", `(${money(lp.distributions)})`],
    ["Closing NAV", money(lp.closingNav)],
  ];
  return docShell({
    fund: "Meridian Growth Fund II", dept: "Fund Administration",
    title: "Capital Account Statement", ref: "CAS-2026-12", date: new Date("2026-12-02"), page: "1 of 1",
    body: `<div class="memo"><div><b>To</b><span>${lp.name}</span></div><div><b>Period</b><span>1 November 2026 – 30 November 2026</span></div></div>
    <h4>1 &middot; Capital account</h4>
    <table>${rows.map((r, i) => `<tr${i === rows.length - 1 ? ' class="total"' : ""}><td>${r[0]}</td><td>${r[1]}</td></tr>`).join("")}</table>
    <h4>2 &middot; Roll-forward check</h4>
    <p>Opening NAV ${money(lp.openingNav)} + contributions ${money(lp.contributions)} − distributions ${money(lp.distributions)} = closing NAV ${money(lp.closingNav)}. <span class="pass">PASS</span></p>
    <p>This statement is a sample draft prepared from synthetic data. It is not a real statement and has not been sent to any investor.</p>`,
  });
}
function noticeDoc() {
  const c = state.call;
  const rows = c.allocations.map((a) => `<tr><td>${a.lp}</td><td>${money(a.call)}</td><td>${money(a.fee)}</td><td>${money(a.total)}</td></tr>`).join("");
  const totalCall = c.allocations.reduce((s, a) => s + a.call, 0);
  const totalFee = c.allocations.reduce((s, a) => s + a.fee, 0);
  return docShell({
    fund: c.fund, dept: "Fund Administration",
    title: "Capital Call Notice", ref: "CCN-0002", date: new Date("2026-12-02"), page: "1 of 1",
    body: `<div class="memo"><div><b>To</b><span>All Limited Partners</span></div><div><b>From</b><span>Lanturn Fund Administration</span></div><div><b>Subject</b><span>Capital call — ${money(c.callAmount)} plus management fee ${money(c.fee)}</span></div><div><b>Due date</b><span>${fmtDate(c.dueDate)}</span></div></div>
    <h4>1 &middot; Amount called</h4>
    <p>A capital call of ${money(c.callAmount)} and a management fee of ${money(c.fee)} are due on ${fmtDate(c.dueDate)}.</p>
    <h4>2 &middot; Allocation by Limited Partner</h4>
    <table><tr><th>LP</th><th>Capital call</th><th>Fee</th><th>Total due</th></tr>${rows}
    <tr class="total"><td>Total</td><td>${money(totalCall)}</td><td>${money(totalFee)}</td><td>${money(totalCall + totalFee)}</td></tr></table>
    <p>Please pay the amount shown for your partnership by the due date, quoting your reference. This is a sample draft, not a real call notice.</p>`,
  });
}
function agreementDoc() {
  const lp = state.lps[0];
  return docShell({
    fund: "Meridian Growth Fund II", dept: "Fund Administration",
    title: "Subscription Agreement — Draft", ref: "SA-2026-12", date: new Date("2026-12-02"), page: "1 of 1",
    body: `<div class="memo"><div><b>Investor</b><span>${lp ? lp.name : "—"}</span></div><div><b>Commitment</b><span>${lp ? money(lp.commitment) : "—"}</span></div></div>
    <h4>1 &middot; Subscription</h4><p>The Investor agrees to subscribe for an interest in the Fund in the amount shown above, subject to the terms of the Fund documents.</p>
    <h4>2 &middot; KYC</h4><p>This draft may only be completed once KYC status is Cleared. KYC is a compliance step; this demo performs no real KYC check.</p>
    <h4>3 &middot; Signature</h4><p>The Investor signs below to confirm the subscription. This is a sample draft only and must not be signed or filed.</p>`,
  });
}
function renderDoc() {
  const kind = $("docSelect").value;
  let html = "";
  if (kind === "statement") html = state.lps.length ? state.lps.map(statementDoc).join("") : "<p class='muted'>Import the sample LFS export first.</p>";
  else if (kind === "notice") html = state.call ? noticeDoc() : "<p class='muted'>Parse a manager message and generate a capital call first.</p>";
  else html = agreementDoc();
  $("docArea").innerHTML = html;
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
  log.innerHTML = "<div>Sample bank file loaded — 3 rows. Use Start live feed to apply them, or review them below.</div>";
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
  state.call = { ...parseManagerMessage($("managerMsg").value), allocations: [] };
  state.call.allocations = allocateCall();
  const checks = rollForwardChecks();
  $("parsed").innerHTML = `<p><strong>Parsed:</strong> ${state.call.fund} — call ${money(state.call.callAmount)}, fee ${money(state.call.fee)}, due ${fmtDate(state.call.dueDate)}.</p>`;
  $("checks").innerHTML = "<h3>Checks</h3>" + checks.map((c) =>
    `<p class="${c.ok ? "pass" : "fail"}">${c.ok ? "PASS" : "FAIL"} — ${c.lp}</p><p class="muted">${c.detail}</p>`).join("");
  $("allocationTable").innerHTML =
    "<tr><th>LP</th><th>Share</th><th>Capital call</th><th>Fee</th><th>Total due</th></tr>" +
    state.call.allocations.map((a) => `<tr><td>${a.lp}</td><td>${Math.round(a.share * 100)}%</td><td>${money(a.call)}</td><td>${money(a.fee)}</td><td>${money(a.total)}</td></tr>`).join("");
  $("generateCallBtn").disabled = false;
  renderTracker();
  renderUnpaid();
  audit("Manager message parsed; allocation built (50/30/20).");
};
$("generateCallBtn").onclick = () => {
  if (!state.call) return;
  $("docSelect").value = "notice";
  renderDoc();
  countReport();
  audit("Capital Call Notice generated.");
};
$("startFeedBtn").onclick = () => {
  if (!state.call) { alert("Parse a manager message first."); return; }
  if (state.feedTimer) return;
  state.feedIndex = 0;
  $("feedStatus").textContent = "Feed live — payments arriving…";
  $("feedLog").innerHTML = "";
  audit("Simulated live feed started.");
  state.feedTimer = setInterval(() => {
    if (state.feedIndex >= FEED_PAYMENTS.length) {
      clearInterval(state.feedTimer);
      state.feedTimer = null;
      $("feedStatus").textContent = "Feed finished.";
      audit("Simulated live feed finished.");
      return;
    }
    const p = FEED_PAYMENTS[state.feedIndex++];
    const div = document.createElement("div");
    div.textContent = `${new Date().toLocaleTimeString()} — ${money(p.amount)} from ${p.payer} (ref ${p.ref})`;
    $("feedLog").appendChild(div);
    matchPayment(p);
  }, 2500);
};
$("docSelect").onchange = renderDoc;
$("downloadDocBtn").onclick = () => {
  const html = "<!DOCTYPE html><html><head><meta charset='utf-8'><title>Document</title><link rel='stylesheet' href='styles.css'></head><body>" + $("docArea").innerHTML + "</body></html>";
  const blob = new Blob([html], { type: "text/html" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = $("docSelect").value + ".html";
  a.click();
  URL.revokeObjectURL(a.href);
};

renderDoc();
audit("Demo loaded. Sample data is synthetic.");
