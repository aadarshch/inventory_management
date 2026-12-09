import { Router } from 'express';
import { db } from '../db.js';
import { conflict, notFound } from '../errors.js';
import { decorateProduct, serializeTransaction } from '../services/inventory.js';
import { round2 } from '../services/stock.js';
import {
  idParam,
  movementQuery,
  parse,
  productCreate,
  productQuery,
  productUpdate,
} from '../validation.js';

const router = Router();

const SELECT_PRODUCT = `
  SELECT p.*, c.name AS category_name, s.name AS supplier_name
    FROM products p
    JOIN categories c ON c.id = p.category_id
    LEFT JOIN suppliers s ON s.id = p.supplier_id
`;

function findOrThrow(id) {
  const row = db.prepare(`${SELECT_PRODUCT} WHERE p.id = ?`).get(id);
  if (!row) throw notFound('Product');
  return row;
}

function assertCategory(id) {
  if (!db.prepare('SELECT id FROM categories WHERE id = ?').get(id)) {
    throw notFound('Category');
  }
}

function assertSupplier(id) {
  if (id != null && !db.prepare('SELECT id FROM suppliers WHERE id = ?').get(id)) {
    throw notFound('Supplier');
  }
}

/** GET /api/products?search=&categoryId=&supplierId=&lowStock=true&limit=&offset= */
router.get('/', (req, res) => {
  const query = parse(productQuery, req.query);

  const where = [];
  const params = [];

  if (query.search) {
    where.push('(p.name LIKE ? OR p.sku LIKE ?)');
    params.push(`%${query.search}%`, `%${query.search}%`);
  }
  if (query.categoryId) {
    where.push('p.category_id = ?');
    params.push(query.categoryId);
  }
  if (query.supplierId) {
    where.push('p.supplier_id = ?');
    params.push(query.supplierId);
  }
  if (query.lowStock === 'true') {
    where.push('p.quantity_on_hand <= p.reorder_level');
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const rows = db
    .prepare(`${SELECT_PRODUCT} ${whereSql} ORDER BY p.name COLLATE NOCASE LIMIT ? OFFSET ?`)
    .all(...params, query.limit, query.offset);

  const { total } = db
    .prepare(`SELECT COUNT(*) AS total FROM products p ${whereSql}`)
    .get(...params);

  res.json({
    data: rows.map(decorateProduct),
    meta: { total, limit: query.limit, offset: query.offset },
  });
});

/** GET /api/products/:id */
router.get('/:id', (req, res) => {
  const id = parse(idParam, req.params.id);
  res.json({ data: decorateProduct(findOrThrow(id)) });
});

/** POST /api/products */
router.post('/', (req, res) => {
  const body = parse(productCreate, req.body);

  assertCategory(body.categoryId);
  assertSupplier(body.supplierId);

  if (db.prepare('SELECT id FROM products WHERE sku = ?').get(body.sku)) {
    throw conflict(`SKU "${body.sku}" is already in use`);
  }

  const info = db
    .prepare(
      `INSERT INTO products (sku, name, category_id, supplier_id, unit, reorder_level, sale_price)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      body.sku,
      body.name,
      body.categoryId,
      body.supplierId ?? null,
      body.unit,
      body.reorderLevel,
      body.salePrice,
    );

  res.status(201).json({ data: decorateProduct(findOrThrow(info.lastInsertRowid)) });
});

/** PATCH /api/products/:id (master data only - quantities move through /api/stock) */
router.patch('/:id', (req, res) => {
  const id = parse(idParam, req.params.id);
  const body = parse(productUpdate, req.body);
  findOrThrow(id);

  if (body.categoryId !== undefined) assertCategory(body.categoryId);
  if (body.supplierId !== undefined) assertSupplier(body.supplierId);

  if (body.sku) {
    const clash = db
      .prepare('SELECT id FROM products WHERE sku = ? AND id <> ?')
      .get(body.sku, id);
    if (clash) throw conflict(`SKU "${body.sku}" is already in use`);
  }

  const mapping = {
    sku: 'sku',
    name: 'name',
    categoryId: 'category_id',
    supplierId: 'supplier_id',
    unit: 'unit',
    reorderLevel: 'reorder_level',
    salePrice: 'sale_price',
  };

  const fields = [];
  const values = [];
  for (const [key, column] of Object.entries(mapping)) {
    if (body[key] !== undefined) {
      fields.push(`${column} = ?`);
      values.push(body[key]);
    }
  }

  db.prepare(
    `UPDATE products SET ${fields.join(', ')}, updated_at = datetime('now') WHERE id = ?`,
  ).run(...values, id);

  res.json({ data: decorateProduct(findOrThrow(id)) });
});

/** DELETE /api/products/:id */
router.delete('/:id', (req, res) => {
  const id = parse(idParam, req.params.id);
  findOrThrow(id);

  const { count } = db
    .prepare('SELECT COUNT(*) AS count FROM stock_transactions WHERE product_id = ?')
    .get(id);

  if (count > 0) {
    throw conflict(
      'Product has stock movement history and cannot be deleted (the ledger must stay auditable).',
      { transactions: count },
    );
  }

  db.prepare('DELETE FROM products WHERE id = ?').run(id);
  res.status(204).end();
});

/** GET /api/products/:id/movements?type=&from=YYYY-MM-DD&to=YYYY-MM-DD */
router.get('/:id/movements', (req, res) => {
  const id = parse(idParam, req.params.id);
  const query = parse(movementQuery, req.query);
  const product = findOrThrow(id);

  const where = ['product_id = ?'];
  const params = [id];

  if (query.type) {
    where.push('type = ?');
    params.push(query.type);
  }
  if (query.from) {
    where.push('created_at >= ?');
    params.push(query.from);
  }
  if (query.to) {
    where.push('created_at <= ?');
    params.push(query.to.length === 10 ? `${query.to} 23:59:59` : query.to);
  }

  const rows = db
    .prepare(
      `SELECT * FROM stock_transactions
        WHERE ${where.join(' AND ')}
        ORDER BY created_at ASC, id ASC`,
    )
    .all(...params);

  const totalIn = rows.filter((r) => r.type === 'IN').reduce((sum, r) => sum + r.quantity, 0);
  const totalOut = rows.filter((r) => r.type === 'OUT').reduce((sum, r) => sum + r.quantity, 0);

  res.json({
    data: rows.map(serializeTransaction),
    summary: {
      product: decorateProduct(product),
      transactions: rows.length,
      total_in: totalIn,
      total_out: totalOut,
      net_movement: totalIn - totalOut,
      current_quantity: product.quantity_on_hand,
      current_value: round2(product.quantity_on_hand * product.avg_unit_cost),
    },
  });
});

export default router;
