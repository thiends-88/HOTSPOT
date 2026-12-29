// Pembuatan & pengelolaan kode voucher.
import crypto from 'node:crypto';
import { q, tx, nowIso, logEvent } from '../db.js';
import { config } from '../config.js';

// Hindari karakter yang mudah tertukar: 0/O, 1/I/L, 5/S, 2/Z, B/8.
const ALPHABET = 'ACDEFGHJKMNPQRTUVWXY34679';

/** Kode voucher 8 karakter, ditampilkan berkelompok: ABCD-EFGH */
export function generateCode(length = 8) {
  if (length % 2 !== 0) throw new Error('Panjang kode harus genap');
  let raw = '';
  for (let i = 0; i < length; i++) raw += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return raw;
}

/** Durasi dalam format RouterOS: 60m -> 1h, 1440m -> 1d */
function rosDuration(minutes) {
  const m = Number(minutes) || 0;
  if (m <= 0) return null;
  if (m % 1440 === 0) return `${m / 1440}d`;
  if (m % 60 === 0) return `${m / 60}h`;
  return `${m}m`;
}

export const formatCode = (raw) => raw.replace(/(.{4})(?=.)/g, '$1-');
export const normalizeCode = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function uniqueCodeInDb(length = 8) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const code = generateCode(length);
    const exists = q.get('SELECT 1 FROM vouchers WHERE code = ?', code);
    if (!exists) return code;
  }
  // Nyaris tidak mungkin; pakai kode lebih panjang.
  return crypto.randomBytes(8).toString('hex').toUpperCase().slice(0, 12);
}

export function getPackage(packageId) {
  return q.get('SELECT * FROM packages WHERE id = ?', packageId);
}

export function listPackages({ onlyActive = true } = {}) {
  const sql = onlyActive
    ? 'SELECT * FROM packages WHERE active = 1 ORDER BY sort ASC, price ASC'
    : 'SELECT * FROM packages ORDER BY sort ASC, price ASC';
  return q.all(sql);
}

export function stockFor(packageId) {
  const row = q.get(
    "SELECT COUNT(*) AS n FROM vouchers WHERE package_id = ? AND status = 'available'",
    packageId,
  );
  return row?.n ?? 0;
}

export function createVouchers(packageId, count, { batch = null, note = null } = {}) {
  const pkg = getPackage(packageId);
  if (!pkg) throw new Error('Paket tidak ditemukan');
  const n = Math.min(Math.max(Number(count) || 0, 1), 2000);
  const label = batch || `batch-${new Date().toISOString().slice(0, 10)}`;
  const codes = [];

  tx(() => {
    for (let i = 0; i < n; i++) {
      const code = uniqueCodeInDb(8);
      q.run(
        `INSERT INTO vouchers (code, package_id, status, batch, note, created_at)
         VALUES (?, ?, 'available', ?, ?, ?)`,
        code,
        packageId,
        label,
        note,
        nowIso(),
      );
      codes.push(code);
    }
  });

  logEvent('voucher.batch', { message: `${n} voucher dibuat untuk paket ${pkg.name}`, data: { packageId, batch: label } });
  return codes;
}

/**
 * Ambil satu voucher dari kolam (status available) lalu kunci untuk order.
 * Mengembalikan null bila stok habis. Aman dari race condition karena
 * dijalankan di dalam transaksi IMMEDIATE.
 */
export function reserveVoucher(packageId, orderId, reservedUntil) {
  return tx(() => {
    const v = q.get(
      "SELECT * FROM vouchers WHERE package_id = ? AND status = 'available' ORDER BY id ASC LIMIT 1",
      packageId,
    );
    if (!v) return null;
    q.run(
      "UPDATE vouchers SET status = 'reserved', order_id = ?, reserved_until = ? WHERE id = ?",
      orderId,
      reservedUntil,
      v.id,
    );
    return { ...v, status: 'reserved', order_id: orderId };
  });
}

export function releaseReservation(orderId) {
  q.run(
    "UPDATE vouchers SET status = 'available', order_id = NULL, reserved_until = NULL WHERE order_id = ? AND status = 'reserved'",
    orderId,
  );
}

/** Kembalikan voucher yang sudah terbit ke kolam (mis. order dibatalkan admin). */
export function reclaimIssued(orderId) {
  const v = q.get("SELECT * FROM vouchers WHERE order_id = ? AND status IN ('reserved','issued')", orderId);
  if (!v) return null;
  q.run(
    "UPDATE vouchers SET status = 'available', order_id = NULL, reserved_until = NULL, issued_at = NULL, mikrotik_synced = 0 WHERE id = ?",
    v.id,
  );
  return v;
}

export function markIssued(orderId, { mikrotikSynced = 0 } = {}) {
  const v = q.get("SELECT * FROM vouchers WHERE order_id = ? AND status IN ('reserved','issued')", orderId);
  if (!v) return null;
  q.run(
    `UPDATE vouchers SET status = 'issued', issued_at = COALESCE(issued_at, ?), mikrotik_synced = ?
     WHERE id = ?`,
    nowIso(),
    mikrotikSynced ? 1 : v.mikrotik_synced,
    v.id,
  );
  return { ...v, status: 'issued' };
}

export function findByCode(code) {
  return q.get('SELECT * FROM vouchers WHERE code = ?', normalizeCode(code));
}

export function maskCode(code) {
  const c = normalizeCode(code);
  if (c.length < 6) return '••••';
  return `${c.slice(0, 2)}••••${c.slice(-2)}`;
}

/** Skrip RouterOS (.rsc) untuk menambahkan semua voucher ke hotspot. */
export function buildRouterScript(voucherList) {
  const lines = [
    '# Skrip voucher otomatis — tempel di Terminal RouterOS',
    '# Dibuat: ' + new Date().toISOString(),
    '/ip hotspot user',
  ];
  for (const v of voucherList) {
    const pkg = getPackage(v.package_id);
    if (!pkg) continue;
    const profile = pkg.mikrotik_profile || config.mikrotik.profile;
    const parts = [
      `add name="${v.code}" password="${v.code}" profile="${profile}"`,
      `comment="order ${v.order_id || '-'}"`,
    ];
    if (pkg.rate_limit) parts.push(`rate-limit=${pkg.rate_limit}`);
    if (pkg.quota_mb) parts.push(`limit-bytes-total=${pkg.quota_mb * 1024 * 1024}`);
    else if (pkg.duration_minutes) parts.push(`limit-uptime=${rosDuration(pkg.duration_minutes)}`);
    lines.push(parts.join(' '));
  }
  return lines.join('\n') + '\n';
}

export function csvEscape(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildCsv(voucherList) {
  const rows = [['kode', 'paket', 'harga', 'durasi_menit', 'kuota_mb', 'profil_mikrotik', 'status', 'order_id', 'dibuat']];
  for (const v of voucherList) {
    const pkg = getPackage(v.package_id);
    rows.push([
      v.code,
      pkg?.name ?? '',
      pkg?.price ?? '',
      pkg?.duration_minutes ?? '',
      pkg?.quota_mb ?? '',
      pkg?.mikrotik_profile || config.mikrotik.profile,
      v.status,
      v.order_id ?? '',
      v.created_at,
    ]);
  }
  return rows.map((r) => r.map(csvEscape).join(',')).join('\n');
}
