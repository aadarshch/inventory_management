import { db, transaction } from '../db.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { applyStockIn, applyStockOut, round2 } from './stock.js';

const EPSILON = 0.005;

const today = () => db.prepare("SELECT date('now', 'localtime') AS d").get().d;
const nowLocal = () => db.prepare("SELECT datetime('now', 'localtime') AS t").get().t;

/**
 * Line calculation:
 *   gross    = quantity * unitPrice
 *   discount = gross * discountPercent / 100
 *   net      = gross - discount
 *   tax      = net * taxPercent / 100
 *   total    = net + tax
 * Discount is applied before tax, which is the common retail rule.
 */
export function computeLine({ quantity, unitPrice, discountPercent = 0, taxPercent = 0 }) {
  const gross = round2(quantity * unitPrice);
  const discount = round2((gross * discountPercent) / 100);
  const net = round2(gross - discount);
  const tax = round2((net * taxPercent) / 100);
  return { gross, discount, net, tax, total: round2(net + tax) };
}

/* ------------------------------------------------------------------ reads */

const SELECT_INVOICE = `
  SELECT i.*, c.name AS customer_name, c.email AS customer_email, c.phone AS customer_phone
    FROM invoices i
    JOIN customers c ON c.id = i.customer_id
`;

export function findInvoiceRow(id) {
  const row = db.prepare(`${SELECT_INVOICE} WHERE i.id = ?`).get(id);
  if (!row) throw notFound('Invoice');
  return row;
}

export function serializeInvoice(row) {
  const invoice = typeof row === 'number' ? findInvoiceRow(row) : row;

  const items = db
    .prepare(
      `SELECT ii.*, p.sku, p.name AS product_name, p.unit
         FROM invoice_items ii
         JOIN products p ON p.id = ii.product_id
        WHERE ii.invoice_id = ?
        ORDER BY ii.id`,
    )
    .all(invoice.id);

  const payments = db
    .prepare('SELECT * FROM payments WHERE invoice_id = ? ORDER BY paid_at, id')
    .all(invoice.id);

  let status = invoice.status;
  if (status !== 'CANCELLED' && status !== 'PAID' && invoice.balance > EPSILON) {
    if (invoice.due_date && invoice.due_date < today()) status = 'OVERDUE';
  }

  return {
    ...invoice,
    status,
    items,
    payments,
    days_overdue:
      invoice.due_date && invoice.balance > EPSILON
        ? Math.max(0, Math.round((new Date(today()) - new Date(invoice.due_date)) / 86400000))
        : 0,
    cogs: round2(items.reduce((sum, item) => sum + item.cost_total, 0)),
    profit: round2(
      items.reduce((sum, item) => sum + (item.gross_amount - item.discount_amount), 0) -
        items.reduce((sum, item) => sum + item.cost_total, 0),
    ),
  };
}

export function listInvoices(query) {
  const where = [];
  const params = [];

  if (query.status === 'OVERDUE') {
    where.push(
      "i.status NOT IN ('PAID', 'CANCELLED') AND i.balance > 0.005 AND i.due_date IS NOT NULL AND i.due_date < date('now', 'localtime')",
    );
  } else if (query.status) {
    where.push('i.status = ?');
    params.push(query.status);
  }
  if (query.customerId) {
    where.push('i.customer_id = ?');
    params.push(query.customerId);
  }
  if (query.from) {
    where.push('i.issue_date >= ?');
    params.push(query.from);
  }
  if (query.to) {
    where.push('i.issue_date <= ?');
    params.push(query.to);
  }
  if (query.q) {
    where.push('(i.invoice_number LIKE ? OR c.name LIKE ?)');
    params.push(`%${query.q}%`, `%${query.q}%`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const rows = db
    .prepare(`${SELECT_INVOICE} ${whereSql} ORDER BY i.issue_date DESC, i.id DESC LIMIT ? OFFSET ?`)
    .all(...params, query.limit, query.offset);

  const { total } = db
    .prepare(
      `SELECT COUNT(*) AS total FROM invoices i JOIN customers c ON c.id = i.customer_id ${whereSql}`,
    )
    .get(...params);

  return {
    data: rows.map(serializeInvoice),
    meta: { total, limit: query.limit, offset: query.offset },
  };
}

/* ----------------------------------------------------------------- create */

export function createInvoice({ customerId, issueDate, dueDate = null, notes = null, items }) {
  return transaction(() => {
    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
    if (!customer) throw notFound('Customer');

    const issue = issueDate || today();

    // Resolve and price every line before touching anything.
    const lines = items.map((item) => {
      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(item.productId);
      if (!product) throw notFound(`Product ${item.productId}`);

      const unitPrice = item.unitPrice ?? product.sale_price;
      const discountPercent = item.discountPercent ?? 0;
      const taxPercent = item.taxPercent ?? 0;
      const amounts = computeLine({
        quantity: item.quantity,
        unitPrice,
        discountPercent,
        taxPercent,
      });

      return {
        product,
        quantity: item.quantity,
        unitPrice,
        discountPercent,
        taxPercent,
        description: item.description ?? product.name,
        ...amounts,
      };
    });

    const subtotal = round2(lines.reduce((sum, line) => sum + line.gross, 0));
    const discountTotal = round2(lines.reduce((sum, line) => sum + line.discount, 0));
    const taxTotal = round2(lines.reduce((sum, line) => sum + line.tax, 0));
    const total = round2(lines.reduce((sum, line) => sum + line.total, 0));

    const nextId = db.prepare('SELECT COALESCE(MAX(id), 0) + 1 AS id FROM invoices').get().id;
    const invoiceNumber = `INV-${issue.slice(0, 4)}-${String(nextId).padStart(5, '0')}`;

    const info = db
      .prepare(
        `INSERT INTO invoices
           (invoice_number, customer_id, status, issue_date, due_date, notes,
            subtotal, discount_total, tax_total, total, amount_paid, balance)
         VALUES (?, ?, 'ISSUED', ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(
        invoiceNumber,
        customerId,
        issue,
        dueDate,
        notes,
        subtotal,
        discountTotal,
        taxTotal,
        total,
        total,
      );

    const invoiceId = Number(info.lastInsertRowid);

    try {
      for (const line of lines) {
        // Selling the goods: stock leaves at the current weighted average cost.
        const { transaction: movement } = applyStockOut({
          productId: line.product.id,
          quantity: line.quantity,
          reference: invoiceNumber,
          note: `Invoice ${invoiceNumber}`,
        });

        db.prepare(
          `INSERT INTO invoice_items
             (invoice_id, product_id, description, quantity, unit_price,
              discount_percent, tax_percent, unit_cost,
              gross_amount, discount_amount, tax_amount, line_total, cost_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          invoiceId,
          line.product.id,
          line.description,
          line.quantity,
          line.unitPrice,
          line.discountPercent,
          line.taxPercent,
          movement.unit_cost,
          line.gross,
          line.discount,
          line.tax,
          line.total,
          round2(line.quantity * movement.unit_cost),
        );
      }
    } catch (error) {
      if (error?.status === 409) {
        const failed = lines.find((line) => line.product.id === error.details?.productId);
        throw conflict(
          `Insufficient stock for ${failed?.product.sku ?? 'item'} - ${failed?.product.name ?? ''}`.trim(),
          error.details,
        );
      }
      throw error;
    }

    return serializeInvoice(invoiceId);
  });
}

/* ---------------------------------------------------------------- payments */

export function recordPayment(invoiceId, { amount, method = 'CASH', reference = null, paidAt = null }) {
  return transaction(() => {
    const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
    if (!invoice) throw notFound('Invoice');
    if (invoice.status === 'CANCELLED') throw conflict('Cannot record a payment on a cancelled invoice');

    const value = round2(amount);
    if (value <= 0) throw badRequest('Payment amount must be greater than zero');

    const balance = round2(invoice.total - invoice.amount_paid);
    if (value > round2(balance + EPSILON)) {
      throw conflict('Payment exceeds the outstanding balance', {
        invoiceId,
        balance: round2(balance),
        requested: value,
      });
    }

    db.prepare(
      'INSERT INTO payments (invoice_id, amount, method, reference, paid_at) VALUES (?, ?, ?, ?, ?)',
    ).run(invoiceId, value, method, reference, paidAt || nowLocal());

    const { paid } = db
      .prepare('SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE invoice_id = ?')
      .get(invoiceId);

    const amountPaid = round2(paid);
    const newBalance = round2(Math.max(0, invoice.total - amountPaid));
    const status = newBalance <= EPSILON ? 'PAID' : 'PARTIALLY_PAID';

    db.prepare(
      `UPDATE invoices
          SET amount_paid = ?, balance = ?, status = ?, updated_at = datetime('now')
        WHERE id = ?`,
    ).run(amountPaid, newBalance, status, invoiceId);

    return serializeInvoice(invoiceId);
  });
}

/* ----------------------------------------------------------------- cancel */

export function cancelInvoice(invoiceId) {
  return transaction(() => {
    const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
    if (!invoice) throw notFound('Invoice');
    if (invoice.status === 'CANCELLED') throw conflict('Invoice is already cancelled');
    if (invoice.amount_paid > EPSILON) {
      throw conflict('Cannot cancel an invoice that already has payments');
    }

    const items = db
      .prepare('SELECT * FROM invoice_items WHERE invoice_id = ?')
      .all(invoiceId);

    for (const item of items) {
      applyStockIn({
        productId: item.product_id,
        quantity: item.quantity,
        unitCost: item.unit_cost,
        reference: invoice.invoice_number,
        note: `Invoice ${invoice.invoice_number} cancelled - stock returned`,
      });
    }

    db.prepare(
      `UPDATE invoices
          SET status = 'CANCELLED', balance = 0, updated_at = datetime('now')
        WHERE id = ?`,
    ).run(invoiceId);

    return serializeInvoice(invoiceId);
  });
}

export function listPayments({ invoiceId, from, to, limit = 100 }) {
  const where = [];
  const params = [];

  if (invoiceId) {
    where.push('p.invoice_id = ?');
    params.push(invoiceId);
  }
  if (from) {
    where.push("date(p.paid_at) >= ?");
    params.push(from);
  }
  if (to) {
    where.push("date(p.paid_at) <= ?");
    params.push(to);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  return db
    .prepare(
      `SELECT p.*, i.invoice_number, c.name AS customer_name
         FROM payments p
         JOIN invoices i ON i.id = p.invoice_id
         JOIN customers c ON c.id = i.customer_id
         ${whereSql}
        ORDER BY p.paid_at DESC, p.id DESC
        LIMIT ?`,
    )
    .all(...params, limit);
}
