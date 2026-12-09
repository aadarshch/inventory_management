# Inventory Management Backend

A small but complete REST API for inventory management:

- **Master data**: categories, suppliers, products
- **Stock movements**: stock-in and stock-out recorded in an append-only ledger
- **No negative stock**: over-issuing is rejected, atomically
- **Low-stock detection**: per-product reorder level, plus a low-stock report
- **Product-wise movement history**: every movement with a running balance
- **Inventory valuation**: weighted-average cost, per product and per category
- **Dashboard UI**: a single-page frontend served by the same server (no build step)

No native modules, no ORM, no external services. Node's built-in `node:sqlite`
handles storage, so `npm install` only pulls pure-JavaScript packages.

---

## Requirements

- **Node.js 22.5 or newer** (uses the built-in `node:sqlite` module)

## Quick start

```bash
npm install
npm run seed      # loads demo categories, suppliers, products and movements
npm start         # http://localhost:3000/api
```

Open **http://localhost:3000** in a browser for the dashboard.

Run the test suite (14 tests, uses a throwaway database):

```bash
npm test
```

Configuration is via environment variables (see `.env.example`):

| Variable        | Default                |
| --------------- | ---------------------- |
| `PORT`          | `3000`                 |
| `DATABASE_FILE` | `data/inventory.db`    |

---

## Working in VS Code

Open the **folder** (not a single file): `File > Open Folder...` -> `Default Project`.

1. `Ctrl+Shift+B` (or `Terminal > Run Task...` -> `3. Start API`) launches the server.
2. Press **F5** and pick `Debug Inventory API` to start with breakpoints attached.
3. Open `requests.http`, click **Send Request** above any block. The REST Client
   extension shows the response in a split pane.
4. Install the recommended extensions when VS Code prompts (`REST Client` and
   `SQLite` are listed in `.vscode/extensions.json`).
5. Browse the database: `Ctrl+Shift+P` -> `SQLite: Open Database` ->
   `data/inventory.db`. Tables appear in the *SQLITE EXPLORER* sidebar.

> If the VS Code terminal says *"running scripts is disabled on this system"*,
> run this once in PowerShell and reopen the terminal:
> `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`
> The bundled tasks already use `npm.cmd`, which avoids the issue.

## Project structure

```
src/
  server.js              # boot: loads .env, starts HTTP server
  app.js                 # express app, routes, error handling, static files
  db.js                  # sqlite connection + transaction helper
  schema.sql             # tables, constraints, indexes
  validation.js          # zod request schemas
  errors.js              # ApiError + helpers
  services/
    stock.js             # receiveStock / issueStock (the important logic)
    inventory.js         # derived fields, rounding
  routes/
    categories.js
    suppliers.js
    products.js          # CRUD + /:id/movements
    stock.js             # /stock/in, /stock/out
    reports.js           # low-stock, valuation, summary
public/                  # dashboard (served at /)
  index.html
  styles.css
  app.js
scripts/seed.js
tests/api.test.js
requests.http            # click-through API requests (REST Client)
.vscode/                 # launch, tasks, recommended extensions
```

---

## Frontend dashboard

Start the server and open **http://localhost:3000** - the dashboard is served by
the same Express app, with no build step and no extra packages.

What is on the page:

| Area | What it shows |
| --- | --- |
| KPI cards | Inventory value, product count, units on hand, low-stock count, out-of-stock count |
| Products table | SKU, name, supplier, category, on hand, reorder level, average cost, stock value, status badge |
| Needs attention | Every product at or below its reorder level, with a **Restock** button |
| Valuation by category | Bars comparing inventory value per category |
| Stock in / out | Modal forms that post to `/api/stock/in` and `/api/stock/out` |
| Movement history | Modal showing the full ledger for one product with running balance |

Other behaviour:

- Live badge turns red and says **Offline** if the API stops responding.
- Data refreshes automatically every 10 seconds (paused while a dialog is open).
- Search, category filter and **Low stock only** call the API with query params.
- **+ Product** creates a product, then immediately opens the stock-in dialog for
  its opening balance.
- Negative stock attempts surface the API's `409` message as an error toast.

Files: `public/index.html`, `public/styles.css`, `public/app.js`.
Currency display is set by `const CURRENCY` at the top of `public/app.js`
(defaults to `USD`).

## API

Base URL: `/api`. All requests and responses are JSON.
Errors look like `{ "error": { "code": "...", "message": "...", "details": ... } }`.

### Categories

| Method   | Path                  | Description                                  |
| -------- | --------------------- | -------------------------------------------- |
| `GET`    | `/categories`         | List categories with `product_count`         |
| `GET`    | `/categories/:id`     | Single category                              |
| `POST`   | `/categories`         | Create `{ name, description? }`              |
| `PATCH`  | `/categories/:id`     | Update any provided field                    |
| `DELETE` | `/categories/:id`     | 409 if products still reference the category |

### Suppliers

| Method   | Path                 | Description                                                   |
| -------- | -------------------- | ------------------------------------------------------------- |
| `GET`    | `/suppliers`         | List suppliers with `product_count`                           |
| `GET`    | `/suppliers/:id`     | Single supplier                                               |
| `POST`   | `/suppliers`         | Create `{ name, contactName?, email?, phone?, address? }`     |
| `PATCH`  | `/suppliers/:id`     | Update any provided field                                     |
| `DELETE` | `/suppliers/:id`     | 409 if products are linked                                    |

### Products

| Method   | Path                      | Description                                                       |
| -------- | ------------------------- | ----------------------------------------------------------------- |
| `GET`    | `/products`               | List/filter: `search`, `categoryId`, `supplierId`, `lowStock=true`, `limit`, `offset` |
| `GET`    | `/products/:id`           | Single product with `stock_status` and `stock_value`              |
| `POST`   | `/products`               | Create `{ sku, name, categoryId, supplierId?, unit?, reorderLevel? }` |
| `PATCH`  | `/products/:id`           | Update master data (never quantities)                             |
| `DELETE` | `/products/:id`           | 409 if the product has movement history                           |
| `GET`    | `/products/:id/movements` | Ledger for one product: `type`, `from`, `to` (YYYY-MM-DD)          |

### Stock

| Method | Path          | Body                                              |
| ------ | ------------- | ------------------------------------------------- |
| `POST` | `/stock/in`   | `{ productId, quantity, unitCost, reference?, note? }` |
| `POST` | `/stock/out`  | `{ productId, quantity, reference?, note? }`      |

### Reports

| Method | Path                    | Description                                            |
| ------ | ----------------------- | ------------------------------------------------------ |
| `GET`  | `/reports/low-stock`    | Products at/below `reorder_level`, most urgent first   |
| `GET`  | `/reports/valuation`    | Value per product, totals, and by-category breakdown   |
| `GET`  | `/reports/summary`      | Dashboard counters and 5 most recent movements         |
| `GET`  | `/health`               | Liveness check                                          |

---

## Example walkthrough

```bash
# 1. master data
curl -X POST http://localhost:3000/api/categories \
  -H "content-type: application/json" \
  -d '{"name":"Beverages"}'

curl -X POST http://localhost:3000/api/suppliers \
  -H "content-type: application/json" \
  -d '{"name":"Acme Distributors","email":"sales@acme.example"}'

curl -X POST http://localhost:3000/api/products \
  -H "content-type: application/json" \
  -d '{"sku":"BEV-001","name":"Cola 500ml","categoryId":1,"supplierId":1,"unit":"bottle","reorderLevel":40}'

# 2. buy 100 bottles at 0.60 each
curl -X POST http://localhost:3000/api/stock/in \
  -H "content-type: application/json" \
  -d '{"productId":1,"quantity":100,"unitCost":0.6,"reference":"PO-1001"}'

# 3. buy another 50 at 1.00 -> weighted average becomes 0.7538
curl -X POST http://localhost:3000/api/stock/in \
  -H "content-type: application/json" \
  -d '{"productId":1,"quantity":50,"unitCost":1.0,"reference":"PO-1002"}'

# 4. sell 20 (costed at 0.7538, not 0.60 and not 1.00)
curl -X POST http://localhost:3000/api/stock/out \
  -H "content-type: application/json" \
  -d '{"productId":1,"quantity":20,"reference":"SO-2001"}'

# 5. try to sell 9999 -> 409 CONFLICT, quantity unchanged
curl -X POST http://localhost:3000/api/stock/out \
  -H "content-type: application/json" \
  -d '{"productId":1,"quantity":9999}'

# 6. inspect
curl http://localhost:3000/api/products/1/movements
curl http://localhost:3000/api/products?lowStock=true
curl http://localhost:3000/api/reports/valuation
```

---

## Design decisions worth explaining in a viva / report

### 1. The ledger is the source of truth

`stock_transactions` is append-only: rows are never edited or deleted, and every
row stores `balance_after`. That single table gives you:

- the audit trail (who moved what, when, under which reference),
- product-wise movement history,
- the input to valuation and COGS.

`products.quantity_on_hand` and `products.avg_unit_cost` are **cached totals**
written in the same transaction as the ledger row, so they cannot drift. If the
cache is ever doubted, it can be rebuilt from the ledger:

```sql
SELECT SUM(CASE WHEN type = 'IN' THEN quantity ELSE -quantity END)
FROM stock_transactions WHERE product_id = ?;
```

### 2. Negative stock is prevented at the database level, not just in `if`

The naive check (`if (stock >= qty) then insert`) is a race condition: two
simultaneous requests both read `10`, both pass, and you end at `-5`.

`issueStock()` in `src/services/stock.js` does three things:

1. wraps the operation in `BEGIN IMMEDIATE`, taking the write lock first;
2. uses a **conditional UPDATE**:
   `... SET quantity_on_hand = quantity_on_hand - ? WHERE id = ? AND quantity_on_hand >= ?`
   and treats `changes === 0` as "insufficient stock" -> `409 CONFLICT`;
3. relies on `CHECK (quantity_on_hand >= 0)` as a final safety net.

If you migrate to Postgres/MySQL, replace step 1 with
`SELECT ... FOR UPDATE` (step 2 already works unchanged).

### 3. Weighted average cost (WAC)

On stock-in:

```
new_avg = (on_hand * old_avg + received_qty * received_cost) / (on_hand + received_qty)
```

On stock-out the average does not change; the issue is costed at the current
average, so `COGS = quantity * avg_cost`. Ending inventory value is
`on_hand * avg_cost`.

This is the simplest costing method that still produces defensible COGS and
inventory figures. FIFO would require cost layers/lots and consumption logic;
the ledger shape already supports adding that later.

### 4. Low stock is per product, not global

Each product has its own `reorder_level`, because 5 laptops and 5 paperclips
mean very different things. A product is low when
`quantity_on_hand <= reorder_level`, and out of stock when it hits `0`.

### 5. Deletes are restricted, not cascaded

- A category/supplier with products cannot be deleted (`409`).
- A product with movements cannot be deleted (`409`) - deleting it would
  destroy audit history.

The correct action is to deactivate or archive instead.

---

## Testing

`npm test` runs 14 integration tests against a real HTTP server and a temporary
SQLite file. They cover the full flow plus the edge cases:

- duplicate category names,
- product pointing at a missing category,
- weighted average recomputation,
- issuing stock at the average cost,
- over-issuing rejected with stock unchanged,
- zero/negative quantities rejected,
- valuation totals,
- low-stock flagging and `shortage`,
- movement history ordering and running balances.

## Limitations / next steps

- **Authentication** is not included (add JWT + users/roles; record `user_id`
  on each ledger row).
- **Multiple warehouses** would need a `warehouse_id` on the ledger and stock
  totals keyed by `(product_id, warehouse_id)`.
- **Units**: quantities are `REAL` to allow kg/litres. Money is rounded only at
  the presentation layer; for production money handling use integer minor units
  or `DECIMAL` in Postgres.
- **Database**: `node:sqlite` keeps the project embarrassingly easy to run. The
  schema is portable; swap `src/db.js` for `pg`/`mysql2` and the SQL needs only
  minor syntax changes (`AUTOINCREMENT` -> `SERIAL`/`AUTO_INCREMENT`).
