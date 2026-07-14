/*
 * Generates realistic synthetic sample files:
 *   samples/settlement_sample.csv  (Razorpay-style settlement report)
 *   samples/orders_sample.csv      (WooCommerce-style orders export)
 *
 * Deliberately seeds edge cases so the reconciler has something to flag:
 *   - clean matches
 *   - a fee mismatch (over-charged fee)
 *   - an on-hold payment
 *   - a paid order missing from the settlement (later cycle)
 *   - a partial refund
 *   - an unmatched settlement line + an adjustment
 *
 * Run:  node tools/generate-samples.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { toCSV } = require('../js/csv.js');

const UTR = 'HDFCN52026071400ABCD';
const SETTLED_AT = '2026-07-14 11:30:00';

// Standard Razorpay pricing: 2% fee + 18% GST on the fee.
function fees(amount, feeRate = 0.02) {
  const fee = round(amount * feeRate);
  const tax = round(fee * 0.18);
  return { fee, tax };
}
function round(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// order number, amount, status, note
const orders = [
  { n: 'WC-1001', amt: 1499.0, status: 'completed' },
  { n: 'WC-1002', amt: 2350.0, status: 'completed' },
  { n: 'WC-1003', amt: 799.0, status: 'processing' },
  { n: 'WC-1004', amt: 4599.0, status: 'completed', feeRate: 0.03 }, // fee mismatch
  { n: 'WC-1005', amt: 1250.0, status: 'completed', onHold: true }, // held
  { n: 'WC-1006', amt: 3200.0, status: 'completed', refund: 3200.0 }, // full refund
  { n: 'WC-1007', amt: 5400.0, status: 'completed', refund: 1500.0 }, // partial refund
  { n: 'WC-1008', amt: 999.0, status: 'completed', missing: true }, // later cycle
  { n: 'WC-1009', amt: 1800.0, status: 'cancelled', missing: true }, // legit unpaid
  { n: 'WC-1010', amt: 2750.0, status: 'completed' },
];

const settleHeaders = [
  'entity', 'payment_id', 'order_receipt', 'amount', 'currency', 'fee', 'tax',
  'debit', 'credit', 'on_hold', 'settlement_utr', 'created_at', 'settled_at',
  'method',
];
const orderHeaders = [
  'Order Number', 'Order Date', 'Order Status', 'Order Total', 'Currency',
  'Payment Method', 'Transaction ID',
];

const settleRows = [];
const orderRows = [];
let pid = 30000;

for (const o of orders) {
  const paymentId = 'pay_S' + pid++;
  orderRows.push({
    'Order Number': o.n,
    'Order Date': '2026-07-13',
    'Order Status': o.status,
    'Order Total': o.amt.toFixed(2),
    Currency: 'INR',
    'Payment Method': 'Razorpay',
    'Transaction ID': paymentId,
  });

  if (o.missing) continue; // paid order not in this settlement cycle

  const { fee, tax } = fees(o.amt, o.feeRate || 0.02);
  settleRows.push({
    entity: 'payment',
    payment_id: paymentId,
    order_receipt: o.n,
    amount: o.amt.toFixed(2),
    currency: 'INR',
    fee: fee.toFixed(2),
    tax: tax.toFixed(2),
    debit: '0.00',
    credit: (o.amt - fee - tax).toFixed(2),
    on_hold: o.onHold ? 'Yes' : 'No',
    settlement_utr: o.onHold ? '' : UTR,
    created_at: '2026-07-13 14:22:00',
    settled_at: o.onHold ? '' : SETTLED_AT,
    method: 'upi',
  });

  if (o.refund) {
    settleRows.push({
      entity: 'refund',
      payment_id: paymentId,
      order_receipt: o.n,
      amount: o.refund.toFixed(2),
      currency: 'INR',
      fee: '0.00',
      tax: '0.00',
      debit: o.refund.toFixed(2),
      credit: '0.00',
      on_hold: 'No',
      settlement_utr: UTR,
      created_at: '2026-07-14 09:10:00',
      settled_at: SETTLED_AT,
      method: 'upi',
    });
  }
}

// An unmatched settlement line (payment with no order in the export).
settleRows.push({
  entity: 'payment',
  payment_id: 'pay_S49999',
  order_receipt: 'WC-0999',
  amount: '650.00',
  currency: 'INR',
  fee: '13.00',
  tax: '2.34',
  debit: '0.00',
  credit: '634.66',
  on_hold: 'No',
  settlement_utr: UTR,
  created_at: '2026-07-13 10:00:00',
  settled_at: SETTLED_AT,
  method: 'card',
});

// A platform adjustment line.
settleRows.push({
  entity: 'adjustment',
  payment_id: '',
  order_receipt: '',
  amount: '50.00',
  currency: 'INR',
  fee: '0.00',
  tax: '0.00',
  debit: '50.00',
  credit: '0.00',
  on_hold: 'No',
  settlement_utr: UTR,
  created_at: '2026-07-14 00:00:00',
  settled_at: SETTLED_AT,
  method: '',
});

const samplesDir = path.join(__dirname, '..', 'samples');
fs.mkdirSync(samplesDir, { recursive: true });
fs.writeFileSync(
  path.join(samplesDir, 'settlement_sample.csv'),
  toCSV(settleHeaders, settleRows)
);
fs.writeFileSync(
  path.join(samplesDir, 'orders_sample.csv'),
  toCSV(orderHeaders, orderRows)
);
console.log(
  'Wrote samples/settlement_sample.csv (' + settleRows.length + ' rows) and ' +
  'samples/orders_sample.csv (' + orderRows.length + ' rows).'
);
