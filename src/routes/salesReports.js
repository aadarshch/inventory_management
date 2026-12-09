import { Router } from 'express';
import { db } from '../db.js';
import { round2 } from '../services/stock.js';
import { monthlyQuery, parse, salesRange, topProductsQuery } from '../validation.js';

const router = Router();

const daysAgo = (days) =>
  db.prepare("SELECT date('now', 'localtime', ?) AS d").get(`-${days} days`).d;
const today = () => db.prepare("SELECT date('now', 'localtime') AS d").get().d;

function resolveRange(query, defaultDays) {
  return {
    from: query.from ?? daysAgo(defaultDays - 1),
    to: query.to ?? today(),
  };
}

/**
 * GET /api/reports/sales/daily?from=YYYY-MM-DD&to=YYYY-MM-DD
 * One row per issue date: invoices, gross, discounts, tax, total, collected, outstanding.
 */
router.get('/daily', (req, res) => {
  const query = parse(salesRange, req.query);
  const { from, to } = resolveRange(query, 30);

  const rows = db
    .prepare(
      `SELECT i.issue_date AS date,
              COUNT(*) AS invoices,
              ROUND(SUM(i.subtotal), 2) AS gross_sales,
              ROUND(SUM(i.discount_total), 2) AS discounts,
              ROUND(SUM(i.tax_total), 2) AS tax,
              ROUND(SUM(i.total), 2) AS total_sales,
              ROUND(SUM(i.amount_paid), 2) AS collected,
              ROUND(SUM(i.balance), 2) AS outstanding
         FROM invoices i
        WHERE i.status <> 'CANCELLED' AND i.issue_date BETWEEN ? AND ?
        GROUP BY i.issue_date
        ORDER BY i.issue_date ASC`,
    )
    .all(from, to);

  res.json({
    data: rows,
    range: { from, to },
    totals: {
      invoices: rows.reduce((sum, row) => sum + row.invoices, 0),
      gross_sales: round2(rows.reduce((sum, row) => sum + row.gross_sales, 0)),
      discounts: round2(rows.reduce((sum, row) => sum + row.discounts, 0)),
      tax: round2(rows.reduce((sum, row) => sum + row.tax, 0)),
      total_sales: round2(rows.reduce((sum, row) => sum + row.total_sales, 0)),
      collected: round2(rows.reduce((sum, row) => sum + row.collected, 0)),
      outstanding: round2(rows.reduce((sum, row) => sum + row.outstanding, 0)),
    },
  });
});

/**
 * GET /api/reports/sales/monthly?year=2026
 * Without `year`, returns the last 6 months.
 */
router.get('/monthly', (req, res) => {
  const query = parse(monthlyQuery, req.query);

  const sql = `SELECT strftime('%Y-%m', i.issue_date) AS month,
                      COUNT(*) AS invoices,
                      ROUND(SUM(i.subtotal), 2) AS gross_sales,
                      ROUND(SUM(i.discount_total), 2) AS discounts,
                      ROUND(SUM(i.tax_total), 2) AS tax,
                      ROUND(SUM(i.total), 2) AS total_sales,
                      ROUND(SUM(i.amount_paid), 2) AS collected,
                      ROUND(SUM(i.balance), 2) AS outstanding
                 FROM invoices i
                WHERE i.status <> 'CANCELLED'
                  AND (${
                    query.year
                      ? "strftime('%Y', i.issue_date) = ?"
                      : "i.issue_date >= date('now', 'localtime', 'start of month', '-5 months')"
                  })
                GROUP BY month
                ORDER BY month ASC`;

  const rows = db.prepare(sql).all(...(query.year ? [String(query.year)] : []));

  res.json({
    data: rows,
    year: query.year ?? null,
    totals: {
      invoices: rows.reduce((sum, row) => sum + row.invoices, 0),
      total_sales: round2(rows.reduce((sum, row) => sum + row.total_sales, 0)),
      collected: round2(rows.reduce((sum, row) => sum + row.collected, 0)),
      outstanding: round2(rows.reduce((sum, row) => sum + row.outstanding, 0)),
    },
  });
});

/**
 * GET /api/reports/sales/top-products?from=&to=&limit=&sort=quantity|revenue|profit
 * Revenue excludes tax (gross - discount); profit subtracts weighted-average COGS.
 */
router.get('/top-products', (req, res) => {
  const query = parse(topProductsQuery, req.query);
  const { from, to } = resolveRange(query, 30);

  const order = {
    quantity: 'quantity_sold',
    revenue: 'revenue',
    profit: 'gross_profit',
  }[query.sort];

  const rows = db
    .prepare(
      `SELECT p.id, p.sku, p.name, p.unit,
              ROUND(SUM(ii.quantity), 3) AS quantity_sold,
              ROUND(SUM(ii.gross_amount - ii.discount_amount), 2) AS revenue,
              ROUND(SUM(ii.cost_total), 2) AS cost,
              ROUND(SUM(ii.gross_amount - ii.discount_amount - ii.cost_total), 2) AS gross_profit,
              COUNT(DISTINCT ii.invoice_id) AS invoices
         FROM invoice_items ii
         JOIN invoices i ON i.id = ii.invoice_id
         JOIN products p ON p.id = ii.product_id
        WHERE i.status <> 'CANCELLED' AND i.issue_date BETWEEN ? AND ?
        GROUP BY p.id
        ORDER BY ${order} DESC, revenue DESC
        LIMIT ?`,
    )
    .all(from, to, query.limit);

  res.json({ data: rows, range: { from, to }, sort: query.sort });
});

/**
 * GET /api/reports/sales/outstanding
 * Unpaid invoices with aging buckets and a per-customer breakdown.
 */
router.get('/outstanding', (req, res) => {
  const invoices = db
    .prepare(
      `SELECT i.id, i.invoice_number, i.issue_date, i.due_date,
              i.total, i.amount_paid, i.balance,
              c.id AS customer_id, c.name AS customer_name,
              CAST(
                julianday(date('now', 'localtime')) -
                julianday(COALESCE(i.due_date, i.issue_date)) AS INTEGER
              ) AS days_outstanding
         FROM invoices i
         JOIN customers c ON c.id = i.customer_id
        WHERE i.status <> 'CANCELLED' AND i.balance > 0.005
        ORDER BY i.due_date IS NULL, i.due_date ASC, i.id ASC`,
    )
    .all();

  const buckets = { current: 0, days_1_30: 0, days_31_60: 0, days_61_plus: 0 };
  for (const invoice of invoices) {
    const days = invoice.days_outstanding ?? 0;
    if (days <= 0) buckets.current = round2(buckets.current + invoice.balance);
    else if (days <= 30) buckets.days_1_30 = round2(buckets.days_1_30 + invoice.balance);
    else if (days <= 60) buckets.days_31_60 = round2(buckets.days_31_60 + invoice.balance);
    else buckets.days_61_plus = round2(buckets.days_61_plus + invoice.balance);
  }

  const byCustomer = db
    .prepare(
      `SELECT c.id, c.name,
              COUNT(i.id) AS invoices,
              ROUND(SUM(i.balance), 2) AS outstanding
         FROM invoices i
         JOIN customers c ON c.id = i.customer_id
        WHERE i.status <> 'CANCELLED' AND i.balance > 0.005
        GROUP BY c.id
        ORDER BY outstanding DESC`,
    )
    .all();

  res.json({
    data: invoices,
    totals: {
      invoices: invoices.length,
      outstanding: round2(invoices.reduce((sum, invoice) => sum + invoice.balance, 0)),
    },
    aging: buckets,
    by_customer: byCustomer,
  });
});

/**
 * GET /api/reports/sales/summary
 * Numbers for the sales dashboard header.
 */
router.get('/summary', (req, res) => {
  const day = today();

  const todayAgg = db
    .prepare(
      `SELECT COUNT(*) AS invoices,
              COALESCE(SUM(total), 0) AS revenue,
              COALESCE(SUM(amount_paid), 0) AS collected
         FROM invoices
        WHERE status <> 'CANCELLED' AND issue_date = ?`,
    )
    .get(day);

  const monthAgg = db
    .prepare(
      `SELECT COUNT(*) AS invoices,
              COALESCE(SUM(total), 0) AS revenue,
              COALESCE(SUM(amount_paid), 0) AS collected
         FROM invoices
        WHERE status <> 'CANCELLED' AND strftime('%Y-%m', issue_date) = strftime('%Y-%m', ?)`,
    )
    .get(day);

  const outstanding = db
    .prepare(
      `SELECT COALESCE(SUM(balance), 0) AS total,
              COUNT(*) AS invoices
         FROM invoices
        WHERE status <> 'CANCELLED' AND balance > 0.005`,
    )
    .get();

  const topProduct = db
    .prepare(
      `SELECT p.sku, p.name,
              ROUND(SUM(ii.quantity), 3) AS quantity_sold,
              ROUND(SUM(ii.gross_amount - ii.discount_amount), 2) AS revenue
         FROM invoice_items ii
         JOIN invoices i ON i.id = ii.invoice_id
         JOIN products p ON p.id = ii.product_id
        WHERE i.status <> 'CANCELLED'
          AND strftime('%Y-%m', i.issue_date) = strftime('%Y-%m', ?)
        GROUP BY p.id
        ORDER BY quantity_sold DESC
        LIMIT 1`,
    )
    .get(day);

  res.json({
    data: {
      today: {
        invoices: todayAgg.invoices,
        revenue: round2(todayAgg.revenue),
        collected: round2(todayAgg.collected),
      },
      month: {
        invoices: monthAgg.invoices,
        revenue: round2(monthAgg.revenue),
        collected: round2(monthAgg.collected),
        average_invoice: monthAgg.invoices
          ? round2(monthAgg.revenue / monthAgg.invoices)
          : 0,
      },
      outstanding: {
        total: round2(outstanding.total),
        invoices: outstanding.invoices,
      },
      top_product: topProduct ?? null,
      currency_hint: 'All amounts are in the currency configured on the frontend.',
    },
  });
});

export default router;
