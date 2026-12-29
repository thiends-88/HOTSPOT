// QRIS statis milik merchant sendiri (tanpa payment gateway).
// QR diubah menjadi QR dinamis dengan nominal unik, lalu admin menyetujui
// pembayaran secara manual dari dashboard setelah dana masuk.
import { config } from '../../config.js';
import { makeDynamicQris, qrisMerchantName, validateQris } from '../../lib/qris.js';

export default {
  id: 'static_qris',
  label: 'QRIS Statis',
  auto: false,

  async createCharge(order) {
    const payload = config.payment.staticQris.payload;
    if (!payload) throw new Error('QRIS_STATIC_PAYLOAD belum diisi di .env');

    const check = validateQris(payload);
    if (!check.valid) throw new Error(`QRIS statis tidak valid: ${check.error}`);

    return {
      providerRef: `STATIC-${order.id}`,
      qrString: makeDynamicQris(payload, order.total),
      qrImageUrl: null,
      payUrl: null,
      instructions:
        'Scan QRIS ini dengan aplikasi e-wallet/m-banking apa pun. ' +
        'Pembayaran diverifikasi manual oleh operator (biasanya < 5 menit). ' +
        'Kode voucher muncul otomatis di halaman ini setelah diverifikasi.',
    };
  },

  // Tidak ada webhook. Konfirmasi dilakukan admin lewat /api/admin/orders/:id/approve.
  async handleWebhook() {
    throw new Error('Provider QRIS statis tidak memakai webhook');
  },

  merchantName() {
    return qrisMerchantName(config.payment.staticQris.payload) || config.payment.staticQris.merchantName;
  },
};
