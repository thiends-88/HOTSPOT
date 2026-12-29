import { q, nowIso, getSettings } from '../db.js';
import { config } from '../config.js';
import { createVouchers } from './vouchers.js';

const DEFAULT_PACKAGES = [
  { name: '1 Jam', description: 'Cocok untuk cek pesan & media sosial', price: 2000, duration_minutes: 60, rate_limit: '2M/2M', sort: 1 },
  { name: '3 Jam', description: 'Nonton video ringan dan browsing', price: 5000, duration_minutes: 180, rate_limit: '3M/3M', sort: 2, popular: 1 },
  { name: '6 Jam', description: 'Kerja online setengah hari', price: 8000, duration_minutes: 360, rate_limit: '5M/5M', sort: 3 },
  { name: '1 Hari', description: 'Akses penuh 24 jam', price: 10000, duration_minutes: 1440, rate_limit: '5M/5M', sort: 4 },
  { name: '7 Hari', description: 'Hemat untuk pemakaian seminggu', price: 35000, duration_minutes: 10080, rate_limit: '5M/5M', sort: 5 },
  { name: '1 Bulan', description: 'Paket langganan 30 hari', price: 100000, duration_minutes: 43200, rate_limit: '10M/10M', sort: 6 },
];

export function seed() {
  const count = q.get('SELECT COUNT(*) AS n FROM packages');
  if (!count?.n) {
    for (const p of DEFAULT_PACKAGES) {
      q.run(
        `INSERT INTO packages (name, description, price, duration_minutes, rate_limit, quota_mb,
                               mikrotik_profile, active, popular, sort, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        p.name,
        p.description,
        p.price,
        p.duration_minutes,
        p.rate_limit,
        null,
        config.mikrotik.profile,
        p.popular ? 1 : 0,
        p.sort,
        nowIso(),
      );
    }
    console.log('[seed] paket default dibuat');
  }

  // Stok awal agar alur bisa langsung diuji. Admin bisa menambah/mengurangi sendiri.
  const vouchers = q.get('SELECT COUNT(*) AS n FROM vouchers');
  if (!vouchers?.n && config.mikrotik.mode === 'pool') {
    const packages = q.all('SELECT id FROM packages WHERE active = 1');
    for (const p of packages) createVouchers(p.id, 10, { batch: 'stok-awal', note: 'seed' });
    console.log(`[seed] ${packages.length * 10} voucher stok awal dibuat`);
  }

  // Pastikan pengaturan dasar terisi.
  getSettings();
}
