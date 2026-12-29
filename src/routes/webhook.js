// Endpoint callback dari payment gateway.
import express from 'express';
import { providers } from '../services/payments/index.js';
import { markPaid, getOrder, cancelOrder } from '../services/orders.js';
import { logEvent, q, nowIso } from '../db.js';

const router = express.Router();

function applyStatus(orderId, status, providerRef, source) {
  const order = getOrder(orderId);
  if (!order) {
    logEvent('webhook.unknown_order', { orderId, message: `Order ${orderId} tidak dikenal (${source})` });
    return { ok: false, reason: 'not_found' };
  }

  switch (status) {
    case 'paid':
      return markPaid(orderId, { providerRef, source });
    case 'expired':
    case 'failed':
      if (order.status === 'pending') {
        q.run('UPDATE orders SET status = ? WHERE id = ? AND status = ?', status, orderId, 'pending');
        q.run(
          "UPDATE vouchers SET status = 'available', order_id = NULL, reserved_until = NULL WHERE order_id = ? AND status = 'reserved'",
          orderId,
        );
        logEvent('order.' + status, { orderId, message: `Order ${status} via ${source}` });
      }
      return { ok: true };
    case 'refunded':
      if (order.status === 'paid') cancelOrder(orderId, `refund via ${source}`);
      return { ok: true };
    default:
      logEvent('webhook.pending', { orderId, message: `Status ${status} dari ${source}` });
      return { ok: true };
  }
}

router.post('/:provider', async (req, res) => {
  const provider = providers[req.params.provider];
  if (!provider || !provider.auto) {
    return res.status(404).json({ error: 'Provider tidak dikenal' });
  }

  let notifications;
  try {
    notifications = await provider.handleWebhook(req);
  } catch (err) {
    logEvent('webhook.invalid', {
      message: `${req.params.provider}: ${err.message}`,
      data: req.body,
    });
    return res.status(err.statusCode || 400).json({ error: err.message });
  }

  const results = [];
  for (const n of notifications) {
    if (!n?.orderId) continue;
    const result = applyStatus(n.orderId, n.status, n.providerRef, req.params.provider);
    results.push({ order_id: n.orderId, status: n.status, ok: result.ok !== false });
  }

  res.json({ received: true, at: nowIso(), results });
});

export default router;
