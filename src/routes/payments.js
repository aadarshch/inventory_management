import { Router } from 'express';
import { listPayments } from '../services/billing.js';
import { parse } from '../validation.js';
import { z } from 'zod';

const router = Router();

const query = z.object({
  invoiceId: z.coerce.number().int().positive().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

/** GET /api/payments?invoiceId=&from=&to= */
router.get('/', (req, res) => {
  const filters = parse(query, req.query);
  const data = listPayments(filters);

  res.json({
    data,
    meta: {
      count: data.length,
      total: Math.round(data.reduce((sum, payment) => sum + payment.amount, 0) * 100) / 100,
    },
  });
});

export default router;
