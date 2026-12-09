import { round2 } from './stock.js';

const round4 = (value) => Math.round((value + Number.EPSILON) * 10000) / 10000;
export { round4 };

/**
 * Adds derived, read-only fields used by every product/report response.
 * `stock_status` is what the low-stock feature is built on:
 *   OUT_OF_STOCK -> nothing left
 *   LOW          -> at or below the product's reorder level
 *   OK           -> healthy
 */
export function decorateProduct(row) {
  const quantity = row.quantity_on_hand;
  const stockStatus =
    quantity <= 0 ? 'OUT_OF_STOCK' : quantity <= row.reorder_level ? 'LOW' : 'OK';

  return {
    ...row,
    avg_unit_cost: round4(row.avg_unit_cost),
    stock_status: stockStatus,
    stock_value: round2(quantity * row.avg_unit_cost),
  };
}

/**
 * Rounds the money fields of a ledger row for output. The stored values keep
 * full precision; only the JSON representation is rounded.
 */
export function serializeTransaction(row) {
  return {
    ...row,
    unit_cost: round4(row.unit_cost),
    total_cost: round2(row.total_cost),
    balance_after: round4(row.balance_after),
  };
}
