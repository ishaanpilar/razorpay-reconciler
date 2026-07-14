/*
 * Razorpay settlement -> order-level reconciliation engine.
 *
 * Pure functions, no DOM. Runnable in the browser (attaches to window.Reconcile)
 * or under Node (module.exports) so the same logic backs the UI and the tests.
 *
 * Input:
 *   settlementRows : Array<Object>  rows from the Razorpay settlement report
 *   orderRows      : Array<Object>  rows from the store's orders export
 *   options        : { expectedFeeRate, feeTolerance, amountTolerance }
 *
 * Output: see reconcile() return shape.
 */
(function (global) {
  'use strict';

  // ---- Column resolution -------------------------------------------------
  // Razorpay changes column names across report variants, and every store
  // platform names its order columns differently. We resolve by trying a
  // list of aliases against normalized (lowercased, non-alnum-stripped) keys.

  function norm(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  }

  function buildLookup(row) {
    const map = {};
    for (const key of Object.keys(row)) map[norm(key)] = key;
    return map;
  }

  function pick(row, lookup, aliases) {
    for (const a of aliases) {
      const k = lookup[norm(a)];
      if (k !== undefined) {
        const v = row[k];
        if (v !== undefined && v !== null && String(v).trim() !== '') return v;
      }
    }
    return undefined;
  }

  // Parse a currency/number string that may carry ₹, commas, or parentheses.
  function num(v) {
    if (v === undefined || v === null || v === '') return 0;
    let s = String(v).trim();
    let sign = 1;
    if (/^\(.*\)$/.test(s)) {
      sign = -1;
      s = s.slice(1, -1);
    }
    s = s.replace(/[₹$,\s]/g, '');
    if (s === '' || s === '-') return 0;
    const n = parseFloat(s);
    return isNaN(n) ? 0 : sign * n;
  }

  function bool(v) {
    if (v === undefined || v === null) return false;
    const s = String(v).trim().toLowerCase();
    return s === 'true' || s === 'yes' || s === 'y' || s === '1';
  }

  const SETTLE_ALIASES = {
    entity: ['entity', 'transaction_entity', 'entity_type', 'type'],
    credit: ['credit', 'credit_amount'],
    debit: ['debit', 'debit_amount'],
    amount: ['amount', 'gross_amount', 'transaction_amount'],
    fee: ['fee', 'fees'],
    tax: ['tax', 'gst', 'fee_tax'],
    onHold: ['on_hold', 'onhold', 'is_on_hold'],
    utr: ['settlement_utr', 'utr', 'settlement_id', 'settlementid'],
    settledAt: ['settled_at', 'settlement_date', 'settled_on'],
    createdAt: ['created_at', 'transaction_date', 'date'],
    receipt: ['order_receipt', 'receipt', 'order_number', 'merchant_order_id'],
    orderId: ['order_id', 'razorpay_order_id'],
    paymentId: ['payment_id', 'razorpay_payment_id', 'id', 'entity_id'],
    method: ['method', 'payment_method'],
  };

  const ORDER_ALIASES = {
    number: ['order_number', 'order_id', 'order', 'name', 'order_no', 'number'],
    total: ['order_total', 'total', 'amount', 'order_amount', 'total_amount', 'grand_total'],
    status: ['status', 'order_status', 'financial_status'],
    date: ['order_date', 'date', 'created_at', 'paid_at', 'date_created'],
    paymentId: ['transaction_id', 'payment_id', 'razorpay_payment_id', 'txn_id'],
    receipt: ['receipt', 'order_receipt', 'order_number'],
  };

  // Order statuses that we expect to have been paid and therefore settled.
  const PAID_STATUSES = new Set([
    'completed', 'processing', 'paid', 'delivered', 'shipped', 'fulfilled',
  ]);
  // Statuses that legitimately explain a missing settlement line.
  const UNPAID_STATUSES = new Set([
    'pending', 'on-hold', 'onhold', 'failed', 'cancelled', 'canceled',
    'refunded', 'draft', 'unpaid', 'trash',
  ]);

  // ---- Row normalization -------------------------------------------------

  function normalizeSettlement(rows) {
    return rows.map((row, idx) => {
      const L = buildLookup(row);
      const entityRaw = pick(row, L, SETTLE_ALIASES.entity) || '';
      const entity = String(entityRaw).toLowerCase();
      const credit = num(pick(row, L, SETTLE_ALIASES.credit));
      const debit = num(pick(row, L, SETTLE_ALIASES.debit));
      let amount = num(pick(row, L, SETTLE_ALIASES.amount));
      if (amount === 0) amount = credit > 0 ? credit : debit;
      return {
        _idx: idx,
        entity: entity || 'payment',
        credit,
        debit,
        amount,
        fee: num(pick(row, L, SETTLE_ALIASES.fee)),
        tax: num(pick(row, L, SETTLE_ALIASES.tax)),
        onHold: bool(pick(row, L, SETTLE_ALIASES.onHold)),
        utr: (pick(row, L, SETTLE_ALIASES.utr) || '').toString().trim(),
        settledAt: (pick(row, L, SETTLE_ALIASES.settledAt) || '').toString().trim(),
        createdAt: (pick(row, L, SETTLE_ALIASES.createdAt) || '').toString().trim(),
        receipt: (pick(row, L, SETTLE_ALIASES.receipt) || '').toString().trim(),
        orderId: (pick(row, L, SETTLE_ALIASES.orderId) || '').toString().trim(),
        paymentId: (pick(row, L, SETTLE_ALIASES.paymentId) || '').toString().trim(),
        method: (pick(row, L, SETTLE_ALIASES.method) || '').toString().trim(),
        raw: row,
      };
    });
  }

  function normalizeOrders(rows) {
    return rows.map((row, idx) => {
      const L = buildLookup(row);
      return {
        _idx: idx,
        number: (pick(row, L, ORDER_ALIASES.number) || '').toString().trim(),
        total: num(pick(row, L, ORDER_ALIASES.total)),
        status: (pick(row, L, ORDER_ALIASES.status) || '').toString().trim(),
        date: (pick(row, L, ORDER_ALIASES.date) || '').toString().trim(),
        paymentId: (pick(row, L, ORDER_ALIASES.paymentId) || '').toString().trim(),
        receipt: (pick(row, L, ORDER_ALIASES.receipt) || '').toString().trim(),
        raw: row,
      };
    });
  }

  function statusIsPaid(status) {
    const s = norm(status);
    if (PAID_STATUSES.has(s)) return true;
    if (UNPAID_STATUSES.has(s)) return false;
    // Unknown status: assume it should have settled so we surface it rather
    // than silently hiding a potential gap.
    return true;
  }

  // ---- Core reconciliation ----------------------------------------------

  function reconcile(settlementRows, orderRows, options) {
    const opts = Object.assign(
      {
        expectedFeeRate: 0.0236, // 2% + 18% GST on the fee ≈ 2.36%
        feeTolerance: 0.005, // ±0.5 percentage points on effective fee rate
        amountTolerance: 1.0, // ₹1 rounding slack on gross amount
      },
      options || {}
    );

    const settlements = normalizeSettlement(settlementRows || []);
    const orders = normalizeOrders(orderRows || []);

    // Index settlement PAYMENT lines by receipt and by paymentId.
    const paymentByReceipt = new Map();
    const paymentByPaymentId = new Map();
    const refundsByKey = new Map(); // key -> [refund lines]
    const adjustments = [];
    const usedPayments = new Set();

    for (const s of settlements) {
      if (s.entity === 'refund') {
        const key = (s.receipt || s.paymentId || s.orderId).toLowerCase();
        if (!refundsByKey.has(key)) refundsByKey.set(key, []);
        refundsByKey.get(key).push(s);
      } else if (s.entity === 'adjustment' || s.entity === 'settlement') {
        adjustments.push(s);
      } else {
        // payment (default)
        if (s.receipt) paymentByReceipt.set(s.receipt.toLowerCase(), s);
        if (s.paymentId) paymentByPaymentId.set(s.paymentId.toLowerCase(), s);
      }
    }

    const results = [];

    for (const o of orders) {
      let match = null;
      if (o.number && paymentByReceipt.has(o.number.toLowerCase())) {
        match = paymentByReceipt.get(o.number.toLowerCase());
      } else if (o.receipt && paymentByReceipt.has(o.receipt.toLowerCase())) {
        match = paymentByReceipt.get(o.receipt.toLowerCase());
      } else if (o.paymentId && paymentByPaymentId.has(o.paymentId.toLowerCase())) {
        match = paymentByPaymentId.get(o.paymentId.toLowerCase());
      }

      const exceptions = [];
      let settlement = null;
      let refunds = [];
      let totalRefund = 0;
      let effectiveFeeRate = null;
      let netSettled = null;

      if (match) {
        usedPayments.add(match._idx);
        settlement = match;
        const refKeyCandidates = [
          match.receipt, match.paymentId, o.number, o.receipt, o.paymentId,
        ].filter(Boolean).map((k) => k.toLowerCase());
        const seen = new Set();
        for (const k of refKeyCandidates) {
          if (refundsByKey.has(k)) {
            for (const r of refundsByKey.get(k)) {
              if (!seen.has(r._idx)) {
                seen.add(r._idx);
                refunds.push(r);
              }
            }
          }
        }
        totalRefund = refunds.reduce((a, r) => a + (r.amount || r.debit), 0);

        const feePlusTax = match.fee + match.tax;
        effectiveFeeRate = match.amount > 0 ? feePlusTax / match.amount : 0;
        netSettled = match.amount - feePlusTax - totalRefund;

        // Exceptions -----------------------------------------------------
        if (match.onHold) {
          exceptions.push({
            type: 'ON_HOLD',
            message: 'Payment is on hold — not yet settled.',
          });
        }
        if (Math.abs(o.total - match.amount) > opts.amountTolerance) {
          exceptions.push({
            type: 'AMOUNT_MISMATCH',
            message:
              'Order total (₹' + fmt(o.total) + ') ≠ settled gross (₹' +
              fmt(match.amount) + ').',
          });
        }
        if (
          match.amount > 0 &&
          Math.abs(effectiveFeeRate - opts.expectedFeeRate) > opts.feeTolerance
        ) {
          exceptions.push({
            type: 'FEE_MISMATCH',
            message:
              'Effective fee ' + (effectiveFeeRate * 100).toFixed(2) +
              '% (₹' + fmt(feePlusTax) + ') vs expected ' +
              (opts.expectedFeeRate * 100).toFixed(2) + '%.',
          });
        }
        if (totalRefund > 0) {
          exceptions.push({
            type: 'REFUND_ADJUSTMENT',
            message: 'Refund of ₹' + fmt(totalRefund) + ' reduced this payout.',
          });
        }
      } else {
        // No settlement line for this order.
        if (statusIsPaid(o.status)) {
          exceptions.push({
            type: 'NOT_IN_SETTLEMENT',
            message:
              'Order looks paid (status "' + (o.status || 'unknown') +
              '") but has no settlement line — held, unsettled, or in a later cycle.',
          });
        } else {
          exceptions.push({
            type: 'UNPAID_ORDER',
            message:
              'Order status "' + (o.status || 'unknown') +
              '" — not expected to settle.',
            info: true,
          });
        }
      }

      results.push({
        orderNumber: o.number,
        orderDate: o.date,
        orderStatus: o.status,
        orderTotal: o.total,
        matched: !!match,
        utr: settlement ? settlement.utr : '',
        settledAt: settlement ? settlement.settledAt : '',
        paymentId: settlement ? settlement.paymentId : o.paymentId,
        grossSettled: settlement ? settlement.amount : null,
        fee: settlement ? settlement.fee : null,
        tax: settlement ? settlement.tax : null,
        effectiveFeeRate,
        totalRefund,
        netSettled,
        onHold: settlement ? settlement.onHold : false,
        exceptions,
        // A row is a real exception unless its only flags are informational.
        isException: exceptions.some((e) => !e.info),
        _order: o,
        _settlement: settlement,
        _refunds: refunds,
      });
    }

    // Settlement payment lines that never matched an order.
    const unmatchedSettlements = settlements.filter(
      (s) =>
        (s.entity !== 'refund' &&
          s.entity !== 'adjustment' &&
          s.entity !== 'settlement') &&
        !usedPayments.has(s._idx)
    );

    // ---- Payout (UTR) level summary --------------------------------------
    const payoutMap = new Map();
    function payoutFor(utr) {
      const key = utr || '(unsettled / on-hold)';
      if (!payoutMap.has(key)) {
        payoutMap.set(key, {
          utr: key,
          gross: 0, fee: 0, tax: 0, refunds: 0, adjustments: 0,
          net: 0, orderCount: 0,
        });
      }
      return payoutMap.get(key);
    }
    for (const s of settlements) {
      if (s.entity === 'refund') {
        payoutFor(s.utr).refunds += s.amount || s.debit;
      } else if (s.entity === 'adjustment' || s.entity === 'settlement') {
        payoutFor(s.utr).adjustments += s.credit - s.debit;
      } else {
        const p = payoutFor(s.utr);
        p.gross += s.amount;
        p.fee += s.fee;
        p.tax += s.tax;
        p.orderCount += 1;
      }
    }
    for (const p of payoutMap.values()) {
      p.net = p.gross - p.fee - p.tax - p.refunds + p.adjustments;
    }
    const payouts = Array.from(payoutMap.values());

    // ---- Totals ----------------------------------------------------------
    const summary = {
      orderCount: orders.length,
      matchedCount: results.filter((r) => r.matched).length,
      exceptionCount: results.filter((r) => r.isException).length,
      unmatchedSettlementCount: unmatchedSettlements.length,
      adjustmentCount: adjustments.length,
      totalOrderValue: orders.reduce((a, o) => a + o.total, 0),
      totalGrossSettled: results.reduce(
        (a, r) => a + (r.grossSettled || 0), 0
      ),
      totalFees: results.reduce((a, r) => a + (r.fee || 0) + (r.tax || 0), 0),
      totalRefunds: results.reduce((a, r) => a + (r.totalRefund || 0), 0),
      totalNetSettled: results.reduce((a, r) => a + (r.netSettled || 0), 0),
      payoutTotal: payouts.reduce((a, p) => a + p.net, 0),
    };
    summary.matchRate =
      orders.length > 0
        ? Math.round((summary.matchedCount / orders.length) * 100)
        : 0;

    return {
      results,
      unmatchedSettlements,
      adjustments,
      payouts,
      summary,
      options: opts,
    };
  }

  function fmt(n) {
    return (Math.round((n + Number.EPSILON) * 100) / 100).toLocaleString(
      'en-IN',
      { minimumFractionDigits: 2, maximumFractionDigits: 2 }
    );
  }

  const api = { reconcile, fmt, num, norm };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.Reconcile = api;
  }
})(typeof self !== 'undefined' ? self : this);
