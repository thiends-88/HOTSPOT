// Alur pesanan: buat order -> minta QRIS ke provider -> bayar -> terbitkan voucher.
import crypto from 'node:crypto';
import { config, paymentProviderLabel } from '../config.js';
import { q, tx, nowIso, isoPlusMinutes, logEvent, getSetting } from '../db.js';
import { currentProvider, providerInfo } from './payments/index.js';
import {
  getPackage,
  reserveVoucher,
  releaseReservation,
  markIssued,
  formatCode,
  generateCode,
  findByCode,
  stockFor,
} from './vouchers.js';
import { mikrotik } from './mikrotik.js';
import { toDataUrl } from '../lib/qr.js';

const CROCKFORD = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function randomToken(len = 20) {
  let s = '';
  for (let i = 0; i < len; i++) s += CROCKFORD[crypto.randomInt(CROCKFORD.length)];
  return s;
}

function newOrderId() {
  const d = new Date();
  const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `HS-${ymd}-${randomToken(4)}`;
}

export function getOrder(id) {
  return q.get('SELECT * FROM orders WHERE id = ?', id);
}

export function publicStatus(order) {
  return order.status;
}

/** Nominal yang harus dibayar. QRIS statis memakai kode unik 3 digit. */
function computeAmounts(pkg) {
  if (config.payment.provider === 'static_qris') {
    const unique = crypto.randomInt(100, 999);
    return { amount: pkg.price, uniqueCode: unique, total: pkg.price + unique };
  }
  return { amount: pkg.price, uniqueCode: 0, total: pkg.price };
}

export async function createOrder({ packageId, clientIp, clientMac, phone, userAgent }) {
  const pkg = getPackage(packageId);
  if (!pkg || !pkg.active) {
    const err = new Error('Paket tidak tersedia');
    err.statusCode = 404;
    throw err;
  }
  if (config.mikrotik.mode === 'pool' && stockFor(pkg.id) < 1) {
    const err = new Error('Stok voucher untuk paket ini sedang habis. Hubungi operator.');
    err.statusCode = 409;
    throw err;
  }

  const provider = currentProvider();
  const { amount, uniqueCode, total } = computeAmounts(pkg);
  const id = newOrderId();
  const secret = randomToken(24);
  const expiresAt = isoPlusMinutes(config.payment.timeoutMinutes);
  const draft = {
    id,
    package_id: pkg.id,
    package_name: pkg.name,
    amount,
    unique_code: uniqueCode,
    total,
    expires_at: expiresAt,
    phone: phone || null,
    secret,
  };

  // Kunci voucher lebih dulu supaya pelanggan tidak membayar tanpa stok.
  const reserved = config.mikrotik.mode === 'pool' ? reserveVoucher(pkg.id, id, expiresAt) : null;
  if (config.mikrotik.mode === 'pool' && !reserved) {
    const err = new Error('Stok voucher habis, sila coba beberapa saat lagi.');
    err.statusCode = 409;
    throw err;
  }

  let charge;
  try {
    charge = await provider.createCharge(draft);
  } catch (err) {
    if (reserved) releaseReservation(id);
    logEvent('order.charge_fail', { orderId: id, message: err.message });
    const e = new Error(err.message || 'Gagal membuat transaksi pembayaran');
    e.statusCode = 502;
    throw e;
  }

  q.run(
    `INSERT INTO orders (id, package_id, package_name, amount, unique_code, total, status, provider,
                         provider_ref, qr_string, qr_image_url, pay_url, expires_at, secret,
                         client_ip, client_mac, phone, user_agent, raw, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    pkg.id,
    pkg.name,
    amount,
    uniqueCode,
    total,
    provider.id,
    charge.providerRef || null,
    charge.qrString || null,
    charge.qrImageUrl || null,
    charge.payUrl || null,
    expiresAt,
    secret,
    clientIp || null,
    clientMac || null,
    phone || null,
    (userAgent || '').slice(0, 300),
    JSON.stringify(charge.raw ?? null).slice(0, 8000),
    nowIso(),
  );

  logEvent('order.created', {
    orderId: id,
    message: `Order ${pkg.name} Rp${total} via ${provider.id}`,
    data: { packageId: pkg.id, reserved: reserved?.code ? 'ya' : 'tidak' },
  });

  return { order: getOrder(id), secret, instructions: charge.instructions || null };
}

/** Kirim detail order ke portal (tanpa data sensitif). */
export async function presentOrder(order) {
  const pkg = getPackage(order.package_id);
  let qrImage = null;
  if (order.status === 'pending') {
    if (order.qr_string) {
      qrImage = await toDataUrl(order.qr_string);
    } else if (order.qr_image_url) {
      qrImage = `/api/orders/${encodeURIComponent(order.id)}/qr.png?token=${encodeURIComponent(order.secret)}`;
    }
  }

  const voucher = order.voucher_code
    ? {
        code: order.voucher_code,
        formatted: formatCode(order.voucher_code),
        login_url: loginUrl(order.voucher_code),
      }
    : null;

  return {
    id: order.id,
    status: order.status,
    package: pkg
      ? {
          id: pkg.id,
          name: pkg.name,
          description: pkg.description,
          price: pkg.price,
          duration_minutes: pkg.duration_minutes,
          rate_limit: pkg.rate_limit,
          quota_mb: pkg.quota_mb,
        }
      : { id: order.package_id, name: order.package_name },
    amount: order.amount,
    unique_code: order.unique_code,
    total: order.total,
    provider: { id: order.provider, label: paymentProviderLabel },
    qr_image: qrImage,
    pay_url: order.pay_url,
    expires_at: order.expires_at,
    created_at: order.created_at,
    paid_at: order.paid_at,
    voucher,
    instructions: await instructionsFor(order),
  };
}

async function instructionsFor(order) {
  if (order.status !== 'pending') return null;
  switch (order.provider) {
    case 'mock':
      return 'Mode simulasi: tekan tombol "Simulasikan pembayaran" untuk menguji penerbitan voucher otomatis.';
    case 'static_qris':
      return 'Scan QRIS, bayar sesuai nominal. Operator akan memverifikasi lalu kode voucher muncul otomatis di halaman ini.';
    default:
      return 'Scan QRIS dengan aplikasi e-wallet atau m-banking. Kode voucher muncul otomatis setelah pembayaran berhasil.';
  }
}

export function loginUrl(code) {
  const base = getSetting('hotspot_login_url') || config.mikrotik.loginUrl;
  if (!base) return null;
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}username=${encodeURIComponent(code)}&password=${encodeURIComponent(code)}`;
}

/**
 * Tandai order lunas lalu terbitkan voucher. Idempoten:
 * pemanggilan berulang tidak akan menerbitkan voucher baru.
 */
export async function markPaid(orderId, { providerRef = null, source = 'webhook', force = false } = {}) {
  const order = getOrder(orderId);
  if (!order) return { ok: false, reason: 'not_found' };
  if (order.status === 'paid') return { ok: true, order, voucher: order.voucher_code, already: true };

  const allowed = force ? ['pending', 'expired', 'failed'] : ['pending'];
  if (!allowed.includes(order.status)) {
    logEvent('order.pay_ignored', { orderId, message: `Status ${order.status} tidak bisa dibayar`, data: { source } });
    return { ok: false, reason: 'bad_status', order };
  }

  // Kalau order sudah kedaluwarsa dan stok sudah dilepas, coba klaim ulang.
  if (order.status === 'expired' && config.mikrotik.mode === 'pool') {
    const reclaimed = reserveVoucher(order.package_id, orderId, order.expires_at);
    if (!reclaimed) {
      logEvent('order.late_payment', {
        orderId,
        message: 'Pembayaran masuk setelah kedaluwarsa dan stok habis — perlu tindakan admin',
        data: { providerRef, source },
      });
      return { ok: false, reason: 'expired_no_stock', order };
    }
  }

  const paidAt = nowIso();
  const res = q.run(
    `UPDATE orders SET status = 'paid', paid_at = ?, provider_ref = COALESCE(?, provider_ref)
     WHERE id = ? AND status IN ('pending','expired','failed')`,
    paidAt,
    providerRef,
    orderId,
  );
  if (res.changes === 0) return { ok: true, order: getOrder(orderId), voucher: getOrder(orderId)?.voucher_code, already: true };

  logEvent('order.paid', {
    orderId,
    message: `Pembayaran diterima (${source})`,
    data: { providerRef, total: order.total },
  });

  const deliver = await deliverVoucher(getOrder(orderId));
  if (!deliver.ok) {
    logEvent('order.voucher_pending', {
      orderId,
      message: 'Order lunas tetapi voucher belum bisa diterbitkan — perlu tindakan admin',
      data: deliver,
    });
  }
  return { ok: true, order: getOrder(orderId), voucher: deliver.code ?? null, deliver };
}

async function deliverVoucher(order) {
  // Sudah ada voucher untuk order ini? (idempoten)
  let v = q.get("SELECT * FROM vouchers WHERE order_id = ? AND status IN ('reserved','issued')", order.id);

  if (!v) {
    if (config.mikrotik.mode === 'pool') {
      // Reservasi bisa hilang bila order sempat kedaluwarsa.
      const reserved = reserveVoucher(order.package_id, order.id, order.expires_at);
      if (!reserved) return { ok: false, reason: 'no_stock' };
      v = reserved;
    } else {
      // Mode API: buat kode baru langsung di sini.
      let code = generateCode(8);
      for (let i = 0; i < 10 && findByCode(code); i++) code = generateCode(8);
      q.run(
        `INSERT INTO vouchers (code, package_id, status, batch, order_id, issued_at, created_at)
         VALUES (?, ?, 'issued', 'api', ?, ?, ?)`,
        code,
        order.package_id,
        order.id,
        nowIso(),
        nowIso(),
      );
      v = q.get('SELECT * FROM vouchers WHERE code = ?', code);
    }
  }

  markIssued(order.id, { mikrotikSynced: config.mikrotik.mode === 'api' ? 0 : 1 });

  if (config.mikrotik.mode === 'api' && !v.mikrotik_synced) {
    const pkg = getPackage(order.package_id);
    try {
      await mikrotik.createUser({ code: v.code, pkg, orderId: order.id });
      q.run('UPDATE vouchers SET mikrotik_synced = 1 WHERE id = ?', v.id);
    } catch (err) {
      logEvent('mikrotik.error', {
        orderId: order.id,
        message: `Gagal membuat user hotspot: ${err.message}`,
        data: { code: v.code },
      });
      return { ok: true, code: v.code, warning: 'mikrotik_failed' };
    }
  }

  q.run('UPDATE orders SET voucher_code = ? WHERE id = ?', v.code, order.id);
  logEvent('voucher.issued', { orderId: order.id, message: `Voucher ${formatCode(v.code)} terbit` });
  return { ok: true, code: v.code };
}

export function cancelOrder(orderId, reason = 'dibatalkan admin') {
  const order = getOrder(orderId);
  if (!order) return false;
  if (!['pending', 'paid'].includes(order.status)) return false;

  if (order.status === 'paid') {
    // Tarik kembali voucher yang sudah terbit.
    const v = q.get("SELECT * FROM vouchers WHERE order_id = ? AND status IN ('reserved','issued')", orderId);
    if (v) {
      q.run("UPDATE vouchers SET status = 'void', note = ? WHERE id = ?", reason, v.id);
      if (config.mikrotik.mode === 'api' && v.mikrotik_synced) {
        mikrotik.removeUser(v.code).catch((err) =>
          logEvent('mikrotik.error', { orderId, message: `Gagal hapus user: ${err.message}` }),
        );
      }
    }
    q.run("UPDATE orders SET status = 'refunded' WHERE id = ?", orderId);
  } else {
    releaseReservation(orderId);
    q.run("UPDATE orders SET status = 'cancelled' WHERE id = ?", orderId);
  }
  logEvent('order.cancelled', { orderId, message: reason });
  return true;
}

/** Kedaluwarsakan order pending dan lepas reservasi voucher. */
export function expireStaleOrders() {
  const rows = q.all("SELECT id, package_id FROM orders WHERE status = 'pending' AND expires_at < ?", nowIso());
  for (const row of rows) {
    tx(() => {
      q.run("UPDATE orders SET status = 'expired' WHERE id = ? AND status = 'pending'", row.id);
      q.run(
        "UPDATE vouchers SET status = 'available', order_id = NULL, reserved_until = NULL WHERE order_id = ? AND status = 'reserved'",
        row.id,
      );
    });
    logEvent('order.expired', { orderId: row.id, message: 'Order kedaluwarsa, voucher dikembalikan ke stok' });
  }
  return rows.length;
}

/** Sinkronkan voucher terpakai dari daftar user hotspot yang online (mode API). */
export async function syncUsedVouchers() {
  if (config.mikrotik.mode !== 'api') return 0;
  const active = await mikrotik.activeUsers();
  let changed = 0;
  for (const a of active) {
    if (!a.user) continue;
    const res = q.run(
      "UPDATE vouchers SET status = 'used', used_at = COALESCE(used_at, ?) WHERE code = ? AND status = 'issued'",
      nowIso(),
      a.user,
    );
    changed += res.changes;
  }
  if (changed) logEvent('voucher.used', { message: `${changed} voucher terdeteksi dipakai` });
  return changed;
}

export function orderStats() {
  const today = new Date().toISOString().slice(0, 10);
  const paidToday = q.get(
    "SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS sum FROM orders WHERE status = 'paid' AND substr(paid_at,1,10) = ?",
    today,
  );
  const pending = q.get("SELECT COUNT(*) AS n FROM orders WHERE status = 'pending'");
  const totalPaid = q.get(
    "SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS sum FROM orders WHERE status = 'paid'",
  );
  const pool = q.get("SELECT COUNT(*) AS n FROM vouchers WHERE status = 'available'");
  const issued = q.get("SELECT COUNT(*) AS n FROM vouchers WHERE status = 'issued'");
  const used = q.get("SELECT COUNT(*) AS n FROM vouchers WHERE status = 'used'");
  return {
    today_orders: paidToday?.n ?? 0,
    today_revenue: paidToday?.sum ?? 0,
    pending_orders: pending?.n ?? 0,
    total_orders: totalPaid?.n ?? 0,
    total_revenue: totalPaid?.sum ?? 0,
    vouchers_available: pool?.n ?? 0,
    vouchers_issued: issued?.n ?? 0,
    vouchers_used: used?.n ?? 0,
    provider: providerInfo(),
    mikrotik_mode: config.mikrotik.mode,
  };
}
