import { Router } from 'express';
import { issueStock, receiveStock } from '../services/stock.js';
import { decorateProduct, serializeTransaction } from '../services/inventory.js';
import { parse, stockIn, stockOut } from '../validation.js';

const router = Router();

/** POST /api/stock/in  { productId, quantity, unitCost, reference?, note? } */
router.post('/in', (req, res) => {
  const body = parse(stockIn, req.body);
  const { transaction, product } = receiveStock(body);

  res.status(201).json({
    data: {
      transaction: serializeTransaction(transaction),
      product: decorateProduct(product),
    },
  });
});

/** POST /api/stock/out  { productId, quantity, reference?, note? } */
router.post('/out', (req, res) => {
  const body = parse(stockOut, req.body);
  const { transaction, product } = issueStock(body);

  res.status(201).json({
    data: {
      transaction: serializeTransaction(transaction),
      product: decorateProduct(product),
    },
  });
});

export default router;
