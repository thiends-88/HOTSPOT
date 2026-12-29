// Tripay — Closed Payment QRIS.
// Dokumen: https://tripay.co.id/developer?tab=transaction-create
// Callback: https://tripay.co.id/developer?tab=callbacks
import crypto from 'node:crypto';
import { config } from '../../config.js';

const baseUrl = () =>
  config.payment.tripay.isProduction ? 'https://tripay.co.id/api' : 'https://tripay.co.id/api-sandbox';

const hmac = (message, key) => crypto.createHmac('sha256', key).update(message).digest('hex');

export default {
  id: 'tripay',
  label: 'QRIS · Tripay',
  auto: true,

  async createCharge(order) {
    const t = config.payment.tripay;
    if (!t.apiKey || !t.privateKey || !t.merchantCode) throw new Error('Kredensial Tripay belum lengkap');

    const signature = hmac(`${t.merchantCode}${order.id}${order.total}`, t.privateKey);

    const body = {
      method: 'QRIS',
      merchant_ref: order.id,
      amount: order.total,
      customer_name: 'Pelanggan Hotspot',
      customer_email: 'pelanggan@hotspot.local',
      customer_phone: order.phone || '081200000000',
      order_items: [
        {
          sku: `PKG-${order.package_id}`,
          name: order.package_name,
          price: order.amount,
          quantity: 1,
        },
      ],
      expired_time: Math.floor(new Date(order.expires_at).getTime() / 1000),
      callback_url: config.publicUrl ? `${config.publicUrl}/api/webhook/tripay` : undefined,
      return_url: config.publicUrl || undefined,
      signature,
    };
    if (order.unique_code) {
      body.order_items.push({ sku: 'UNIK', name: 'Kode unik', price: order.unique_code, quantity: 1 });
    }

    const res = await fetch(`${baseUrl()}/transaction/create`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${t.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    });

    const data = await res.json().catch(() => ({}));
    if (!data.success) throw new Error(`Tripay menolak transaksi: ${data.message || res.statusText}`);

    const d = data.data || {};
    return {
      providerRef: d.reference || order.id,
      qrString: d.qr_string || null,
      qrImageUrl: d.qr_url || null,
      payUrl: d.checkout_url || d.pay_url || null,
      instructions: 'Scan QRIS dengan aplikasi e-wallet atau m-banking. Status diperbarui otomatis.',
      raw: d,
    };
  },

  async handleWebhook(req) {
    const t = config.payment.tripay;
    if (!t.privateKey) throw new Error('TRIPAY_PRIVATE_KEY belum diisi');

    const raw = req.rawBody || JSON.stringify(req.body || {});
    const expected = hmac(raw, t.privateKey);
    const received = req.get('X-Callback-Signature') || '';
    const valid = expected.length === received.length &&
      crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(received));
    if (!valid) {
      const err = new Error('Signature Tripay tidak valid');
      err.statusCode = 401;
      throw err;
    }
    if (req.get('X-Callback-Event') && req.get('X-Callback-Event') !== 'payment_status') {
      return [];
    }

    const n = req.body || {};
    const map = { PAID: 'paid', UNPAID: 'pending', EXPIRED: 'expired', FAILED: 'failed', REFUND: 'refunded' };
    return [{
      orderId: n.merchant_ref,
      status: map[n.status] || 'pending',
      providerRef: n.reference,
      raw: n,
    }];
  },
};
