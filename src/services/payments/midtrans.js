// Midtrans Core API — QRIS.
// Dokumen: https://docs.midtrans.com/reference/qris
// Webhook: https://docs.midtrans.com/reference/payment-notification
import crypto from 'node:crypto';
import { config } from '../../config.js';

const baseUrl = () =>
  config.payment.midtrans.isProduction ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';

const authHeader = () =>
  'Basic ' + Buffer.from(`${config.payment.midtrans.serverKey}:`).toString('base64');

function requireKey() {
  if (!config.payment.midtrans.serverKey) throw new Error('MIDTRANS_SERVER_KEY belum diisi');
}

export default {
  id: 'midtrans',
  label: 'QRIS · Midtrans',
  auto: true,

  async createCharge(order) {
    requireKey();

    const body = {
      payment_type: 'qris',
      transaction_details: { order_id: order.id, gross_amount: order.total },
      qris: { acquirer: config.payment.midtrans.acquirer || 'gopay' },
      custom_expiry: {
        expiry_duration: config.payment.timeoutMinutes,
        unit: 'minute',
      },
      customer_details: {
        first_name: 'Pelanggan Hotspot',
        phone: order.phone || '081200000000',
      },
    };

    const res = await fetch(`${baseUrl()}/v2/charge`, {
      method: 'POST',
      headers: {
        Authorization: authHeader(),
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || (data.status_code && !['200', '201', '202'].includes(String(data.status_code)))) {
      throw new Error(
        `Midtrans menolak transaksi: ${data.status_message || res.statusText}` +
          (data.validation_messages ? ` (${data.validation_messages.join(', ')})` : ''),
      );
    }

    const qrAction = (data.actions || []).find((a) => a.name === 'generate-qr-code');
    const deeplink = (data.actions || []).find((a) => a.name === 'deeplink-redirect');

    return {
      providerRef: data.transaction_id || order.id,
      qrString: null,
      // URL gambar QR milik Midtrans. Portal mem-proxy agar tetap bisa diakses
      // klien yang berada di balik captive portal (walled garden).
      qrImageUrl: qrAction?.url || null,
      payUrl: deeplink?.url || null,
      instructions: 'Scan QRIS dengan aplikasi e-wallet atau m-banking. Status diperbarui otomatis.',
      raw: data,
    };
  },

  async handleWebhook(req) {
    requireKey();
    const n = req.body || {};

    const signature = crypto
      .createHash('sha512')
      .update(`${n.order_id ?? ''}${n.status_code ?? ''}${n.gross_amount ?? ''}${config.payment.midtrans.serverKey}`)
      .digest('hex');

    if (signature !== n.signature_key) {
      const err = new Error('Signature Midtrans tidak valid');
      err.statusCode = 401;
      throw err;
    }

    const map = {
      settlement: 'paid',
      capture: 'paid',
      pending: 'pending',
      expire: 'expired',
      cancel: 'failed',
      deny: 'failed',
      failure: 'failed',
      refund: 'refunded',
      partial_refund: 'refunded',
      chargeback: 'refunded',
    };

    // capture hanya lunas jika fraud_status = accept
    let status = map[n.transaction_status] || 'pending';
    if (n.transaction_status === 'capture' && n.fraud_status && n.fraud_status !== 'accept') status = 'pending';
    if (n.transaction_status === 'refund' || n.transaction_status === 'partial_refund') status = 'refunded';

    return [{ orderId: n.order_id, status, providerRef: n.transaction_id, raw: n }];
  },
};
