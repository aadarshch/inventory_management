-- ---------------------------------------------------------------------------
-- Inventory management schema (SQLite)
--
-- Design notes:
--   * quantity_on_hand and avg_unit_cost are CACHED totals on `products`.
--     They are only ever written inside the same transaction that writes a
--     row into `stock_transactions`, so the ledger and the cache never drift.
--   * `stock_transactions` is an append-only ledger. Rows are never updated
--     or deleted: that is what makes the movement history auditable.
--   * CHECK constraints are the last line of defence against negative stock.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS categories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS suppliers (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  contact_name TEXT,
  email        TEXT,
  phone        TEXT,
  address      TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS products (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  sku               TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name              TEXT NOT NULL,
  category_id       INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  supplier_id       INTEGER REFERENCES suppliers(id) ON DELETE RESTRICT,
  unit              TEXT NOT NULL DEFAULT 'pcs',
  reorder_level     REAL NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  quantity_on_hand  REAL NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  avg_unit_cost     REAL NOT NULL DEFAULT 0 CHECK (avg_unit_cost >= 0),
  sale_price        REAL NOT NULL DEFAULT 0 CHECK (sale_price >= 0),
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS stock_transactions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id    INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  type          TEXT NOT NULL CHECK (type IN ('IN', 'OUT')),
  quantity      REAL NOT NULL CHECK (quantity > 0),
  unit_cost     REAL NOT NULL CHECK (unit_cost >= 0),
  total_cost    REAL NOT NULL,
  balance_after REAL NOT NULL CHECK (balance_after >= 0),
  reference     TEXT,
  note          TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_supplier ON products(supplier_id);
CREATE INDEX IF NOT EXISTS idx_txn_product_date ON stock_transactions(product_id, created_at);
CREATE INDEX IF NOT EXISTS idx_txn_type ON stock_transactions(type);

-- ---------------------------------------------------------------------------
-- Sales and billing
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS customers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  email      TEXT,
  phone      TEXT,
  address    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS invoices (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number TEXT NOT NULL UNIQUE,
  customer_id    INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  status         TEXT NOT NULL DEFAULT 'ISSUED'
                   CHECK (status IN ('ISSUED', 'PARTIALLY_PAID', 'PAID', 'CANCELLED')),
  issue_date     TEXT NOT NULL DEFAULT (date('now', 'localtime')),
  due_date       TEXT,
  notes          TEXT,
  subtotal       REAL NOT NULL DEFAULT 0,  -- gross before discounts
  discount_total REAL NOT NULL DEFAULT 0,
  tax_total      REAL NOT NULL DEFAULT 0,
  total          REAL NOT NULL DEFAULT 0,
  amount_paid    REAL NOT NULL DEFAULT 0,
  balance        REAL NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS invoice_items (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id       INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  product_id       INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  description      TEXT,
  quantity         REAL NOT NULL CHECK (quantity > 0),
  unit_price       REAL NOT NULL CHECK (unit_price >= 0),
  discount_percent REAL NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 100),
  tax_percent      REAL NOT NULL DEFAULT 0 CHECK (tax_percent BETWEEN 0 AND 100),
  unit_cost        REAL NOT NULL DEFAULT 0,   -- weighted average cost at the time of sale
  gross_amount     REAL NOT NULL DEFAULT 0,   -- quantity * unit_price
  discount_amount  REAL NOT NULL DEFAULT 0,
  tax_amount       REAL NOT NULL DEFAULT 0,
  line_total       REAL NOT NULL DEFAULT 0,   -- gross - discount + tax
  cost_total       REAL NOT NULL DEFAULT 0    -- quantity * unit_cost (COGS)
);

CREATE TABLE IF NOT EXISTS payments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  amount     REAL NOT NULL CHECK (amount > 0),
  method     TEXT NOT NULL DEFAULT 'CASH'
               CHECK (method IN ('CASH', 'CARD', 'BANK_TRANSFER', 'MOBILE_MONEY', 'CHEQUE', 'OTHER')),
  reference  TEXT,
  paid_at    TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id);
CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(issue_date);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);
CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoice_items_product ON invoice_items(product_id);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);
