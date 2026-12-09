import { Router } from 'express';
import {
  cancelInvoice,
  createInvoice,
  findInvoiceRow,
  listInvoices,
  listPayments,
  recordPayment,
  serializeInvoice,
} from '../services/billing.js';
import {
  idParam,
  invoiceCreate,
  invoiceQuery,
  parse,
  paymentCreate,
} from '../validation.js';

const router = Router();

/** GET /api/invoices?status=&customerId=&from=&to=&q=&limit=&offset= */
router.get('/', (req, res) => {
  const query = parse(invoiceQuery, req.query);
  res.json(listInvoices(query));
});

/** GET /api/invoices/:id */
router.get('/:id', (req, res) => {
  const id = parse(idParam, req.params.id);
  res.json({ data: serializeInvoice(id) });
});

/** POST /api/invoices - creates the invoice, prices lines and issues stock. */
router.post('/', (req, res) => {
  const body = parse(invoiceCreate, req.body);
  res.status(201).json({ data: createInvoice(body) });
});

/** POST /api/invoices/:id/payments */
router.post('/:id/payments', (req, res) => {
  const id = parse(idParam, req.params.id);
  const body = parse(paymentCreate, req.body);
  res.status(201).json({ data: recordPayment(id, body) });
});

/** GET /api/invoices/:id/payments */
router.get('/:id/payments', (req, res) => {
  const id = parse(idParam, req.params.id);
  findInvoiceRow(id);
  res.json({ data: listPayments({ invoiceId: id }) });
});

/** POST /api/invoices/:id/cancel - returns the goods to stock. */
router.post('/:id/cancel', (req, res) => {
  const id = parse(idParam, req.params.id);
  res.json({ data: cancelInvoice(id) });
});

export default router;
