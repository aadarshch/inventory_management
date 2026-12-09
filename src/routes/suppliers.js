import { Router } from 'express';
import { db } from '../db.js';
import { conflict, notFound } from '../errors.js';
import { idParam, parse, supplierCreate, supplierUpdate } from '../validation.js';

const router = Router();

function findOrThrow(id) {
  const row = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
  if (!row) throw notFound('Supplier');
  return row;
}

const COLUMN_MAP = {
  name: 'name',
  contactName: 'contact_name',
  email: 'email',
  phone: 'phone',
  address: 'address',
};

/** GET /api/suppliers */
router.get('/', (req, res) => {
  const rows = db
    .prepare(
      `SELECT s.*, COUNT(p.id) AS product_count
         FROM suppliers s
         LEFT JOIN products p ON p.supplier_id = s.id
        GROUP BY s.id
        ORDER BY s.name COLLATE NOCASE`,
    )
    .all();

  res.json({ data: rows });
});

/** GET /api/suppliers/:id */
router.get('/:id', (req, res) => {
  const id = parse(idParam, req.params.id);
  res.json({ data: findOrThrow(id) });
});

/** POST /api/suppliers */
router.post('/', (req, res) => {
  const body = parse(supplierCreate, req.body);

  if (db.prepare('SELECT id FROM suppliers WHERE name = ?').get(body.name)) {
    throw conflict('A supplier with this name already exists');
  }

  const info = db
    .prepare(
      `INSERT INTO suppliers (name, contact_name, email, phone, address)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(body.name, body.contactName ?? null, body.email ?? null, body.phone ?? null, body.address ?? null);

  res.status(201).json({
    data: db.prepare('SELECT * FROM suppliers WHERE id = ?').get(info.lastInsertRowid),
  });
});

/** PATCH /api/suppliers/:id */
router.patch('/:id', (req, res) => {
  const id = parse(idParam, req.params.id);
  const body = parse(supplierUpdate, req.body);
  findOrThrow(id);

  if (body.name) {
    const clash = db
      .prepare('SELECT id FROM suppliers WHERE name = ? AND id <> ?')
      .get(body.name, id);
    if (clash) throw conflict('A supplier with this name already exists');
  }

  const fields = [];
  const values = [];
  for (const [key, column] of Object.entries(COLUMN_MAP)) {
    if (body[key] !== undefined) {
      fields.push(`${column} = ?`);
      values.push(body[key]);
    }
  }

  db.prepare(
    `UPDATE suppliers SET ${fields.join(', ')}, updated_at = datetime('now') WHERE id = ?`,
  ).run(...values, id);

  res.json({ data: findOrThrow(id) });
});

/** DELETE /api/suppliers/:id */
router.delete('/:id', (req, res) => {
  const id = parse(idParam, req.params.id);
  findOrThrow(id);

  const { count } = db
    .prepare('SELECT COUNT(*) AS count FROM products WHERE supplier_id = ?')
    .get(id);
  if (count > 0) {
    throw conflict(
      `Supplier is linked to ${count} product(s). Reassign those products first.`,
    );
  }

  db.prepare('DELETE FROM suppliers WHERE id = ?').run(id);
  res.status(204).end();
});

export default router;
