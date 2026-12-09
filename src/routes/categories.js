import { Router } from 'express';
import { db } from '../db.js';
import { conflict, notFound } from '../errors.js';
import { categoryCreate, categoryUpdate, idParam, parse } from '../validation.js';

const router = Router();

const productCount = db.prepare(
  'SELECT COUNT(*) AS count FROM products WHERE category_id = ?',
);

function findOrThrow(id) {
  const row = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  if (!row) throw notFound('Category');
  return row;
}

/** GET /api/categories */
router.get('/', (req, res) => {
  const rows = db
    .prepare(
      `SELECT c.*, COUNT(p.id) AS product_count
         FROM categories c
         LEFT JOIN products p ON p.category_id = c.id
        GROUP BY c.id
        ORDER BY c.name COLLATE NOCASE`,
    )
    .all();

  res.json({ data: rows });
});

/** GET /api/categories/:id */
router.get('/:id', (req, res) => {
  const id = parse(idParam, req.params.id);
  res.json({ data: findOrThrow(id) });
});

/** POST /api/categories */
router.post('/', (req, res) => {
  const body = parse(categoryCreate, req.body);

  if (db.prepare('SELECT id FROM categories WHERE name = ?').get(body.name)) {
    throw conflict('A category with this name already exists');
  }

  const info = db
    .prepare('INSERT INTO categories (name, description) VALUES (?, ?)')
    .run(body.name, body.description ?? null);

  res.status(201).json({
    data: db.prepare('SELECT * FROM categories WHERE id = ?').get(info.lastInsertRowid),
  });
});

/** PATCH /api/categories/:id */
router.patch('/:id', (req, res) => {
  const id = parse(idParam, req.params.id);
  const body = parse(categoryUpdate, req.body);
  findOrThrow(id);

  if (body.name) {
    const clash = db
      .prepare('SELECT id FROM categories WHERE name = ? AND id <> ?')
      .get(body.name, id);
    if (clash) throw conflict('A category with this name already exists');
  }

  const fields = [];
  const values = [];
  if (body.name !== undefined) {
    fields.push('name = ?');
    values.push(body.name);
  }
  if (body.description !== undefined) {
    fields.push('description = ?');
    values.push(body.description);
  }

  db.prepare(
    `UPDATE categories SET ${fields.join(', ')}, updated_at = datetime('now') WHERE id = ?`,
  ).run(...values, id);

  res.json({ data: findOrThrow(id) });
});

/** DELETE /api/categories/:id */
router.delete('/:id', (req, res) => {
  const id = parse(idParam, req.params.id);
  findOrThrow(id);

  const { count } = productCount.get(id);
  if (count > 0) {
    throw conflict(
      `Category is used by ${count} product(s). Move or delete those products first.`,
    );
  }

  db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  res.status(204).end();
});

export default router;
