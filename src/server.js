import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config, configWarnings, paymentProviderLabel } from './config.js';
import { getSettings } from './db.js';
import { seed } from './services/seed.js';
import { expireStaleOrders, syncUsedVouchers } from './services/orders.js';
import portal from './routes/portal.js';
import webhook from './routes/webhook.js';
import admin from './routes/admin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, '../public');

/** Stempel versi aset — terlihat di halaman login untuk memastikan JS terbaru. */
const APP_BUILD = (() => {
  try {
    const hash = crypto.createHash('sha1');
    for (const f of ['assets/admin.js', 'assets/app.js', 'assets/admin.css', 'assets/style.css']) {
      const st = fs.statSync(path.join(publicDir, f));
      hash.update(`${f}:${st.size}:${st.mtimeMs}`);
    }
    return hash.digest('hex').slice(0, 8);
  } catch {
    return 'dev';
  }
})();

const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');

app.use(express.json({ limit: '256kb', verify: (req, res, buf) => { req.rawBody = buf.toString('utf8'); } }));
app.use(express.urlencoded({ extended: false, limit: '256kb' }));

// Header keamanan dasar.
// Portal sengaja boleh di-embed (popup/iframe captive portal), sedangkan
// dashboard admin tidak boleh di-frame (cegah clickjacking).
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  if (req.path.startsWith('/admin') || req.path.startsWith('/api/admin')) {
    res.set('X-Frame-Options', 'DENY');
  }
  next();
});

app.get('/healthz', (req, res) => res.json({ ok: true, at: new Date().toISOString(), build: APP_BUILD }));

// Diagnostik ringan: memastikan query/header/cookie benar-benar sampai ke server.
// Tidak memuat nilai sensitif — hanya nama kunci dan penanda.
app.get('/api/diag', (req, res) => {
  const headerNames = Object.keys(req.headers || {})
    .filter((k) => !/^(cookie|authorization|x-admin-token|set-cookie)$/i.test(k))
    .sort();
  res.set('Cache-Control', 'no-store');
  res.json({
    build: APP_BUILD,
    query_keys: Object.keys(req.query || {}),
    cookie: Boolean(req.headers.cookie),
    custom_header: Boolean(req.get('x-admin-token')),
    bearer: Boolean(req.get('authorization')),
    probe_header: req.get('x-probe') || null,
    header_names: headerNames,
    time: new Date().toISOString(),
  });
});

// Token admin bisa dibawa lewat segmen URL: /api/admin/t/<token>/overview
// Jalur ini tetap sampai walau proxy membuang header dan query string.
app.use((req, res, next) => {
  const [pathname, query] = req.url.split('?');
  const m = /^\/api\/admin\/t\/([A-Za-z0-9._-]+)(\/.*)?$/.exec(pathname);
  if (m) {
    req.adminPathToken = decodeURIComponent(m[1]);
    req.url = '/api/admin' + (m[2] || '') + (query ? '?' + query : '');
  }
  next();
});

app.use('/api', portal);
app.use('/api/webhook', webhook);
app.use('/api/admin', admin);

app.use(express.static(publicDir, {
  extensions: ['html'],
  etag: true,
  lastModified: true,
  setHeaders(res, filePath) {
    // HTML tidak boleh di-cache supaya versi baru langsung terpakai.
    // Aset (js/css) wajib revalidasi (ETag) sehingga selalu mutakhir tapi tetap ringan.
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-store, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));

// Captive portal: semua path non-API diarahkan ke halaman portal.
// Ini penting karena MikroTik/OS bisa membuka URL acak (mis. /login?mac=..).
app.get(/^\/(?!api\/|admin).*/, (req, res, next) => {
  if (req.path.startsWith('/assets/')) return next();
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.use((req, res) => res.status(404).json({ error: 'Tidak ditemukan' }));

app.use((err, req, res, next) => {
  console.error('[error]', err);
  if (res.headersSent) return next(err);
  res.status(err.statusCode || 500).json({ error: err.message || 'Terjadi kesalahan' });
});

seed();

// --- pekerjaan latar ---
setInterval(() => {
  try {
    expireStaleOrders();
  } catch (err) {
    console.error('[jobs] expire gagal:', err.message);
  }
}, 30_000).unref();

if (config.mikrotik.mode === 'api') {
  setInterval(async () => {
    try {
      await syncUsedVouchers();
    } catch (err) {
      console.error('[jobs] sync mikrotik gagal:', err.message);
    }
  }, 90_000).unref();
}

// Pastikan file index ada agar pesan error jelas.
if (!fs.existsSync(path.join(publicDir, 'index.html'))) {
  console.warn('[warn] public/index.html tidak ditemukan');
}

const server = app.listen(config.port, '0.0.0.0', () => {
  const s = getSettings();
  const base = config.publicUrl || `http://localhost:${config.port}`;
  console.log('');
  console.log('  ' + (s.site_name || 'Hotspot WiFi'));
  console.log('  ───────────────────────────────────────────');
  console.log(`  Portal pelanggan : ${base}/`);
  console.log(`  Dashboard admin  : ${base}/admin`);
  console.log(`  Pembayaran       : ${paymentProviderLabel}`);
  console.log(`  MikroTik         : mode ${config.mikrotik.mode}${config.mikrotik.mode === 'api' ? ` (${config.mikrotik.host})` : ''}`);
  console.log(`  Database         : ${config.dbPath}`);
  const warnings = configWarnings();
  if (warnings.length) {
    console.log('  ───────────────────────────────────────────');
    for (const w of warnings) console.log(`  ⚠ ${w}`);
  }
  console.log('');
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
