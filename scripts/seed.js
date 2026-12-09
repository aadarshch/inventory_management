import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const envFile = resolve(process.cwd(), '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { db } = await import('../src/db.js');
const { receiveStock, issueStock, round2 } = await import('../src/services/stock.js');
const { createInvoice, recordPayment } = await import('../src/services/billing.js');

/* ---------------------------------------------------------------------------
 * WARNING: this wipes all existing data and loads a demo dataset.
 * ------------------------------------------------------------------------- */

db.exec(`
  DELETE FROM payments;
  DELETE FROM invoice_items;
  DELETE FROM invoices;
  DELETE FROM customers;
  DELETE FROM stock_transactions;
  DELETE FROM products;
  DELETE FROM categories;
  DELETE FROM suppliers;
  DELETE FROM sqlite_sequence;
`);

const dateOffset = (days) =>
  db.prepare("SELECT date('now', 'localtime', ?) AS d").get(`${-Math.abs(days)} days`).d;

const daysAhead = (days) =>
  db.prepare("SELECT date('now', 'localtime', ?) AS d").get(`+${Math.abs(days)} days`).d;

const categoryIds = {};
for (const [name, description] of [
  ['Beverages', 'Soft drinks, juices and water'],
  ['Snacks', 'Chips, chocolate and biscuits'],
  ['Stationery', 'Paper products and office supplies'],
]) {
  const info = db
    .prepare('INSERT INTO categories (name, description) VALUES (?, ?)')
    .run(name, description);
  categoryIds[name] = Number(info.lastInsertRowid);
}

const supplierIds = {};
for (const supplier of [
  ['Acme Distributors', 'Rita Sharma', 'rita@acme.example', '+1-555-0101', '12 Industrial Way'],
  ['Global Foods', 'John Mensah', 'john@globalfoods.example', '+1-555-0102', '88 Harbour Road'],
  ['PaperMart', 'Ayesha Khan', 'ayesha@papermart.example', '+1-555-0103', '5 Market Street'],
]) {
  const info = db
    .prepare(
      'INSERT INTO suppliers (name, contact_name, email, phone, address) VALUES (?, ?, ?, ?, ?)',
    )
    .run(...supplier);
  supplierIds[supplier[0]] = Number(info.lastInsertRowid);
}

function createProduct({ sku, name, category, supplier, unit, reorderLevel, salePrice }) {
  const info = db
    .prepare(
      `INSERT INTO products (sku, name, category_id, supplier_id, unit, reorder_level, sale_price)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      sku,
      name,
      categoryIds[category],
      supplierIds[supplier],
      unit,
      reorderLevel,
      salePrice,
    );
  return Number(info.lastInsertRowid);
}

const cola = createProduct({ sku: 'BEV-001', name: 'Cola 500ml', category: 'Beverages', supplier: 'Acme Distributors', unit: 'bottle', reorderLevel: 40, salePrice: 1.5 });
const juice = createProduct({ sku: 'BEV-002', name: 'Orange Juice 1L', category: 'Beverages', supplier: 'Global Foods', unit: 'carton', reorderLevel: 30, salePrice: 2.5 });
const chips = createProduct({ sku: 'SNK-001', name: 'Potato Chips 100g', category: 'Snacks', supplier: 'Global Foods', unit: 'pack', reorderLevel: 50, salePrice: 1.2 });
const chocolate = createProduct({ sku: 'SNK-002', name: 'Chocolate Bar 50g', category: 'Snacks', supplier: 'Acme Distributors', unit: 'bar', reorderLevel: 40, salePrice: 2.0 });
const notebook = createProduct({ sku: 'STA-001', name: 'A4 Notebook 200 pages', category: 'Stationery', supplier: 'PaperMart', unit: 'pcs', reorderLevel: 20, salePrice: 2.0 });
const pen = createProduct({ sku: 'STA-002', name: 'Ballpoint Pen (Blue)', category: 'Stationery', supplier: 'PaperMart', unit: 'pcs', reorderLevel: 100, salePrice: 0.5 });

// Purchases (stock in)
receiveStock({ productId: cola, quantity: 100, unitCost: 0.6, reference: 'PO-1001', note: 'Opening purchase' });
receiveStock({ productId: juice, quantity: 60, unitCost: 1.2, reference: 'PO-1002' });
receiveStock({ productId: chips, quantity: 200, unitCost: 0.45, reference: 'PO-1003' });
receiveStock({ productId: chocolate, quantity: 40, unitCost: 0.8, reference: 'PO-1004' });
receiveStock({ productId: notebook, quantity: 150, unitCost: 1.1, reference: 'PO-1005' });
receiveStock({ productId: pen, quantity: 80, unitCost: 0.15, reference: 'PO-1006' });

// Manual adjusts (stock out) so the inventory history is not empty
issueStock({ productId: chips, quantity: 150, reference: 'ADJ-1', note: 'Damaged stock written off' });

// Second purchase at a higher price -> demonstrates weighted average cost moving
receiveStock({ productId: cola, quantity: 50, unitCost: 1.0, reference: 'PO-1007', note: 'Supplier price increase' });

/* ------------------------------------------------------------------ customers */

const customers = {};
for (const [name, email, phone, address] of [
  ['Green Grocer', 'orders@greengrocer.example', '+1-555-0201', '14 High Street'],
  ['Cafe Aroma', 'hello@cafearoma.example', '+1-555-0202', '2 Station Road'],
  ['Corner Store', 'corner@store.example', '+1-555-0203', '77 Main Avenue'],
]) {
  const info = db
    .prepare('INSERT INTO customers (name, email, phone, address) VALUES (?, ?, ?, ?)')
    .run(name, email, phone, address);
  customers[name] = Number(info.lastInsertRowid);
}

/* ------------------------------------------------------------------- invoices */

// 1) Last month, paid in full
const invoice1 = createInvoice({
  customerId: customers['Corner Store'],
  issueDate: dateOffset(40),
  dueDate: dateOffset(25),
  items: [
    { productId: chips, quantity: 20, taxPercent: 0 },
    { productId: cola, quantity: 20, taxPercent: 0 },
  ],
});
recordPayment(invoice1.id, { amount: invoice1.total, method: 'CASH', paidAt: `${dateOffset(39)} 10:15:00` });

// 2) 12 days ago, paid in full, 5% tax
const invoice2 = createInvoice({
  customerId: customers['Green Grocer'],
  issueDate: dateOffset(12),
  dueDate: dateOffset(0),
  items: [
    { productId: cola, quantity: 10, taxPercent: 5 },
    { productId: chips, quantity: 5, taxPercent: 5 },
  ],
});
recordPayment(invoice2.id, { amount: invoice2.total, method: 'BANK_TRANSFER', reference: 'TRX-8821', paidAt: `${dateOffset(11)} 09:40:00` });

// 3) 5 days ago, due 2 days ago -> overdue and partially paid
const invoice3 = createInvoice({
  customerId: customers['Cafe Aroma'],
  issueDate: dateOffset(5),
  dueDate: dateOffset(2),
  items: [
    { productId: juice, quantity: 10, discountPercent: 5, taxPercent: 5 },
    { productId: chocolate, quantity: 8, taxPercent: 5 },
  ],
});
recordPayment(invoice3.id, { amount: 20, method: 'CARD', reference: 'CARD-4412', paidAt: `${dateOffset(5)} 14:05:00` });

// 4) Today, due in 15 days, paid in full, 10% tax
const invoice4 = createInvoice({
  customerId: customers['Green Grocer'],
  issueDate: dateOffset(0),
  dueDate: daysAhead(15),
  items: [
    { productId: notebook, quantity: 20, taxPercent: 10 },
    { productId: pen, quantity: 30, taxPercent: 10 },
  ],
});
recordPayment(invoice4.id, { amount: invoice4.total, method: 'MOBILE_MONEY', reference: 'MM-7712' });

/* -------------------------------------------------------------------- summary */

const stock = db
  .prepare(
    `SELECT COUNT(*) AS products,
            COALESCE(SUM(quantity_on_hand), 0) AS units,
            COALESCE(SUM(quantity_on_hand * avg_unit_cost), 0) AS value
       FROM products`,
  )
  .get();

const sales = db
  .prepare(
    `SELECT COUNT(*) AS invoices,
            COALESCE(SUM(total), 0) AS revenue,
            COALESCE(SUM(balance), 0) AS outstanding
       FROM invoices WHERE status <> 'CANCELLED'`,
  )
  .get();

console.log('Demo data loaded.');
console.log(`  products    : ${stock.products} (${stock.units} units, value ${round2(stock.value)})`);
console.log(`  customers   : ${Object.keys(customers).length}`);
console.log(`  invoices    : ${sales.invoices} (revenue ${round2(sales.revenue)}, outstanding ${round2(sales.outstanding)})`);
console.log(`  low stock   : ${db.prepare('SELECT COUNT(*) AS n FROM products WHERE quantity_on_hand <= reorder_level').get().n} product(s)`);
