import { db, transaction } from '../db.js';
import { conflict, notFound } from '../errors.js';

export const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

const selectProduct = db.prepare('SELECT * FROM products WHERE id = ?');
const selectTransaction = db.prepare('SELECT * FROM stock_transactions WHERE id = ?');

/**
 * Stock IN (purchase / return to stock) without opening a transaction.
 * Use this from code that already runs inside transaction(), e.g. invoices.
 *
 * Weighted average cost update:
 *   new_avg = (on_hand * old_avg + received_qty * received_cost) / (on_hand + received_qty)
 */
export function applyStockIn({ productId, quantity, unitCost, reference = null, note = null }) {
  const product = selectProduct.get(productId);
  if (!product) throw notFound('Product');

  const newQuantity = product.quantity_on_hand + quantity;
  const newAvgCost =
    (product.quantity_on_hand * product.avg_unit_cost + quantity * unitCost) / newQuantity;

  db.prepare(
    `UPDATE products
        SET quantity_on_hand = ?, avg_unit_cost = ?, updated_at = datetime('now')
      WHERE id = ?`,
  ).run(newQuantity, newAvgCost, productId);

  const totalCost = quantity * unitCost;
  const info = db
    .prepare(
      `INSERT INTO stock_transactions
         (product_id, type, quantity, unit_cost, total_cost, balance_after, reference, note)
       VALUES (?, 'IN', ?, ?, ?, ?, ?, ?)`,
    )
    .run(productId, quantity, unitCost, totalCost, newQuantity, reference, note);

  return {
    transaction: selectTransaction.get(info.lastInsertRowid),
    product: selectProduct.get(productId),
  };
}

/**
 * Stock OUT (sale / issue / damage) without opening a transaction.
 *
 * Negative stock is prevented at two levels:
 *   1. Conditional UPDATE ... WHERE quantity_on_hand >= ? -> 0 rows changed
 *      means the stock is already gone, so we abort.
 *   2. CHECK (quantity_on_hand >= 0) on the table (belt and braces).
 *
 * Callers must wrap this in transaction() (see issueStock).
 */
export function applyStockOut({ productId, quantity, reference = null, note = null }) {
  const product = selectProduct.get(productId);
  if (!product) throw notFound('Product');

  // Cost applied to this issue = current weighted average unit cost.
  const appliedUnitCost = product.avg_unit_cost;

  const result = db
    .prepare(
      `UPDATE products
          SET quantity_on_hand = quantity_on_hand - ?, updated_at = datetime('now')
        WHERE id = ? AND quantity_on_hand >= ?`,
    )
    .run(quantity, productId, quantity);

  if (result.changes === 0) {
    throw conflict('Insufficient stock: cannot issue more than the quantity on hand', {
      productId,
      onHand: product.quantity_on_hand,
      requested: quantity,
    });
  }

  const updated = selectProduct.get(productId);
  const totalCost = quantity * appliedUnitCost;

  const info = db
    .prepare(
      `INSERT INTO stock_transactions
         (product_id, type, quantity, unit_cost, total_cost, balance_after, reference, note)
       VALUES (?, 'OUT', ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      productId,
      quantity,
      appliedUnitCost,
      totalCost,
      updated.quantity_on_hand,
      reference,
      note,
    );

  return {
    transaction: selectTransaction.get(info.lastInsertRowid),
    product: updated,
  };
}

/** Standalone stock-in: wraps applyStockIn in its own write transaction. */
export function receiveStock(body) {
  return transaction(() => applyStockIn(body));
}

/** Standalone stock-out: wraps applyStockOut in its own write transaction. */
export function issueStock(body) {
  return transaction(() => applyStockOut(body));
}
