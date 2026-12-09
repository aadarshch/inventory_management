import { Router } from 'express';
import { db } from '../db.js';
import { decorateProduct, round4, serializeTransaction } from '../services/inventory.js';
import { round2 } from '../services/stock.js';

const router = Router();

/**
 * GET /api/reports/low-stock
 * Products at or below their reorder level, most urgent first.
 */
router.get('/low-stock', (req, res) => {
  const rows = db
    .prepare(
      `SELECT p.*, c.name AS category_name, s.name AS supplier_name,
              (p.reorder_level - p.quantity_on_hand) AS shortage
         FROM products p
         JOIN categories c ON c.id = p.category_id
         LEFT JOIN suppliers s ON s.id = p.supplier_id
        WHERE p.quantity_on_hand <= p.reorder_level
        ORDER BY (p.quantity_on_hand - p.reorder_level) ASC, p.name COLLATE NOCASE`,
    )
    .all()
    .map(decorateProduct);

  res.json({
    data: rows,
    meta: {
      count: rows.length,
      out_of_stock: rows.filter((r) => r.stock_status === 'OUT_OF_STOCK').length,
      low: rows.filter((r) => r.stock_status === 'LOW').length,
    },
  });
});

/**
 * GET /api/reports/valuation
 * Weighted-average valuation per product, plus totals and a category breakdown.
 */
router.get('/valuation', (req, res) => {
  const rows = db
    .prepare(
      `SELECT p.id, p.sku, p.name, c.name AS category_name,
              p.unit, p.quantity_on_hand, p.avg_unit_cost,
              p.quantity_on_hand * p.avg_unit_cost AS value
         FROM products p
         JOIN categories c ON c.id = p.category_id
        ORDER BY value DESC, p.name COLLATE NOCASE`,
    )
    .all()
    .map((row) => ({
      ...row,
      avg_unit_cost: round4(row.avg_unit_cost),
      value: round2(row.value),
    }));

  const byCategory = db
    .prepare(
      `SELECT c.id, c.name,
              COUNT(p.id) AS products,
              COALESCE(SUM(p.quantity_on_hand), 0) AS units,
              COALESCE(SUM(p.quantity_on_hand * p.avg_unit_cost), 0) AS value
         FROM categories c
         LEFT JOIN products p ON p.category_id = c.id
        GROUP BY c.id
        ORDER BY value DESC, c.name COLLATE NOCASE`,
    )
    .all()
    .map((row) => ({ ...row, value: round2(row.value) }));

  res.json({
    data: rows,
    totals: {
      products: rows.length,
      units: rows.reduce((sum, row) => sum + row.quantity_on_hand, 0),
      inventory_value: round2(rows.reduce((sum, row) => sum + row.value, 0)),
    },
    by_category: byCategory,
    costing_method: 'WEIGHTED_AVERAGE',
  });
});

/**
 * GET /api/reports/summary
 * Dashboard numbers for the frontend.
 */
router.get('/summary', (req, res) => {
  const counts = db
    .prepare(
      `SELECT
         COUNT(*) AS products,
         SUM(CASE WHEN quantity_on_hand <= 0 THEN 1 ELSE 0 END) AS out_of_stock,
         SUM(CASE WHEN quantity_on_hand > 0 AND quantity_on_hand <= reorder_level THEN 1 ELSE 0 END) AS low_stock,
         COALESCE(SUM(quantity_on_hand), 0) AS units_on_hand,
         COALESCE(SUM(quantity_on_hand * avg_unit_cost), 0) AS inventory_value
       FROM products`,
    )
    .get();

  const transactions = db
    .prepare('SELECT COUNT(*) AS count FROM stock_transactions')
    .get();

  const recent = db
    .prepare(
      `SELECT t.*, p.sku, p.name AS product_name
         FROM stock_transactions t
         JOIN products p ON p.id = t.product_id
        ORDER BY t.created_at DESC, t.id DESC
        LIMIT 5`,
    )
    .all();

  res.json({
    data: {
      ...counts,
      inventory_value: round2(counts.inventory_value),
      stock_transactions: transactions.count,
      categories: db.prepare('SELECT COUNT(*) AS count FROM categories').get().count,
      suppliers: db.prepare('SELECT COUNT(*) AS count FROM suppliers').get().count,
      recent_movements: recent.map(serializeTransaction),
    },
  });
});

export default router;
