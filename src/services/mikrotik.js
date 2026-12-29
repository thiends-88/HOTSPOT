// Integrasi MikroTik RouterOS (mode "api").
// Pada mode "pool" modul ini tidak dipakai — voucher diimpor manual sebagai skrip .rsc.
import { config } from '../config.js';
import { logEvent } from '../db.js';

let RouterOSAPI = null;

async function loadLib() {
  if (!RouterOSAPI) {
    const mod = await import('node-routeros');
    RouterOSAPI = mod.RouterOSAPI ?? mod.default?.RouterOSAPI;
    if (!RouterOSAPI) throw new Error('Modul node-routeros tidak memuat RouterOSAPI');
  }
  return RouterOSAPI;
}

/** Format durasi paket ke format RouterOS, mis. 1440 menit -> 1d */
export function rosDuration(minutes) {
  const m = Number(minutes) || 0;
  if (m <= 0) return null;
  if (m % 1440 === 0) return `${m / 1440}d`;
  if (m % 60 === 0) return `${m / 60}h`;
  return `${m}m`;
}

async function connect() {
  const Api = await loadLib();
  const conn = new Api({
    host: config.mikrotik.host,
    port: config.mikrotik.port,
    user: config.mikrotik.user,
    password: config.mikrotik.password,
    tls: config.mikrotik.tls ? {} : undefined,
    timeout: 8,
  });
  await conn.connect();
  return conn;
}

async function withClient(fn) {
  const conn = await connect();
  try {
    return await fn(conn);
  } finally {
    try { await conn.close(); } catch { /* ignore */ }
  }
}

export const mikrotik = {
  get enabled() {
    return config.mikrotik.mode === 'api';
  },

  /** Buat user hotspot dari kode voucher. */
  async createUser({ code, pkg, orderId }) {
    const profile = pkg?.mikrotik_profile || config.mikrotik.profile;
    const args = [`=name=${code}`, `=password=${code}`, `=profile=${profile}`, `=comment=order ${orderId}`];

    const uptime = rosDuration(pkg?.duration_minutes);
    if (uptime) args.push(`=limit-uptime=${uptime}`);
    if (pkg?.rate_limit) args.push(`=rate-limit=${pkg.rate_limit}`);
    if (pkg?.quota_mb) args.push(`=limit-bytes-total=${Math.round(pkg.quota_mb * 1024 * 1024)}`);

    const result = await withClient((conn) => conn.write('/ip/hotspot/user/add', args));
    logEvent('mikrotik.user.add', {
      orderId,
      message: `User hotspot ${code} dibuat (profil ${profile})`,
      data: result,
    });
    return result;
  },

  async removeUser(code) {
    const rows = await withClient((conn) => conn.write('/ip/hotspot/user/print', [`?name=${code}`]));
    const ids = (rows || []).map((r) => r['.id']).filter(Boolean);
    for (const id of ids) {
      await withClient((conn) => conn.write('/ip/hotspot/user/remove', [`=.id=${id}`]));
    }
    return ids.length;
  },

  /** Daftar user hotspot yang sedang online (untuk menandai voucher terpakai). */
  async activeUsers() {
    const rows = await withClient((conn) => conn.write('/ip/hotspot/active/print'));
    return (rows || []).map((r) => ({ user: r.user, address: r.address, uptime: r.uptime, mac: r['mac-address'] }));
  },

  /** Cek koneksi + info router. */
  async testConnection() {
    const identity = await withClient((conn) => conn.write('/system/identity/print'));
    const resource = await withClient((conn) => conn.write('/system/resource/print'));
    return {
      ok: true,
      identity: identity?.[0]?.name ?? null,
      version: resource?.[0]?.version ?? null,
      uptime: resource?.[0]?.uptime ?? null,
      host: `${config.mikrotik.host}:${config.mikrotik.port}`,
    };
  },
};
