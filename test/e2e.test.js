import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 8300 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-test-'));
const ADMIN_PASSWORD = 'rahasia-uji';

let child;
let cookie = '';

async function waitForServer(timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/healthz`);
      if (res.ok) return;
    } catch { /* belum siap */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server tidak siap');
}

function api(pathname, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (cookie) headers.Cookie = cookie;
  return fetch(BASE + pathname, { ...options, headers });
}

test.before(async () => {
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(PORT),
      DB_PATH: path.join(tmpDir, 'test.db'),
      ADMIN_PASSWORD,
      SESSION_SECRET: 'uji-session-secret',
      PAYMENT_PROVIDER: 'mock',
      MIKROTIK_MODE: 'pool',
      PAYMENT_TIMEOUT_MINUTES: '15',
    },
    stdio: 'ignore',
  });
  await waitForServer();
});

test.after(() => {
  child?.kill('SIGKILL');
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('halaman portal & aset tersedia', async () => {
  for (const file of ['/', '/admin', '/assets/app.js', '/assets/style.css', '/assets/admin.js']) {
    const res = await api(file);
    assert.equal(res.status, 200, `${file} harus 200`);
  }
  const html = await (await api('/')).text();
  assert.match(html, /Beli Voucher/i);
});

test('path acak captive portal tetap menampilkan portal', async () => {
  const res = await api('/login?mac=AA:BB:CC:DD:EE:FF');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /qr|paket/i);
});

test('konfigurasi memuat paket default dan stok voucher', async () => {
  const cfg = await (await api('/api/config')).json();
  assert.ok(cfg.packages.length >= 5);
  assert.equal(cfg.payment.id, 'mock');
  const stock = cfg.packages.reduce((n, p) => n + p.stock, 0);
  assert.ok(stock >= 50, 'stok awal harus terisi');
});

test('alur beli: order dibuat, QR tersedia, voucher terbit setelah bayar', async () => {
  const cfg = await (await api('/api/config')).json();
  const pkg = cfg.packages[0];
  const stockBefore = pkg.stock;

  const created = await api('/api/orders', {
    method: 'POST',
    body: JSON.stringify({ package_id: pkg.id }),
  });
  assert.equal(created.status, 201);
  const { order, token } = await created.json();

  assert.equal(order.status, 'pending');
  assert.equal(order.total, pkg.price);
  assert.ok(order.qr_image?.startsWith('data:image/png;base64,'), 'QR harus berupa PNG data URL');
  assert.ok(token.length > 10);

  // Tanpa token, detail sensitif tidak boleh terbuka.
  const noToken = await (await api(`/api/orders/${order.id}`)).json();
  assert.equal(noToken.order.voucher ?? null, null);

  // Status masih menunggu
  const before = await (await api(`/api/orders/${order.id}?token=${token}`)).json();
  assert.equal(before.order.status, 'pending');

  // Simulasi pembayaran
  const paid = await api(`/api/orders/${order.id}/simulate-pay`, {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
  assert.equal(paid.status, 200);
  const paidData = await paid.json();
  assert.equal(paidData.order.status, 'paid');
  assert.match(paidData.order.voucher.code, /^[A-Z0-9]{8}$/);
  assert.match(paidData.order.voucher.formatted, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.ok(paidData.order.voucher.login_url.includes('username='));

  // Stok berkurang satu
  const cfg2 = await (await api('/api/config')).json();
  const pkg2 = cfg2.packages.find((p) => p.id === pkg.id);
  assert.equal(pkg2.stock, stockBefore - 1);

  // Pembayaran ganda tidak menerbitkan voucher baru
  const repeat = await api(`/api/orders/${order.id}/simulate-pay`, {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
  const repeatData = await repeat.json();
  assert.equal(repeatData.order.voucher.code, paidData.order.voucher.code);
});

test('token salah tidak bisa melihat detail pesanan', async () => {
  const cfg = await (await api('/api/config')).json();
  const created = await api('/api/orders', { method: 'POST', body: JSON.stringify({ package_id: cfg.packages[1].id }) });
  const { order } = await created.json();
  const res = await (await api(`/api/orders/${order.id}?token= SALAH`)).json();
  assert.equal(res.order.voucher ?? null, null);
  const qr = await api(`/api/orders/${order.id}/qr.png?token=salah`);
  assert.equal(qr.status, 403);
});

test('admin: login, ringkasan, dan persetujuan manual', async () => {
  const wrong = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: 'salah' }) });
  assert.equal(wrong.status, 401);

  const login = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: ADMIN_PASSWORD }) });
  assert.equal(login.status, 200);
  cookie = login.headers.get('set-cookie').split(';')[0];

  // Token di body dipakai bila cookie diblokir browser (iframe/webview).
  const loginBody = await login.json();
  assert.ok(loginBody.token, 'login harus mengembalikan token');
  const bearer = await fetch(`${BASE}/api/admin/session`, {
    headers: { Authorization: `Bearer ${loginBody.token}` },
  });
  const bearerData = await bearer.json();
  assert.equal(bearerData.authenticated, true, 'token Bearer harus diakui');

  const bearerOverview = await fetch(`${BASE}/api/admin/overview`, {
    headers: { Authorization: `Bearer ${loginBody.token}` },
  });
  assert.equal(bearerOverview.status, 200);

  // Jalur cadangan yang tahan proxy: header X-Admin-Token dan ?token=
  const viaCustomHeader = await fetch(`${BASE}/api/admin/overview`, {
    headers: { 'X-Admin-Token': loginBody.token },
  });
  assert.equal(viaCustomHeader.status, 200);

  const viaQuery = await fetch(`${BASE}/api/admin/overview?token=${encodeURIComponent(loginBody.token)}`);
  assert.equal(viaQuery.status, 200);

  const bogus = await fetch(`${BASE}/api/admin/overview?token=palsu`);
  assert.equal(bogus.status, 401);

  const overview = await api('/api/admin/overview');
  assert.equal(overview.status, 200);
  const data = await overview.json();
  assert.ok(data.stats.total_revenue > 0);
  assert.equal(data.packages.length, 6);
});

test('admin: buat voucher, ekspor skrip router, dan setujui order', async () => {
  const gen = await api('/api/admin/vouchers/generate', {
    method: 'POST',
    body: JSON.stringify({ package_id: 1, count: 5, batch: 'uji' }),
  });
  assert.equal(gen.status, 201);
  const genData = await gen.json();
  assert.equal(genData.created, 5);

  const rsc = await api('/api/admin/vouchers/export.rsc?status=available');
  const script = await rsc.text();
  assert.match(script, /\/ip hotspot user/);
  assert.match(script, /add name="/);

  const csv = await (await api('/api/admin/vouchers/export.csv?status=available')).text();
  assert.match(csv, /kode,paket,harga/);

  const cfg = await (await api('/api/config')).json();
  const created = await api('/api/orders', { method: 'POST', body: JSON.stringify({ package_id: cfg.packages[2].id }) });
  const { order } = await created.json();

  const approve = await api(`/api/admin/orders/${order.id}/approve`, { method: 'POST' });
  assert.equal(approve.status, 200);
  const approveData = await approve.json();
  assert.ok(approveData.voucher);
});

test('admin: pengaturan tersimpan dan tampil di portal', async () => {
  const put = await api('/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify({ site_name: 'WiFi Solok', hotspot_login_url: 'http://10.10.10.1/login' }),
  });
  assert.equal(put.status, 200);

  const cfg = await (await api('/api/config')).json();
  assert.equal(cfg.site.name, 'WiFi Solok');
  assert.equal(cfg.hotspot_login_url, 'http://10.10.10.1/login');
});

test('batas pembuatan pesanan dihitung per perangkat (MAC), bukan per IP', async () => {
  // Paket khusus dengan stok cukup untuk pengujian.
  const pkgRes = await api('/api/admin/packages', {
    method: 'POST',
    body: JSON.stringify({ name: 'Uji Batas', price: 1000, duration_minutes: 60, active: true }),
  });
  assert.equal(pkgRes.status, 201);
  const { id: packageId } = await pkgRes.json();
  await api('/api/admin/vouchers/generate', {
    method: 'POST',
    body: JSON.stringify({ package_id: packageId, count: 40 }),
  });

  // 18 perangkat berbeda dari IP yang sama -> tidak boleh saling memblokir.
  const distinct = [];
  for (let i = 0; i < 18; i++) {
    const r = await api('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ package_id: packageId, mac: `AA:BB:CC:DD:EE:${String(i).padStart(2, '0')}` }),
    });
    distinct.push(r.status);
  }
  assert.equal(distinct.filter((s) => s === 429).length, 0, 'MAC berbeda tidak boleh terkena limit bersama');

  // Satu perangkat terus-menerus -> harus kena batas.
  const same = [];
  for (let i = 0; i < 18; i++) {
    const r = await api('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ package_id: packageId, mac: '11:22:33:44:55:66' }),
    });
    same.push(r.status);
  }
  assert.ok(same.includes(429), 'satu perangkat harus dibatasi');
});

test('endpoint admin menolak tanpa sesi', async () => {
  const saved = cookie;
  cookie = '';
  const res = await api('/api/admin/overview');
  assert.equal(res.status, 401);
  cookie = saved;
});
