import { z } from 'zod';
import { unprocessable } from './errors.js';

/** Parses `value` with `schema` or throws a 422 with per-field details. */
export function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw unprocessable(
      'Request validation failed',
      result.error.issues.map((issue) => ({
        field: issue.path.join('.') || '(body)',
        message: issue.message,
      })),
    );
  }
  return result.data;
}

export const idParam = z.coerce.number().int().positive();

const name = z.string().trim().min(2).max(80);
const optionalText = (max) => z.string().trim().max(max).nullish();

/* ------------------------------- categories ------------------------------ */

export const categoryCreate = z.object({
  name,
  description: optionalText(255),
});

export const categoryUpdate = z
  .object({
    name: name.optional(),
    description: optionalText(255),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required',
  });

/* -------------------------------- suppliers ------------------------------ */

export const supplierCreate = z.object({
  name,
  contactName: optionalText(80),
  email: z.email().max(120).nullish(),
  phone: optionalText(30),
  address: optionalText(255),
});

export const supplierUpdate = z
  .object({
    name: name.optional(),
    contactName: optionalText(80),
    email: z.email().max(120).nullish(),
    phone: optionalText(30),
    address: optionalText(255),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required',
  });

/* -------------------------------- products ------------------------------- */

export const productCreate = z.object({
  sku: z.string().trim().min(1).max(40),
  name: z.string().trim().min(2).max(120),
  categoryId: z.coerce.number().int().positive(),
  supplierId: z.coerce.number().int().positive().nullish(),
  unit: z.string().trim().min(1).max(20).default('pcs'),
  reorderLevel: z.number().finite().nonnegative().default(0),
  salePrice: z.number().finite().nonnegative().default(0),
});

export const productUpdate = z
  .object({
    sku: z.string().trim().min(1).max(40).optional(),
    name: z.string().trim().min(2).max(120).optional(),
    categoryId: z.coerce.number().int().positive().optional(),
    supplierId: z.coerce.number().int().positive().nullish(),
    unit: z.string().trim().min(1).max(20).optional(),
    reorderLevel: z.number().finite().nonnegative().optional(),
    salePrice: z.number().finite().nonnegative().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required',
  });

export const productQuery = z.object({
  search: z.string().trim().min(1).max(120).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  supplierId: z.coerce.number().int().positive().optional(),
  lowStock: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const movementQuery = z.object({
  type: z.enum(['IN', 'OUT']).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'Use ISO date format (YYYY-MM-DD)').optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'Use ISO date format (YYYY-MM-DD)').optional(),
});

/* --------------------------- stock transactions -------------------------- */

export const stockIn = z.object({
  productId: z.coerce.number().int().positive(),
  quantity: z.number().finite().positive(),
  unitCost: z.number().finite().nonnegative(),
  reference: optionalText(80),
  note: optionalText(255),
});

export const stockOut = z.object({
  productId: z.coerce.number().int().positive(),
  quantity: z.number().finite().positive(),
  reference: optionalText(80),
  note: optionalText(255),
});

/* -------------------------------- customers ------------------------------ */

export const customerCreate = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.email().max(120).nullish(),
  phone: optionalText(30),
  address: optionalText(255),
});

export const customerUpdate = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    email: z.email().max(120).nullish(),
    phone: optionalText(30),
    address: optionalText(255),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required',
  });

export const customerQuery = z.object({
  search: z.string().trim().min(1).max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

/* --------------------------------- invoices ------------------------------ */

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use date format YYYY-MM-DD')
  .optional();

export const invoiceItemCreate = z.object({
  productId: z.coerce.number().int().positive(),
  quantity: z.number().finite().positive(),
  unitPrice: z.number().finite().nonnegative().optional(),
  discountPercent: z.number().finite().min(0).max(100).default(0),
  taxPercent: z.number().finite().min(0).max(100).default(0),
  description: optionalText(255),
});

export const invoiceCreate = z.object({
  customerId: z.coerce.number().int().positive(),
  issueDate: isoDate,
  dueDate: isoDate,
  notes: optionalText(500),
  items: z.array(invoiceItemCreate).min(1, 'An invoice needs at least one item').max(200),
});

export const invoiceQuery = z.object({
  status: z.enum(['ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED']).optional(),
  customerId: z.coerce.number().int().positive().optional(),
  from: isoDate,
  to: isoDate,
  q: z.string().trim().min(1).max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const PAYMENT_METHODS = [
  'CASH',
  'CARD',
  'BANK_TRANSFER',
  'MOBILE_MONEY',
  'CHEQUE',
  'OTHER',
];

export const paymentCreate = z.object({
  amount: z.number().finite().positive(),
  method: z.enum(PAYMENT_METHODS).default('CASH'),
  reference: optionalText(80),
  paidAt: z.string().trim().min(10).max(30).optional(),
});

/* ------------------------------- sales reports --------------------------- */

export const salesRange = z.object({
  from: isoDate,
  to: isoDate,
});

export const topProductsQuery = z.object({
  from: isoDate,
  to: isoDate,
  limit: z.coerce.number().int().min(1).max(50).default(10),
  sort: z.enum(['quantity', 'revenue', 'profit']).default('quantity'),
});

export const monthlyQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
});
