// CSV export routes for trades and signals
// Validates: Requirements 10.8, 10.9, 14.1, 14.2, 14.5

import { Router } from 'express';
import * as tradeRepo from '../db/repositories/tradeRepo.js';
import * as signalRepo from '../db/repositories/signalRepo.js';

const router = Router();

/**
 * Escape a CSV field value. Wraps in quotes if it contains commas, quotes, or newlines.
 * @param {*} value
 * @returns {string}
 */
function escapeCsv(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Convert an array of objects to CSV string.
 * @param {string[]} headers - Column headers
 * @param {Array<Object>} rows - Data rows
 * @param {Function} rowMapper - Maps each row object to an array of values matching headers
 * @returns {string}
 */
function toCsv(headers, rows, rowMapper) {
  const headerLine = headers.map(escapeCsv).join(',');
  const dataLines = rows.map((row) => rowMapper(row).map(escapeCsv).join(','));
  return [headerLine, ...dataLines].join('\n');
}

/**
 * Filter items by date range using createdAt field.
 * @param {Array} items
 * @param {string} [startDate] - YYYY-MM-DD
 * @param {string} [endDate] - YYYY-MM-DD
 * @returns {Array}
 */
function filterByDateRange(items, startDate, endDate) {
  return items.filter((item) => {
    const created = item.createdAt ? item.createdAt.split('T')[0] : '';
    if (startDate && created < startDate) return false;
    if (endDate && created > endDate) return false;
    return true;
  });
}

/**
 * GET /api/export/trades
 * Export trades as CSV with optional date range filtering.
 * Query params: startDate (YYYY-MM-DD), endDate (YYYY-MM-DD)
 */
router.get('/trades', (req, res, next) => {
  try {
    const userId = req.user?.id ?? 1;
    const { startDate, endDate } = req.query;

    // Fetch all trades (large pageSize to get everything)
    const { items } = tradeRepo.findByUser(userId, { pageSize: 100000 });

    const filtered = filterByDateRange(items, startDate, endDate);

    const headers = [
      'ID', 'Date', 'Instrument', 'Direction', 'Action', 'Lots', 'Lot Size',
      'Entry', 'Exit Price', 'Target', 'Stop Loss', 'Gross P&L',
      'Brokerage', 'STT', 'Transaction Charges', 'GST', 'SEBI Fee', 'Stamp Duty',
      'Net P&L', 'Status', 'Broker', 'Closed At',
    ];

    const rowMapper = (t) => [
      t.id, t.createdAt, t.instrument, t.direction, t.action, t.lots, t.lotSize,
      t.entry, t.exitPrice, t.target, t.stopLoss, t.grossPnl,
      t.brokerage, t.stt, t.transactionCharges, t.gst, t.sebiFee, t.stampDuty,
      t.netPnl, t.status, t.broker, t.closedAt,
    ];

    const csv = toCsv(headers, filtered, rowMapper);

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="trades.csv"');
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/export/signals
 * Export signals as CSV with optional date range filtering.
 * Query params: startDate (YYYY-MM-DD), endDate (YYYY-MM-DD)
 */
router.get('/signals', (req, res, next) => {
  try {
    const userId = req.user?.id ?? 1;
    const { startDate, endDate } = req.query;

    const { items } = signalRepo.findByUser(userId, { pageSize: 100000 });

    const filtered = filterByDateRange(items, startDate, endDate);

    const headers = [
      'ID', 'Date', 'Instrument', 'Direction', 'Action',
      'Entry', 'Target', 'Stop Loss', 'Confidence', 'Consensus',
      'Total Agents', 'Risk Verdict', 'Risk Reason', 'Status', 'P&L',
      'Reasoning', 'Dissent',
    ];

    const rowMapper = (s) => [
      s.id, s.createdAt, s.instrument, s.direction, s.action,
      s.entry, s.target, s.stopLoss, s.confidence, s.consensus,
      s.totalAgents, s.riskVerdict, s.riskReason, s.status, s.pnl,
      s.reasoning, s.dissent,
    ];

    const csv = toCsv(headers, filtered, rowMapper);

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="signals.csv"');
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

// Export helpers for testing
export { escapeCsv, toCsv, filterByDateRange };
export default router;
