import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const workDir = mkdtempSync(join(tmpdir(), 'billing-api-'));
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

test('sets up category, product, stock and customer', async () => {
  const category = await api('POST', '/categories', { name: 'Beverages' });
  assert.equal(category.status, 201);

  const product = await api('POST', '/products', {
    sku: 'SALE-1',
    name: 'Test Soda',
    categoryId: category.body.data.id,
    unit: 'bottle',
    reorderLevel: 5,
    salePrice: 10,
  });
  assert.equal(product.status, 201);
  assert.equal(product.body.data.sale_price, 10);
  state.productId = product.body.data.id;

  const stock = await api('POST', '/stock/in', {
    productId: state.productId,
    quantity: 100,
    unitCost: 4,
  });
  assert.equal(stock.status, 201);

  const customer = await api('POST', '/customers', {
    name: 'Green Grocer',
    email: 'orders@greengrocer.example',
  });
  assert.equal(customer.status, 201);
  state.customerId = customer.body.data.id;
});

test('creates an invoice with discounts and tax', async () => {
  const res = await api('POST', '/invoices', {
    customerId: state.customerId,
    items: [
      { productId: state.productId, quantity: 10, unitPrice: 10, discountPercent: 10, taxPercent: 10 },
      { productId: state.productId, quantity: 5, unitPrice: 20, taxPercent: 10 },
    ],
  });

  assert.equal(res.status, 201);
  const invoice = res.body.data;

  // line 1: 100 gross - 10 discount = 90, + 9 tax = 99
  // line 2: 100 gross, + 10 tax = 110
  assert.equal(invoice.subtotal, 200);
  assert.equal(invoice.discount_total, 10);
  assert.equal(invoice.tax_total, 19);
  assert.equal(invoice.total, 209);
  assert.equal(invoice.balance, 209);
  assert.equal(invoice.status, 'ISSUED');
  assert.equal(invoice.items.length, 2);
  assert.equal(invoice.items[0].gross_amount, 100);
  assert.equal(invoice.items[0].discount_amount, 10);
  assert.equal(invoice.items[0].tax_amount, 9);
  assert.equal(invoice.items[0].line_total, 99);
  assert.equal(invoice.items[1].line_total, 110);

  // COGS at weighted average (4) and gross profit excluding tax
  assert.equal(invoice.cogs, 60);
  assert.equal(invoice.profit, 130);

  assert.match(invoice.invoice_number, /^INV-\d{4}-\d{5}$/);
  state.invoiceId = invoice.id;
  state.invoiceNumber = invoice.invoice_number;
});

test('issuing an invoice removes stock', async () => {
  const product = await api('GET', `/products/${state.productId}`);
  assert.equal(product.body.data.quantity_on_hand, 85);

  const movements = await api('GET', `/products/${state.productId}/movements?type=OUT`);
  assert.equal(movements.body.data.length, 2);
  assert.equal(
    movements.body.data.reduce((sum, row) => sum + row.quantity, 0),
    15,
  );
  assert.ok(movements.body.data.every((row) => row.reference === state.invoiceNumber));
});

test('refuses an invoice that exceeds available stock', async () => {
  const before = await api('GET', '/invoices');
  const res = await api('POST', '/invoices', {
    customerId: state.customerId,
    items: [{ productId: state.productId, quantity: 9999, unitPrice: 10 }],
  });

  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /Insufficient stock/);

  const after = await api('GET', '/invoices');
  assert.equal(after.body.meta.total, before.body.meta.total, 'invoice must be rolled back');

  const product = await api('GET', `/products/${state.productId}`);
  assert.equal(product.body.data.quantity_on_hand, 85, 'stock must be unchanged');
});

test('records a partial payment and keeps the balance', async () => {
  const res = await api('POST', `/invoices/${state.invoiceId}/payments`, {
    amount: 100,
    method: 'CARD',
    reference: 'CARD-1',
  });

  assert.equal(res.status, 201);
  assert.equal(res.body.data.status, 'PARTIALLY_PAID');
  assert.equal(res.body.data.amount_paid, 100);
  assert.equal(res.body.data.balance, 109);
  assert.equal(res.body.data.payments.length, 1);
});

test('refuses an overpayment', async () => {
  const res = await api('POST', `/invoices/${state.invoiceId}/payments`, {
    amount: 999,
  });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.details.balance, 109);

  const invoice = await api('GET', `/invoices/${state.invoiceId}`);
  assert.equal(invoice.body.data.amount_paid, 100);
});

test('marks the invoice paid when the balance reaches zero', async () => {
  const res = await api('POST', `/invoices/${state.invoiceId}/payments`, { amount: 109 });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.status, 'PAID');
  assert.equal(res.body.data.balance, 0);
  assert.equal(res.body.data.amount_paid, 209);
});

test('daily sales report includes the invoice', async () => {
  const res = await api('GET', '/reports/sales/daily');
  assert.equal(res.status, 200);
  assert.equal(res.body.totals.invoices, 1);
  assert.equal(res.body.totals.total_sales, 209);
  assert.equal(res.body.totals.tax, 19);
  assert.equal(res.body.totals.discounts, 10);
});

test('monthly sales report aggregates the same data', async () => {
  const res = await api('GET', '/reports/sales/monthly');
  assert.equal(res.status, 200);
  assert.ok(res.body.totals.total_sales >= 209);
  assert.equal(res.body.data.length, 1);
});

test('top selling products report', async () => {
  const res = await api('GET', '/reports/sales/top-products');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 1);
  assert.equal(res.body.data[0].sku, 'SALE-1');
  assert.equal(res.body.data[0].quantity_sold, 15);
  assert.equal(res.body.data[0].revenue, 190); // excludes tax
  assert.equal(res.body.data[0].gross_profit, 130);
});

test('outstanding report is empty once the invoice is paid', async () => {
  const res = await api('GET', '/reports/sales/outstanding');
  assert.equal(res.status, 200);
  assert.equal(res.body.totals.invoices, 0);
  assert.equal(res.body.totals.outstanding, 0);
});

test('finds overdue invoices and cancels one, returning stock', async () => {
  const yesterday = db.prepare("SELECT date('now', 'localtime', '-1 day') AS d").get().d;

  const created = await api('POST', '/invoices', {
    customerId: state.customerId,
    issueDate: yesterday,
    dueDate: yesterday,
    items: [{ productId: state.productId, quantity: 5, unitPrice: 10 }],
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.data.total, 50);

  const overdue = await api('GET', '/invoices?status=OVERDUE');
  assert.ok(overdue.body.data.some((invoice) => invoice.id === created.body.data.id));

  const before = await api('GET', `/products/${state.productId}`);
  assert.equal(before.body.data.quantity_on_hand, 80);

  const cancelled = await api('POST', `/invoices/${created.body.data.id}/cancel`);
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.data.status, 'CANCELLED');

  const after = await api('GET', `/products/${state.productId}`);
  assert.equal(after.body.data.quantity_on_hand, 85, 'cancelled invoice must return stock');
});

test('refuses to cancel an invoice that has payments', async () => {
  const created = await api('POST', '/invoices', {
    customerId: state.customerId,
    items: [{ productId: state.productId, quantity: 5, unitPrice: 10 }],
  });
  assert.equal(created.status, 201);

  await api('POST', `/invoices/${created.body.data.id}/payments`, { amount: 1 });

  const res = await api('POST', `/invoices/${created.body.data.id}/cancel`);
  assert.equal(res.status, 409);

  const outstanding = await api('GET', '/reports/sales/outstanding');
  assert.equal(outstanding.body.totals.outstanding, 49);
  assert.equal(outstanding.body.data[0].customer_name, 'Green Grocer');
  assert.equal(outstanding.body.by_customer[0].outstanding, 49);
});

test('customer list shows billed totals and outstanding balance', async () => {
  const res = await api('GET', '/customers');
  assert.equal(res.status, 200);
  const customer = res.body.data.find((row) => row.id === state.customerId);
  assert.equal(customer.invoice_count, 3);
  assert.equal(customer.outstanding, 49);
});

test('rejects an invoice without items', async () => {
  const res = await api('POST', '/invoices', { customerId: state.customerId, items: [] });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'VALIDATION_ERROR');
});

test('serves the sales page', async () => {
  const origin = `http://127.0.0.1:${server.address().port}`;
  const page = await fetch(`${origin}/sales.html`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Sales/);
});
