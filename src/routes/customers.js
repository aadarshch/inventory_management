import { Router } from 'express';
import { db } from '../db.js';
import { conflict, notFound } from '../errors.js';
import { round2 } from '../services/stock.js';
import { customerCreate, customerQuery, customerUpdate, idParam, parse } from '../validation.js';

const router = Router();

function findOrThrow(id) {
  const row = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  if (!row) throw notFound('Customer');
  return row;
}

/** GET /api/customers?search=&limit=&offset= */
router.get('/', (req, res) => {
  const query = parse(customerQuery, req.query);
  const where = query.search ? 'WHERE c.name LIKE ? OR c.email LIKE ?' : '';
  const params = query.search ? [`%${query.search}%`, `%${query.search}%`] : [];

  const rows = db
    .prepare(
      `SELECT c.*,
              COUNT(i.id) AS invoice_count,
              COALESCE(SUM(CASE WHEN i.status <> 'CANCELLED' THEN i.total ELSE 0 END), 0) AS total_billed,
              COALESCE(SUM(CASE WHEN i.status <> 'CANCELLED' THEN i.balance ELSE 0 END), 0) AS outstanding
         FROM customers c
         LEFT JOIN invoices i ON i.customer_id = c.id
         ${where}
        GROUP BY c.id
        ORDER BY c.name COLLATE NOCASE
        LIMIT ? OFFSET ?`,
    )
    .all(...params, query.limit, query.offset)
    .map((row) => ({
      ...row,
      total_billed: round2(row.total_billed),
      outstanding: round2(row.outstanding),
    }));

  res.json({ data: rows, meta: { count: rows.length } });
});

/** GET /api/customers/:id */
router.get('/:id', (req, res) => {
  const id = parse(idParam, req.params.id);
  const customer = findOrThrow(id);

  const invoices = db
    .prepare(
      `SELECT id, invoice_number, issue_date, due_date, status, total, amount_paid, balance
         FROM invoices WHERE customer_id = ? ORDER BY issue_date DESC, id DESC`,
    )
    .all(id);

  const outstanding = round2(
    invoices
      .filter((invoice) => invoice.status !== 'CANCELLED')
      .reduce((sum, invoice) => sum + invoice.balance, 0),
  );

  res.json({ data: { ...customer, invoices, outstanding } });
});

/** POST /api/customers */
router.post('/', (req, res) => {
  const body = parse(customerCreate, req.body);

  const info = db
    .prepare('INSERT INTO customers (name, email, phone, address) VALUES (?, ?, ?, ?)')
    .run(body.name, body.email ?? null, body.phone ?? null, body.address ?? null);

  res.status(201).json({ data: findOrThrow(info.lastInsertRowid) });
});

/** PATCH /api/customers/:id */
router.patch('/:id', (req, res) => {
  const id = parse(idParam, req.params.id);
  const body = parse(customerUpdate, req.body);
  findOrThrow(id);

  const mapping = { name: 'name', email: 'email', phone: 'phone', address: 'address' };
  const fields = [];
  const values = [];

  for (const [key, column] of Object.entries(mapping)) {
    if (body[key] !== undefined) {
      fields.push(`${column} = ?`);
      values.push(body[key]);
    }
  }

  db.prepare(
    `UPDATE customers SET ${fields.join(', ')}, updated_at = datetime('now') WHERE id = ?`,
  ).run(...values, id);

  res.json({ data: findOrThrow(id) });
});

/** DELETE /api/customers/:id */
router.delete('/:id', (req, res) => {
  const id = parse(idParam, req.params.id);
  findOrThrow(id);

  const { count } = db
    .prepare('SELECT COUNT(*) AS count FROM invoices WHERE customer_id = ?')
    .get(id);

  if (count > 0) {
    throw conflict(`Customer has ${count} invoice(s) and cannot be deleted`);
  }

  db.prepare('DELETE FROM customers WHERE id = ?').run(id);
  res.status(204).end();
});

export default router;
