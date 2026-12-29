// Provider simulasi: QR palsu + endpoint untuk menandai pesanan sudah dibayar.
// Berguna untuk uji coba alur penuh tanpa akun payment gateway.
export default {
  id: 'mock',
  label: 'Simulasi (mode uji coba)',
  auto: true,

  async createCharge(order) {
    return {
      providerRef: `MOCK-${order.id}`,
      qrString: `MOCK-QRIS|${order.id}|${order.total}`,
      qrImageUrl: null,
      payUrl: null,
      instructions: 'Ini QRIS simulasi. Klik "Simulasikan pembayaran" untuk menguji alur voucher otomatis.',
    };
  },

  async handleWebhook(req) {
    const orderId = req.body?.order_id;
    return [{ orderId, status: req.body?.status === 'paid' ? 'paid' : 'pending', providerRef: `MOCK-${orderId}`, raw: req.body }];
  },
};
