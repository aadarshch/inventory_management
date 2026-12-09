import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Point the app at a throwaway database BEFORE importing it.
const workDir = mkdtempSync(join(tmpdir(), 'inventory-api-'));
process.env.DATABASE_FILE = join(workDir, 'test.db');

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');

const server = createApp().listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  rmSync(workDir, { recursive: true, force: true });
});

async function api(method, path, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const state = {};

test('creates a category', async () => {
  const res = await api('POST', '/categories', { name: 'Beverages' });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.name, 'Beverages');
  state.categoryId = res.body.data.id;
});

test('rejects a duplicate category name', async () => {
  const res = await api('POST', '/categories', { name: 'beverages' });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'CONFLICT');
});

test('creates a supplier', async () => {
  const res = await api('POST', '/suppliers', {
    name: 'Acme Distributors',
    contactName: 'Rita',
    email: 'rita@acme.example',
  });
  assert.equal(res.status, 201);
  state.supplierId = res.body.data.id;
});

test('rejects a product that points at a missing category', async () => {
  const res = await api('POST', '/products', {
    sku: 'X-1',
    name: 'Ghost product',
    categoryId: 9999,
  });
  assert.equal(res.status, 404);
});

test('creates a product with zero stock', async () => {
  const res = await api('POST', '/products', {
    sku: 'BEV-001',
    name: 'Cola 500ml',
    categoryId: state.categoryId,
    supplierId: state.supplierId,
    unit: 'bottle',
    reorderLevel: 5,
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.quantity_on_hand, 0);
  assert.equal(res.body.data.stock_status, 'OUT_OF_STOCK');
  state.productId = res.body.data.id;
});

test('receives stock and moves the weighted average cost', async () => {
  const first = await api('POST', '/stock/in', {
    productId: state.productId,
    quantity: 10,
    unitCost: 5,
  });
  assert.equal(first.status, 201);
  assert.equal(first.body.data.product.quantity_on_hand, 10);
  assert.equal(first.body.data.product.avg_unit_cost, 5);
  assert.equal(first.body.data.product.stock_status, 'OK');

  const second = await api('POST', '/stock/in', {
    productId: state.productId,
    quantity: 10,
    unitCost: 7,
  });
  assert.equal(second.body.data.product.quantity_on_hand, 20);
  // (10*5 + 10*7) / 20 = 6
  assert.equal(second.body.data.product.avg_unit_cost, 6);
});

test('issues stock at the weighted average cost', async () => {
  const res = await api('POST', '/stock/out', {
    productId: state.productId,
    quantity: 5,
    reference: 'SO-1',
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.product.quantity_on_hand, 15);
  assert.equal(res.body.data.transaction.unit_cost, 6);
  assert.equal(res.body.data.transaction.total_cost, 30);
  assert.equal(res.body.data.transaction.balance_after, 15);
});

test('refuses to issue more stock than is on hand (no negative stock)', async () => {
  const res = await api('POST', '/stock/out', {
    productId: state.productId,
    quantity: 100,
  });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'CONFLICT');

  const product = await api('GET', `/products/${state.productId}`);
  assert.equal(product.body.data.quantity_on_hand, 15, 'stock must be unchanged');
});

test('refuses zero or negative quantities', async () => {
  const res = await api('POST', '/stock/out', { productId: state.productId, quantity: -3 });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'VALIDATION_ERROR');
});

test('values inventory with weighted average cost', async () => {
  const res = await api('GET', '/reports/valuation');
  assert.equal(res.status, 200);
  assert.equal(res.body.costing_method, 'WEIGHTED_AVERAGE');
  assert.equal(res.body.totals.units, 15);
  assert.equal(res.body.totals.inventory_value, 90); // 15 * 6
});

test('flags products at or below their reorder level', async () => {
  await api('PATCH', `/products/${state.productId}`, { reorderLevel: 20 });

  const list = await api('GET', '/products?lowStock=true');
  assert.equal(list.body.data.length, 1);
  assert.equal(list.body.data[0].stock_status, 'LOW');

  const report = await api('GET', '/reports/low-stock');
  assert.equal(report.body.meta.count, 1);
  assert.equal(report.body.data[0].shortage, 5); // 20 - 15
});

test('returns product-wise movement history with running balance', async () => {
  const res = await api('GET', `/products/${state.productId}/movements`);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 3);
  assert.deepEqual(
    res.body.data.map((row) => row.balance_after),
    [10, 20, 15],
  );
  assert.equal(res.body.summary.total_in, 20);
  assert.equal(res.body.summary.total_out, 5);
  assert.equal(res.body.summary.current_quantity, 15);
});

test('returns a dashboard summary', async () => {
  const res = await api('GET', '/reports/summary');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.products, 1);
  assert.equal(res.body.data.stock_transactions, 3);
  assert.equal(res.body.data.inventory_value, 90);
});

test('serves the frontend dashboard and its assets', async () => {
  const origin = `http://127.0.0.1:${server.address().port}`;

  const page = await fetch(`${origin}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(await page.text(), /Inventory Dashboard/);

  for (const asset of ['/styles.css', '/app.js']) {
    const res = await fetch(`${origin}${asset}`);
    assert.equal(res.status, 200, `${asset} should be served`);
  }
});
