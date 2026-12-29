import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

export const db = new DatabaseSync(config.dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS packages (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  name              TEXT    NOT NULL,
  description       TEXT,
  price             INTEGER NOT NULL,
  duration_minutes  INTEGER NOT NULL,
  rate_limit        TEXT,
  quota_mb          INTEGER,
  mikrotik_profile  TEXT,
  active            INTEGER NOT NULL DEFAULT 1,
  popular           INTEGER NOT NULL DEFAULT 0,
  sort              INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS vouchers (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  code            TEXT    NOT NULL UNIQUE,
  package_id      INTEGER NOT NULL REFERENCES packages(id),
  status          TEXT    NOT NULL DEFAULT 'available',
  batch           TEXT,
  order_id        TEXT,
  reserved_until  TEXT,
  issued_at       TEXT,
  used_at         TEXT,
  mikrotik_synced INTEGER NOT NULL DEFAULT 0,
  note            TEXT,
  created_at      TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vouchers_pool ON vouchers(package_id, status);
CREATE INDEX IF NOT EXISTS idx_vouchers_order ON vouchers(order_id);

CREATE TABLE IF NOT EXISTS orders (
  id            TEXT    PRIMARY KEY,
  package_id    INTEGER NOT NULL,
  package_name  TEXT    NOT NULL,
  amount        INTEGER NOT NULL,
  unique_code   INTEGER NOT NULL DEFAULT 0,
  total         INTEGER NOT NULL,
  status        TEXT    NOT NULL DEFAULT 'pending',
  provider      TEXT    NOT NULL,
  provider_ref  TEXT,
  qr_string     TEXT,
  qr_image_url  TEXT,
  pay_url       TEXT,
  expires_at    TEXT    NOT NULL,
  paid_at       TEXT,
  voucher_code  TEXT,
  secret        TEXT    NOT NULL,
  client_ip     TEXT,
  client_mac    TEXT,
  phone         TEXT,
  user_agent    TEXT,
  raw           TEXT,
  created_at    TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS events (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  at       TEXT NOT NULL,
  type     TEXT NOT NULL,
  order_id TEXT,
  message  TEXT,
  data     TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_order ON events(order_id);
`);

const cache = new Map();
function stmt(sql) {
  let s = cache.get(sql);
  if (!s) {
    s = db.prepare(sql);
    cache.set(sql, s);
  }
  return s;
}

export const q = {
  all: (sql, ...params) => stmt(sql).all(...params),
  get: (sql, ...params) => stmt(sql).get(...params),
  run: (sql, ...params) => stmt(sql).run(...params),
};

/** Jalankan beberapa operasi dalam satu transaksi. */
export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

export const nowIso = () => new Date().toISOString();
export const isoPlusMinutes = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();

export function logEvent(type, { orderId = null, message = '', data = null } = {}) {
  q.run(
    'INSERT INTO events (at, type, order_id, message, data) VALUES (?, ?, ?, ?, ?)',
    nowIso(),
    type,
    orderId,
    message,
    data ? JSON.stringify(data).slice(0, 8000) : null,
  );
}

// ---------------- settings ----------------
const DEFAULT_SETTINGS = {
  site_name: config.siteName,
  wifi_name: 'Hotspot WiFi',
  headline: 'Internet cepat, bayar pakai QRIS',
  subheadline: 'Pilih paket, scan QRIS, kode voucher langsung terbit. Tanpa daftar, tanpa antre.',
  support_whatsapp: '',
  hotspot_login_url: config.mikrotik.loginUrl,
  payment_note: '',
  footer_note: 'Voucher berlaku sesuai paket. Simpan kode Anda.',
};

export function getSettings() {
  const rows = q.all('SELECT key, value FROM settings');
  const out = { ...DEFAULT_SETTINGS };
  for (const r of rows) if (r.value !== null && r.value !== '') out[r.key] = r.value;
  return out;
}

export function getSetting(key) {
  const row = q.get('SELECT value FROM settings WHERE key = ?', key);
  if (row && row.value !== null && row.value !== '') return row.value;
  return DEFAULT_SETTINGS[key] ?? null;
}

export function setSettings(patch) {
  for (const [key, value] of Object.entries(patch)) {
    q.run(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      key,
      value === null || value === undefined ? null : String(value),
    );
  }
}
