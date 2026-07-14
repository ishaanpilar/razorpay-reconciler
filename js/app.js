/* UI wiring for the reconciler. Depends on window.CSV and window.Reconcile. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const fmt = Reconcile.fmt;

  const state = {
    settle: null, // { name, parsed }
    orders: null,
    result: null,
    view: 'all',
  };

  // ---- File input + drag/drop -------------------------------------------
  function wireDrop(dropId, inputId, nameId, slot) {
    const drop = $(dropId);
    const input = $(inputId);
    const nameEl = $(nameId);

    input.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) loadFile(e.target.files[0], slot, drop, nameEl);
    });
    ['dragenter', 'dragover'].forEach((ev) =>
      drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('hover'); })
    );
    ['dragleave', 'drop'].forEach((ev) =>
      drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('hover'); })
    );
    drop.addEventListener('drop', (e) => {
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) loadFile(f, slot, drop, nameEl);
    });
  }

  function loadFile(file, slot, drop, nameEl) {
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = CSV.parseCSV(reader.result);
      state[slot] = { name: file.name, parsed };
      drop.classList.add('loaded');
      nameEl.textContent = '✓ ' + file.name + ' — ' + parsed.rows.length + ' rows';
      nameEl.classList.remove('hidden');
      refreshRunButton();
    };
    reader.readAsText(file);
  }

  function refreshRunButton() {
    $('btn-run').disabled = !(state.settle && state.orders);
  }

  // ---- Run --------------------------------------------------------------
  function run() {
    const feePct = parseFloat($('fee-rate').value);
    const opts = {};
    if (!isNaN(feePct)) opts.expectedFeeRate = feePct / 100;
    state.result = Reconcile.reconcile(
      state.settle.parsed.rows,
      state.orders.parsed.rows,
      opts
    );
    render();
    $('results').classList.remove('hidden');
    $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---- Rendering --------------------------------------------------------
  function render() {
    const r = state.result;
    const s = r.summary;
    $('s-orders').textContent = s.orderCount;
    $('s-matched').innerHTML = s.matchedCount + ' <small>/ ' + s.orderCount + ' · ' + s.matchRate + '%</small>';
    $('s-exc').textContent = s.exceptionCount;
    $('s-fees').innerHTML = '₹' + fmt(s.totalFees);
    $('s-net').innerHTML = '₹' + fmt(s.totalNetSettled);

    // Payout summary
    const pb = $('payout-body');
    pb.innerHTML = '';
    for (const p of r.payouts) {
      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td>' + esc(p.utr) + '</td>' +
        '<td class="num">' + p.orderCount + '</td>' +
        '<td class="num">₹' + fmt(p.gross) + '</td>' +
        '<td class="num">₹' + fmt(p.fee) + '</td>' +
        '<td class="num">₹' + fmt(p.tax) + '</td>' +
        '<td class="num">' + (p.refunds ? '−₹' + fmt(p.refunds) : '–') + '</td>' +
        '<td class="num">' + (p.adjustments ? '₹' + fmt(p.adjustments) : '–') + '</td>' +
        '<td class="num payout-net">₹' + fmt(p.net) + '</td>';
      pb.appendChild(tr);
    }

    $('b-all').textContent = r.results.length;
    $('b-exc').textContent = s.exceptionCount;
    $('b-un').textContent = s.unmatchedSettlementCount;

    renderDetail();
  }

  const FLAG_CLASS = {
    ON_HOLD: 'warn', AMOUNT_MISMATCH: 'err', FEE_MISMATCH: 'err',
    REFUND_ADJUSTMENT: 'info', NOT_IN_SETTLEMENT: 'err',
    UNPAID_ORDER: 'info',
  };
  const FLAG_LABEL = {
    ON_HOLD: 'On hold', AMOUNT_MISMATCH: 'Amount mismatch', FEE_MISMATCH: 'Fee mismatch',
    REFUND_ADJUSTMENT: 'Refund', NOT_IN_SETTLEMENT: 'Not settled', UNPAID_ORDER: 'Unpaid',
  };

  function renderDetail() {
    const r = state.result;
    const head = $('detail-head');
    const body = $('detail-body');
    body.innerHTML = '';

    if (state.view === 'unmatched') {
      head.innerHTML =
        '<tr><th>Payment ID</th><th>Receipt</th><th class="num">Amount</th>' +
        '<th class="num">Fee</th><th class="num">Tax</th><th>UTR</th><th>Method</th></tr>';
      if (r.unmatchedSettlements.length === 0) {
        emptyRow(body, 7, 'No unmatched settlement lines — every payout tied to an order.');
      } else {
        for (const u of r.unmatchedSettlements) {
          const tr = document.createElement('tr');
          tr.className = 'exc';
          tr.innerHTML =
            '<td>' + esc(u.paymentId) + '</td>' +
            '<td>' + esc(u.receipt) + '</td>' +
            '<td class="num">₹' + fmt(u.amount) + '</td>' +
            '<td class="num">₹' + fmt(u.fee) + '</td>' +
            '<td class="num">₹' + fmt(u.tax) + '</td>' +
            '<td>' + esc(u.utr) + '</td>' +
            '<td>' + esc(u.method) + '</td>';
          body.appendChild(tr);
        }
      }
      return;
    }

    head.innerHTML =
      '<tr><th>Order</th><th>Status</th><th class="num">Order total</th>' +
      '<th class="num">Gross settled</th><th class="num">Fees</th>' +
      '<th class="num">Refund</th><th class="num">Net</th><th>UTR</th>' +
      '<th>Flags</th><th>Detail</th></tr>';

    let rows = r.results;
    if (state.view === 'exc') rows = rows.filter((x) => x.isException);

    if (rows.length === 0) {
      emptyRow(body, 10, state.view === 'exc'
        ? '🎉 No exceptions — every order reconciled cleanly.'
        : 'No orders.');
      return;
    }

    for (const x of rows) {
      const tr = document.createElement('tr');
      if (x.isException) tr.className = 'exc';
      const feeCell = x.matched ? '₹' + fmt((x.fee || 0) + (x.tax || 0)) : '–';
      const flags = x.exceptions.length
        ? '<div class="flags">' + x.exceptions.map((e) =>
            '<span class="pill ' + (FLAG_CLASS[e.type] || 'warn') + '">' +
            (FLAG_LABEL[e.type] || e.type) + '</span>').join('') + '</div>'
        : '<span class="pill ok">Matched</span>';
      const detail = x.exceptions.map((e) => esc(e.message)).join(' ');
      tr.innerHTML =
        '<td><b>' + esc(x.orderNumber) + '</b></td>' +
        '<td>' + esc(x.orderStatus) + '</td>' +
        '<td class="num">₹' + fmt(x.orderTotal) + '</td>' +
        '<td class="num">' + (x.matched ? '₹' + fmt(x.grossSettled) : '–') + '</td>' +
        '<td class="num">' + feeCell + '</td>' +
        '<td class="num">' + (x.totalRefund ? '−₹' + fmt(x.totalRefund) : '–') + '</td>' +
        '<td class="num">' + (x.netSettled != null ? '₹' + fmt(x.netSettled) : '–') + '</td>' +
        '<td>' + esc(x.utr) + '</td>' +
        '<td>' + flags + '</td>' +
        '<td class="reason">' + detail + '</td>';
      body.appendChild(tr);
    }
  }

  function emptyRow(body, span, msg) {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td colspan="' + span + '" class="empty">' + esc(msg) + '</td>';
    body.appendChild(tr);
  }

  // ---- Downloads --------------------------------------------------------
  function downloadReconciled() {
    const headers = [
      'Order', 'Order Date', 'Status', 'Order Total', 'Matched', 'Payment ID',
      'Settlement UTR', 'Settled At', 'Gross Settled', 'Fee', 'Tax',
      'Effective Fee %', 'Refund', 'Net Settled', 'Exceptions', 'Detail',
    ];
    const rows = state.result.results.map((x) => ({
      'Order': x.orderNumber,
      'Order Date': x.orderDate,
      'Status': x.orderStatus,
      'Order Total': x.orderTotal.toFixed(2),
      'Matched': x.matched ? 'Yes' : 'No',
      'Payment ID': x.paymentId,
      'Settlement UTR': x.utr,
      'Settled At': x.settledAt,
      'Gross Settled': x.grossSettled != null ? x.grossSettled.toFixed(2) : '',
      'Fee': x.fee != null ? x.fee.toFixed(2) : '',
      'Tax': x.tax != null ? x.tax.toFixed(2) : '',
      'Effective Fee %': x.effectiveFeeRate != null ? (x.effectiveFeeRate * 100).toFixed(2) : '',
      'Refund': x.totalRefund ? x.totalRefund.toFixed(2) : '',
      'Net Settled': x.netSettled != null ? x.netSettled.toFixed(2) : '',
      'Exceptions': x.exceptions.map((e) => e.type).join('; '),
      'Detail': x.exceptions.map((e) => e.message).join(' '),
    }));
    saveCSV('reconciled.csv', CSV.toCSV(headers, rows));
  }

  function downloadExceptions() {
    const headers = ['Order', 'Order Total', 'Gross Settled', 'Net Settled', 'Exception', 'Detail'];
    const rows = [];
    for (const x of state.result.results) {
      if (!x.isException) continue;
      for (const e of x.exceptions) {
        if (e.info) continue;
        rows.push({
          'Order': x.orderNumber,
          'Order Total': x.orderTotal.toFixed(2),
          'Gross Settled': x.grossSettled != null ? x.grossSettled.toFixed(2) : '',
          'Net Settled': x.netSettled != null ? x.netSettled.toFixed(2) : '',
          'Exception': e.type,
          'Detail': e.message,
        });
      }
    }
    for (const u of state.result.unmatchedSettlements) {
      rows.push({
        'Order': '(unmatched) ' + u.receipt,
        'Order Total': '',
        'Gross Settled': u.amount.toFixed(2),
        'Net Settled': (u.amount - u.fee - u.tax).toFixed(2),
        'Exception': 'UNMATCHED_SETTLEMENT',
        'Detail': 'Settlement line ' + u.paymentId + ' has no matching order in the export.',
      });
    }
    saveCSV('exceptions.csv', CSV.toCSV(headers, rows));
  }

  function saveCSV(name, text) {
    const blob = new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  // ---- Sample data ------------------------------------------------------
  async function loadSample() {
    try {
      const [se, or] = await Promise.all([
        fetch('samples/settlement_sample.csv').then((r) => r.text()),
        fetch('samples/orders_sample.csv').then((r) => r.text()),
      ]);
      state.settle = { name: 'settlement_sample.csv', parsed: CSV.parseCSV(se) };
      state.orders = { name: 'orders_sample.csv', parsed: CSV.parseCSV(or) };
      markLoaded('drop-settle', 'name-settle', state.settle);
      markLoaded('drop-orders', 'name-orders', state.orders);
      refreshRunButton();
      run();
    } catch (err) {
      alert('Could not load sample files (are you opening index.html directly? Serve the folder over http). ' + err);
    }
  }
  function markLoaded(dropId, nameId, slot) {
    $(dropId).classList.add('loaded');
    const el = $(nameId);
    el.textContent = '✓ ' + slot.name + ' — ' + slot.parsed.rows.length + ' rows';
    el.classList.remove('hidden');
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // ---- Init -------------------------------------------------------------
  wireDrop('drop-settle', 'file-settle', 'name-settle', 'settle');
  wireDrop('drop-orders', 'file-orders', 'name-orders', 'orders');
  $('btn-run').addEventListener('click', run);
  $('btn-sample').addEventListener('click', loadSample);
  $('btn-dl-recon').addEventListener('click', downloadReconciled);
  $('btn-dl-exc').addEventListener('click', downloadExceptions);
  $('fee-rate').addEventListener('change', () => { if (state.result) run(); });
  document.querySelectorAll('.tab').forEach((t) =>
    t.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
      t.classList.add('active');
      state.view = t.dataset.view;
      renderDetail();
    })
  );
})();
