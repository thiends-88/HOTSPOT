// API publik untuk halaman captive portal (tanpa login).
import express from 'express';
import { config, configWarnings } from '../config.js';
import { q, getSettings, logEvent } from '../db.js';
import { listPackages, stockFor, formatCode } from '../services/vouchers.js';
import { createOrder, getOrder, presentOrder, markPaid, loginUrl } from '../services/orders.js';
import { providerInfo } from '../services/payments/index.js';
import { rateLimit } from '../lib/ratelimit.js';
import { toPngBuffer } from '../lib/qr.js';

const router = express.Router();

const qrCache = new Map(); // orderId -> { buf, type, at }

function safePackage(pkg) {
  return {
    id: pkg.id,
    name: pkg.name,
    description: pkg.description,
    price: pkg.price,
    duration_minutes: pkg.duration_minutes,
    rate_limit: pkg.rate_limit,
    quota_mb: pkg.quota_mb,
    popular: Boolean(pkg.popular),
    stock: config.mikrotik.mode === 'pool' ? stockFor(pkg.id) : null,
  };
}

router.get('/config', (req, res) => {
  const s = getSettings();
  res.json({
    site: {
      name: s.site_name,
      wifi_name: s.wifi_name,
      headline: s.headline,
      subheadline: s.subheadline,
      support_whatsapp: s.support_whatsapp,
      payment_note: s.payment_note,
      footer_note: s.footer_note,
    },
    payment: providerInfo(),
    mikrotik_mode: config.mikrotik.mode,
    hotspot_login_url: s.hotspot_login_url,
    packages: listPackages().map(safePackage),
    warnings: configWarnings(),
    server_time: new Date().toISOString(),
  });
});

router.get('/packages', (req, res) => {
  res.json({ packages: listPackages().map(safePackage) });
});

// Normalisasi MAC: hotspot mengirim lewat query (?mac=) atau body.
const clientKey = (req) => {
  const mac = String(req.body?.mac || req.query?.mac || '').trim().toUpperCase();
  return mac || `ip:${req.ip}`;
};

router.post(
  '/orders',
  rateLimit({ windowMs: 10 * 60_000, max: 15, key: clientKey }),
  async (req, res) => {
    const { package_id: packageId, phone, mac } = req.body || {};
    if (!packageId) return res.status(400).json({ error: 'Paket belum dipilih' });

    try {
      const { order } = await createOrder({
        packageId: Number(packageId),
        clientIp: req.ip,
        clientMac: mac || req.query.mac || null,
        phone: phone ? String(phone).slice(0, 24) : null,
        userAgent: req.get('user-agent'),
      });
      const payload = await presentOrder(order);
      res.status(201).json({ order: payload, token: order.secret });
    } catch (err) {
      const status = err.statusCode || 500;
      if (status >= 500) logEvent('order.error', { message: err.message });
      res.status(status).json({ error: err.message || 'Gagal membuat pesanan' });
    }
  },
);

router.get('/orders/:id', async (req, res) => {
  const order = getOrder(req.params.id);
  if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan' });

  const token = req.query.token || req.get('x-order-token');
  if (token !== order.secret) {
    // Tanpa token hanya status kasar yang ditampilkan (untuk halaman sukses).
    return res.json({ order: { id: order.id, status: order.status } });
  }
  res.json({ order: await presentOrder(order) });
});

router.get('/orders/:id/qr.png', async (req, res) => {
  const order = getOrder(req.params.id);
  if (!order) return res.status(404).end();
  if (req.query.token !== order.secret) return res.status(403).end();

  try {
    const cached = qrCache.get(order.id);
    if (cached && Date.now() - cached.at < 10 * 60_000) {
      res.type(cached.type).set('Cache-Control', 'private, max-age=300').send(cached.buf);
      return;
    }

    let buf;
    let type = 'image/png';
    if (order.qr_string) {
      buf = await toPngBuffer(order.qr_string);
    } else if (order.qr_image_url) {
      const r = await fetch(order.qr_image_url, { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`Gagal mengambil gambar QR (${r.status})`);
      type = r.headers.get('content-type') || 'image/png';
      buf = Buffer.from(await r.arrayBuffer());
    } else {
      return res.status(404).end();
    }

    qrCache.set(order.id, { buf, type, at: Date.now() });
    res.type(type).set('Cache-Control', 'private, max-age=300').send(buf);
  } catch (err) {
    logEvent('order.qr_error', { orderId: order.id, message: err.message });
    res.status(502).json({ error: 'Gambar QR sedang tidak tersedia' });
  }
});

// Simulasi pembayaran — hanya tersedia pada mode "mock".
router.post('/orders/:id/simulate-pay', async (req, res) => {
  if (config.payment.provider !== 'mock') return res.status(404).json({ error: 'Tidak tersedia' });

  const order = getOrder(req.params.id);
  if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan' });
  if ((req.body?.token || req.query.token) !== order.secret) {
    return res.status(403).json({ error: 'Token pesanan tidak valid' });
  }

  const result = await markPaid(order.id, { providerRef: `SIM-${Date.now()}`, source: 'simulasi' });
  const updated = getOrder(order.id);
  res.json({ ok: result.ok, order: await presentOrder(updated) });
});

// Halaman bantuan singkat (dipakai dari layar sukses / footer).
router.get('/help', (req, res) => {
  const s = getSettings();
  res.json({
    hotspot_login_url: s.hotspot_login_url,
    support_whatsapp: s.support_whatsapp,
    steps: [
      'Pilih paket dan lakukan pembayaran QRIS.',
      'Salin kode voucher yang muncul setelah pembayaran berhasil.',
      'Tekan "Login Otomatis", atau buka halaman login hotspot dan masukkan kode tersebut sebagai username dan password.',
      'Nikmati internet sesuai durasi paket.',
    ],
  });
});

export default router;
export { qrCache, formatCode, loginUrl };
