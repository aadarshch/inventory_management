import express from 'express';
import cors from 'cors';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from './db.js';
import { ApiError } from './errors.js';
import categories from './routes/categories.js';
import customers from './routes/customers.js';
import invoices from './routes/invoices.js';
import payments from './routes/payments.js';
import products from './routes/products.js';
import reports from './routes/reports.js';
import salesReports from './routes/salesReports.js';
import stock from './routes/stock.js';
import suppliers from './routes/suppliers.js';

const publicDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public');

export function createApp() {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '100kb' }));

  // Tiny request log so the demo output is readable.
  app.use((req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      console.log(`${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - started}ms)`);
    });
    next();
  });

  app.get('/api', (req, res) => {
    res.json({
      name: 'Inventory Management API',
      version: '1.0.0',
      costing_method: 'WEIGHTED_AVERAGE',
      endpoints: {
        categories: ['GET /api/categories', 'POST /api/categories', 'PATCH /api/categories/:id', 'DELETE /api/categories/:id'],
        suppliers: ['GET /api/suppliers', 'POST /api/suppliers', 'PATCH /api/suppliers/:id', 'DELETE /api/suppliers/:id'],
        products: ['GET /api/products', 'GET /api/products/:id', 'POST /api/products', 'PATCH /api/products/:id', 'DELETE /api/products/:id'],
        stock: ['POST /api/stock/in', 'POST /api/stock/out'],
        history: ['GET /api/products/:id/movements'],
        customers: ['GET /api/customers', 'GET /api/customers/:id', 'POST /api/customers', 'PATCH /api/customers/:id', 'DELETE /api/customers/:id'],
        invoices: ['GET /api/invoices', 'GET /api/invoices/:id', 'POST /api/invoices', 'POST /api/invoices/:id/payments', 'POST /api/invoices/:id/cancel'],
        payments: ['GET /api/payments'],
        salesReports: ['GET /api/reports/sales/daily', 'GET /api/reports/sales/monthly', 'GET /api/reports/sales/top-products', 'GET /api/reports/sales/outstanding', 'GET /api/reports/sales/summary'],
        reports: ['GET /api/reports/low-stock', 'GET /api/reports/valuation', 'GET /api/reports/summary'],
      },
    });
  });

  app.get('/api/health', (req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok', uptime_seconds: Math.round(process.uptime()) });
  });

  app.use('/api/categories', categories);
  app.use('/api/suppliers', suppliers);
  app.use('/api/products', products);
  app.use('/api/stock', stock);
  app.use('/api/customers', customers);
  app.use('/api/invoices', invoices);
  app.use('/api/payments', payments);
  app.use('/api/reports/sales', salesReports);
  app.use('/api/reports', reports);

  // Static dashboard: public/index.html, styles.css, app.js
  app.use(express.static(publicDir));

  app.use((req, res) => {
    res.status(404).json({
      error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} does not exist` },
    });
  });

  // eslint-disable-next-line no-unused-vars -- Express needs all 4 arguments here.
  app.use((error, req, res, next) => {
    if (error instanceof ApiError) {
      return res.status(error.status).json({
        error: { code: error.code, message: error.message, details: error.details },
      });
    }

    // Malformed JSON body, etc.
    if (error?.status && error.status < 500) {
      return res.status(error.status).json({
        error: { code: 'BAD_REQUEST', message: error.message },
      });
    }

    console.error(error);
    return res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error' },
    });
  });

  return app;
}
