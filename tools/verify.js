/*
 * Runs the reconciler against the generated sample files and asserts that
 * every seeded edge case is caught. Doubles as a smoke test.
 *   node tools/verify.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parseCSV } = require('../js/csv.js');
const { reconcile } = require('../js/reconcile.js');

const dir = path.join(__dirname, '..', 'samples');
const settle = parseCSV(fs.readFileSync(path.join(dir, 'settlement_sample.csv'), 'utf8'));
const orders = parseCSV(fs.readFileSync(path.join(dir, 'orders_sample.csv'), 'utf8'));

const out = reconcile(settle.rows, orders.rows);

let failures = 0;
function check(name, cond, detail) {
  if (cond) {
    console.log('  ok   ' + name);
  } else {
    failures++;
    console.log('  FAIL ' + name + (detail ? '  — ' + detail : ''));
  }
}
function row(n) {
  return out.results.find((r) => r.orderNumber === n);
}
function hasEx(n, type) {
  const r = row(n);
  return r && r.exceptions.some((e) => e.type === type);
}

console.log('Reconciliation verification\n');
console.log('  summary:', JSON.stringify(out.summary));
console.log('');

check('parses 10 orders', out.summary.orderCount === 10, 'got ' + out.summary.orderCount);
check('WC-1004 flags FEE_MISMATCH', hasEx('WC-1004', 'FEE_MISMATCH'));
check('WC-1001 is clean (no exceptions)', row('WC-1001').isException === false);
check('WC-1005 flags ON_HOLD', hasEx('WC-1005', 'ON_HOLD'));
check('WC-1006 flags REFUND_ADJUSTMENT', hasEx('WC-1006', 'REFUND_ADJUSTMENT'));
check('WC-1007 flags REFUND_ADJUSTMENT (partial)', hasEx('WC-1007', 'REFUND_ADJUSTMENT'));
check('WC-1008 flags NOT_IN_SETTLEMENT (paid, later cycle)', hasEx('WC-1008', 'NOT_IN_SETTLEMENT'));
check('WC-1009 is informational only (cancelled)', row('WC-1009').isException === false && hasEx('WC-1009', 'UNPAID_ORDER'));
check('one unmatched settlement line (WC-0999)', out.summary.unmatchedSettlementCount === 1);
check('one adjustment line', out.summary.adjustmentCount === 1);
check('WC-1007 net = gross - fees - partial refund',
  Math.abs(row('WC-1007').netSettled - (5400 - round(5400 * 0.02) - round(round(5400 * 0.02) * 0.18) - 1500)) < 0.01,
  'net=' + row('WC-1007').netSettled);
check('payout total is positive', out.summary.payoutTotal > 0, 'total=' + out.summary.payoutTotal);

function round(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }

console.log('');
if (failures === 0) {
  console.log('All checks passed.');
  process.exit(0);
} else {
  console.log(failures + ' check(s) FAILED.');
  process.exit(1);
}
