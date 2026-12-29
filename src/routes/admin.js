// API dashboard admin (login cookie + HMAC).
import crypto from 'node:crypto';
import express from 'express';
import { config, configWarnings } from '../config.js';
import { q, nowIso, getSettings, setSettings, logEvent } from '../db.js';
import {
  createVouchers,
  listPackages,
  getPackage,
  stockFor,
  buildCsv,
  buildRouterScript,
  formatCode,
  normalizeCode,
} from '../services/vouchers.js';
import { markPaid, cancelOrder, orderStats, getOrder, loginUrl } from '../services/orders.js';
import { mikrotik } from '../services/mikrotik.js';

const router = express.Router();

const SESSION_COOKIE = 'hs_admin';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const secret = () =>
  config.sessionSecret || crypto.createHash('sha256').update(`hs-session:${config.adminPassword}`).digest('hex');

function sign(value) {
  return crypto.createHmac('sha256', secret()).update(value).digest('base64url');
}

function issueToken() {
  const payload = String(Date.now() + SESSION_TTL_MS);
  return `${payload}.${sign(payload)}`;
}

function verifyToken(token) {
  if (!token) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return false;
  const expected = sign(payload);
  if (sig.length !== expected.length) return false;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  return Number(payload) > Date.now();
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

/** Token sesi bisa datang lewat beberapa jalur, karena sebagian proxy/webview
 *  membuang header Authorization atau memblokir cookie:
 *   1. header  X-Admin-Token   (jalur utama di dashboard)
 *   2. query   ?token=…        (cadangan yang tahan semua proxy)
 *   3. header  Authorization: Bearer …
 *   4. cookie  hs_admin        (jalur normal di browser biasa)
 */
function tokenFromRequest(req) {
  // 0. Segmen URL /api/admin/t/<token>/… — paling tahan terhadap proxy.
  if (req.adminPathToken) return req.adminPathToken;

  const custom = (req.get('x-admin-token') || '').trim();
  if (custom) return custom;

  const fromQuery = req.query?.token ?? req.body?.token;
  if (fromQuery) return String(fromQuery).trim();

  const auth = req.get('authorization') || '';
  if (/^bearer /i.test(auth)) return auth.slice(7).trim();

  return parseCookies(req)[SESSION_COOKIE] || null;
}

function isAuthed(req) {
  return verifyToken(tokenFromRequest(req));
}

function requireAuth(req, res, next) {
  if (isAuthed(req)) return next();

  // Catat hanya bila klien memang mengirim token tetapi ditolak (token kedaluwarsa
  // atau cara pengirimannya diblokir) — membantu diagnosa.
  if (tokenFromRequest(req)) {
    logEvent('admin.auth_invalid', { message: `Token ditolak pada ${req.method} ${req.path}` });
  }
  return res.status(401).json({ error: 'Sesi berakhir, sila login ulang' });
}

function passwordMatches(input) {
  const a = crypto.createHash('sha256').update(String(input ?? '')).digest();
  const b = crypto.createHash('sha256').update(config.adminPassword).digest();
  return crypto.timingSafeEqual(a, b);
}

function badRequest(res, message) {
  return res.status(400).json({ error: message });
}

// ---------------- auth ----------------
// Pembatasan hanya menghitung percobaan GAGAL, supaya admin yang login berkali-kali
// (mis. setelah refresh) tidak ikut terkunci.
const loginFails = new Map();
const LOGIN_MAX_FAILS = 10;
const LOGIN_WINDOW_MS = 10 * 60_000;

function loginBlocked(ip) {
  const rec = loginFails.get(ip);
  if (!rec) return false;
  if (Date.now() > rec.reset) { loginFails.delete(ip); return false; }
  return rec.count >= LOGIN_MAX_FAILS;
}

function noteLoginFail(ip) {
  const now = Date.now();
  const rec = loginFails.get(ip);
  if (!rec || now > rec.reset) loginFails.set(ip, { count: 1, reset: now + LOGIN_WINDOW_MS });
  else rec.count += 1;
}

setInterval(() => {
  const now = Date.now();
  for (const [ip, rec] of loginFails) if (now > rec.reset) loginFails.delete(ip);
}, 5 * 60_000).unref();

router.post('/login', (req, res) => {
  const ip = req.ip;
  if (loginBlocked(ip)) {
    return res.status(429).json({ error: 'Terlalu banyak percobaan gagal. Tunggu 10 menit lalu coba lagi.' });
  }

  const { password } = req.body || {};
  if (!passwordMatches(password)) {
    noteLoginFail(ip);
    logEvent('admin.login_fail', { message: `Percobaan login gagal dari ${ip}` });
    return res.status(401).json({ error: 'Kata sandi salah' });
  }
  loginFails.delete(ip);
  const token = issueToken();
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: SESSION_TTL_MS,
    // Set true bila portal diakses lewat HTTPS:
    secure: config.isProduction && Boolean(config.publicUrl.startsWith('https://')),
  });
  logEvent('admin.login', { message: `Login admin dari ${req.ip}` });
  // Token dikirim lewat body DAN header respons: dipakai bila cookie diblokir
  // atau body tidak terbaca di iframe/webview tertentu.
  res.set('X-Session-Token', token);
  res.json({ ok: true, token, expires_in_ms: SESSION_TTL_MS });
});

router.post('/logout', (req, res) => {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
});

router.get('/session', (req, res) => {
  const authed = isAuthed(req);
  if (!authed) {
    // Diagnostik: catat panjang token yang sampai lewat tiap jalur (tanpa isinya).
    const cookie = parseCookies(req)[SESSION_COOKIE] || '';
    const custom = req.get('x-admin-token') || '';
    const bearer = (req.get('authorization') || '').replace(/^bearer\s+/i, '');
    const query = req.query?.token ? String(req.query.token) : '';
    const pathToken = req.adminPathToken ? String(req.adminPathToken) : '';
    logEvent('admin.session_probe', {
      message:
        `cookie=${cookie.length} custom=${custom.length} bearer=${bearer.length} ` +
        `query=${query.length} path=${pathToken.length} url=${req.originalUrl.slice(0, 120)}`,
    });
  }
  res.json({
    authenticated: authed,
    site_name: getSettings().site_name,
    // Hanya penanda: sandi bawaan belum diganti (nilainya tidak dikirim).
    default_password: config.adminPassword === 'admin123',
    warnings: isAuthed(req) ? configWarnings() : [],
  });
});

// ---------------- ringkasan ----------------
router.get('/overview', requireAuth, (req, res) => {
  const recent = q.all(
    `SELECT id, package_name, total, status, provider, voucher_code, created_at, paid_at
     FROM orders ORDER BY created_at DESC LIMIT 8`,
  );
  const salesByDay = q.all(
    `SELECT substr(paid_at,1,10) AS day, COUNT(*) AS orders, COALESCE(SUM(total),0) AS revenue
     FROM orders WHERE status='paid' AND paid_at IS NOT NULL
     GROUP BY day ORDER BY day DESC LIMIT 7`,
  );
  res.json({
    stats: orderStats(),
    recent_orders: recent,
    sales_by_day: salesByDay.reverse(),
    warnings: configWarnings(),
    config: {
      payment_provider: config.payment.provider,
      mikrotik_mode: config.mikrotik.mode,
      mikrotik_host: config.mikrotik.host,
      public_url: config.publicUrl,
      hotspot_login_url: getSettings().hotspot_login_url,
    },
    packages: listPackages({ onlyActive: false }).map((p) => ({ ...p, stock: stockFor(p.id) })),
  });
});

// ---------------- paket ----------------
router.get('/packages', requireAuth, (req, res) => {
  res.json({
    packages: listPackages({ onlyActive: false }).map((p) => ({ ...p, stock: stockFor(p.id) })),
  });
});

function validatePackage(body) {
  const name = String(body.name || '').trim();
  const price = Number(body.price);
  const duration = Number(body.duration_minutes);
  if (!name) return 'Nama paket wajib diisi';
  if (!Number.isFinite(price) || price < 500) return 'Harga minimal Rp500';
  if (!Number.isFinite(duration) || duration < 5) return 'Durasi minimal 5 menit';
  if (body.quota_mb && !Number.isFinite(Number(body.quota_mb))) return 'Kuota harus berupa angka (MB)';
  return null;
}

router.post('/packages', requireAuth, (req, res) => {
  const err = validatePackage(req.body || {});
  if (err) return badRequest(res, err);
  const b = req.body;
  const info = q.run(
    `INSERT INTO packages (name, description, price, duration_minutes, rate_limit, quota_mb,
                           mikrotik_profile, active, popular, sort, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    b.name.trim(),
    b.description || null,
    Math.round(Number(b.price)),
    Math.round(Number(b.duration_minutes)),
    b.rate_limit || null,
    b.quota_mb ? Math.round(Number(b.quota_mb)) : null,
    b.mikrotik_profile || null,
    b.active === false ? 0 : 1,
    b.popular ? 1 : 0,
    Number(b.sort) || 0,
    nowIso(),
  );
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

router.put('/packages/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const pkg = getPackage(id);
  if (!pkg) return res.status(404).json({ error: 'Paket tidak ditemukan' });
  const merged = { ...pkg, ...req.body };
  const err = validatePackage(merged);
  if (err) return badRequest(res, err);

  q.run(
    `UPDATE packages SET name=?, description=?, price=?, duration_minutes=?, rate_limit=?,
       quota_mb=?, mikrotik_profile=?, active=?, popular=?, sort=? WHERE id=?`,
    String(merged.name).trim(),
    merged.description || null,
    Math.round(Number(merged.price)),
    Math.round(Number(merged.duration_minutes)),
    merged.rate_limit || null,
    merged.quota_mb ? Math.round(Number(merged.quota_mb)) : null,
    merged.mikrotik_profile || null,
    merged.active ? 1 : 0,
    merged.popular ? 1 : 0,
    Number(merged.sort) || 0,
    id,
  );
  res.json({ ok: true });
});

router.delete('/packages/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const used = q.get('SELECT COUNT(*) AS n FROM vouchers WHERE package_id = ?', id);
  if (used?.n) {
    // Paket yang punya riwayat voucher tidak dihapus, cukup dinonaktifkan.
    q.run('UPDATE packages SET active = 0 WHERE id = ?', id);
    return res.json({ ok: true, deactivated: true });
  }
  q.run('DELETE FROM packages WHERE id = ?', id);
  res.json({ ok: true });
});

// ---------------- voucher ----------------
router.get('/vouchers', requireAuth, (req, res) => {
  const { status, package_id: packageId, q: search, limit = 200 } = req.query;
  const where = [];
  const params = [];
  if (status) { where.push('v.status = ?'); params.push(status); }
  if (packageId) { where.push('v.package_id = ?'); params.push(Number(packageId)); }
  if (search) { where.push('v.code LIKE ?'); params.push(`%${normalizeCode(search)}%`); }

  const rows = q.all(
    `SELECT v.*, p.name AS package_name, p.price
     FROM vouchers v JOIN packages p ON p.id = v.package_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY v.id DESC LIMIT ?`,
    ...params,
    Math.min(Number(limit) || 200, 2000),
  );
  res.json({ vouchers: rows.map((v) => ({ ...v, formatted: formatCode(v.code) })) });
});

router.post('/vouchers/generate', requireAuth, (req, res) => {
  const { package_id: packageId, count, batch } = req.body || {};
  if (!getPackage(Number(packageId))) return badRequest(res, 'Paket tidak ditemukan');
  const n = Number(count);
  if (!Number.isFinite(n) || n < 1 || n > 2000) return badRequest(res, 'Jumlah harus 1–2000');
  const codes = createVouchers(Number(packageId), n, { batch: batch || null });
  logEvent('admin.voucher_generate', { message: `${n} voucher dibuat (paket ${packageId})` });
  res.status(201).json({ created: codes.length, codes: codes.map(formatCode) });
});

router.post('/vouchers/:id/status', requireAuth, (req, res) => {
  const { status } = req.body || {};
  if (!['available', 'void', 'used'].includes(status)) return badRequest(res, 'Status tidak valid');
  const v = q.get('SELECT * FROM vouchers WHERE id = ?', Number(req.params.id));
  if (!v) return res.status(404).json({ error: 'Voucher tidak ditemukan' });
  q.run(
    'UPDATE vouchers SET status = ?, used_at = CASE WHEN ? = \'used\' THEN ? ELSE used_at END WHERE id = ?',
    status,
    status,
    nowIso(),
    v.id,
  );
  logEvent('admin.voucher_status', { message: `Voucher ${v.code} -> ${status}` });
  res.json({ ok: true });
});

function exportFilter(req) {
  const status = req.query.status || 'available';
  const packageId = req.query.package_id ? Number(req.query.package_id) : null;
  const where = ['status = ?'];
  const params = [status];
  if (packageId) { where.push('package_id = ?'); params.push(packageId); }
  return q.all(`SELECT * FROM vouchers WHERE ${where.join(' AND ')} ORDER BY id ASC`, ...params);
}

router.get('/vouchers/export.csv', requireAuth, (req, res) => {
  const rows = exportFilter(req);
  res.type('text/csv');
  res.set('Content-Disposition', `attachment; filename="voucher-${Date.now()}.csv"`);
  res.send('\uFEFF' + buildCsv(rows));
});

router.get('/vouchers/export.rsc', requireAuth, (req, res) => {
  const rows = exportFilter(req);
  res.type('text/plain');
  res.set('Content-Disposition', `attachment; filename="voucher-${Date.now()}.rsc"`);
  res.send(buildRouterScript(rows));
});

// ---------------- order ----------------
router.get('/orders', requireAuth, (req, res) => {
  const { status, q: search, limit = 100 } = req.query;
  const where = [];
  const params = [];
  if (status) { where.push('status = ?'); params.push(status); }
  if (search) { where.push('(id LIKE ? OR voucher_code LIKE ?)'); params.push(`%${search}%`, `%${normalizeCode(search)}%`); }

  const rows = q.all(
    `SELECT id, package_id, package_name, amount, unique_code, total, status, provider,
            provider_ref, voucher_code, client_ip, client_mac, phone, created_at, paid_at, expires_at
     FROM orders ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY created_at DESC LIMIT ?`,
    ...params,
    Math.min(Number(limit) || 100, 1000),
  );
  res.json({
    orders: rows.map((o) => ({
      ...o,
      voucher_formatted: o.voucher_code ? formatCode(o.voucher_code) : null,
      login_url: o.voucher_code ? loginUrl(o.voucher_code) : null,
    })),
  });
});

router.post('/orders/:id/approve', requireAuth, async (req, res) => {
  const order = getOrder(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order tidak ditemukan' });
  const result = await markPaid(order.id, {
    providerRef: `MANUAL-${Date.now()}`,
    source: 'admin',
    force: true,
  });
  if (!result.ok) {
    return res.status(409).json({
      error:
        result.reason === 'expired_no_stock'
          ? 'Stok voucher habis. Tambah stok lalu setujui ulang.'
          : 'Order tidak bisa disetujui',
      order,
    });
  }
  res.json({ ok: true, voucher: result.voucher, order: getOrder(order.id) });
});

router.post('/orders/:id/cancel', requireAuth, (req, res) => {
  const ok = cancelOrder(req.params.id, req.body?.reason || 'dibatalkan admin');
  if (!ok) return res.status(409).json({ error: 'Order tidak bisa dibatalkan' });
  res.json({ ok: true });
});

// ---------------- pengaturan ----------------
router.get('/settings', requireAuth, (req, res) => {
  res.json({ settings: getSettings() });
});

router.put('/settings', requireAuth, (req, res) => {
  const allowed = [
    'site_name', 'wifi_name', 'headline', 'subheadline', 'support_whatsapp',
    'hotspot_login_url', 'payment_note', 'footer_note',
  ];
  const patch = {};
  for (const key of allowed) {
    if (key in (req.body || {})) patch[key] = req.body[key];
  }
  if (!Object.keys(patch).length) return badRequest(res, 'Tidak ada pengaturan yang diubah');
  setSettings(patch);
  logEvent('admin.settings', { message: 'Pengaturan portal diperbarui' });
  res.json({ ok: true, settings: getSettings() });
});

router.post('/mikrotik/test', requireAuth, async (req, res) => {
  if (config.mikrotik.mode !== 'api') {
    return res.json({
      ok: false,
      mode: 'pool',
      message: 'Mode pool: voucher diimpor manual ke router. Uji koneksi API tidak diperlukan.',
    });
  }
  try {
    const info = await mikrotik.testConnection();
    res.json(info);
  } catch (err) {
    res.status(502).json({ ok: false, message: err.message });
  }
});

router.get('/events', requireAuth, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 80, 500);
  res.json({ events: q.all('SELECT * FROM events ORDER BY id DESC LIMIT ?', limit) });
});

export default router;
