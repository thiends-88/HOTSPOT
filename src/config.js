import path from 'node:path';
import { loadEnv } from './env.js';

loadEnv();

const str = (v, d = '') => (v === undefined || v === null ? d : String(v).trim());
const num = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
const bool = (v, d = false) => {
  if (v === undefined || v === '') return d;
  return /^(1|true|yes|on)$/i.test(String(v));
};

const provider = str(process.env.PAYMENT_PROVIDER, 'mock').toLowerCase();
const mikrotikMode = str(process.env.MIKROTIK_MODE, 'pool').toLowerCase();

export const config = {
  port: num(process.env.PORT, 8080),
  publicUrl: str(process.env.PUBLIC_URL).replace(/\/+$/, ''),
  dbPath: path.resolve(process.cwd(), str(process.env.DB_PATH, 'data/app.db')),
  adminPassword: str(process.env.ADMIN_PASSWORD, 'admin123'),
  sessionSecret: str(process.env.SESSION_SECRET),
  siteName: str(process.env.SITE_NAME, 'Hotspot WiFi'),
  isProduction: str(process.env.NODE_ENV) === 'production',

  payment: {
    provider: ['mock', 'static_qris', 'midtrans', 'tripay'].includes(provider) ? provider : 'mock',
    timeoutMinutes: Math.max(3, num(process.env.PAYMENT_TIMEOUT_MINUTES, 15)),
    midtrans: {
      serverKey: str(process.env.MIDTRANS_SERVER_KEY),
      isProduction: bool(process.env.MIDTRANS_IS_PRODUCTION, false),
      acquirer: str(process.env.MIDTRANS_QRIS_ACQUIRER, 'gopay'),
    },
    tripay: {
      apiKey: str(process.env.TRIPAY_API_KEY),
      privateKey: str(process.env.TRIPAY_PRIVATE_KEY),
      merchantCode: str(process.env.TRIPAY_MERCHANT_CODE),
      isProduction: bool(process.env.TRIPAY_IS_PRODUCTION, false),
    },
    staticQris: {
      payload: str(process.env.QRIS_STATIC_PAYLOAD),
      merchantName: str(process.env.QRIS_STATIC_MERCHANT_NAME, 'WiFi Hotspot'),
    },
  },

  mikrotik: {
    mode: ['pool', 'api'].includes(mikrotikMode) ? mikrotikMode : 'pool',
    host: str(process.env.MIKROTIK_HOST, '192.168.88.1'),
    port: num(process.env.MIKROTIK_PORT, 8728),
    user: str(process.env.MIKROTIK_USER, 'admin'),
    password: str(process.env.MIKROTIK_PASSWORD),
    profile: str(process.env.MIKROTIK_HOTSPOT_PROFILE, 'default'),
    tls: bool(process.env.MIKROTIK_TLS, false),
    loginUrl: str(process.env.HOTSPOT_LOGIN_URL, 'http://192.168.88.1/login'),
  },
};

export const paymentProviderLabel = {
  mock: 'Simulasi (mode uji coba)',
  static_qris: 'QRIS Statis',
  midtrans: 'QRIS · Midtrans',
  tripay: 'QRIS · Tripay',
}[config.payment.provider];

/** Peringatan konfigurasi yang perlu ditampilkan ke admin. */
export function configWarnings() {
  const warn = [];
  if (config.adminPassword === 'admin123') warn.push('Kata sandi admin masih default (admin123). Ganti ADMIN_PASSWORD.');
  if (!config.sessionSecret) warn.push('SESSION_SECRET kosong — memakai turunan ADMIN_PASSWORD. Sebaiknya isi string acak.');
  if (config.payment.provider === 'midtrans' && !config.payment.midtrans.serverKey) warn.push('PAYMENT_PROVIDER=midtrans tetapi MIDTRANS_SERVER_KEY kosong.');
  if (config.payment.provider === 'tripay' && !(config.payment.tripay.apiKey && config.payment.tripay.privateKey && config.payment.tripay.merchantCode))
    warn.push('PAYMENT_PROVIDER=tripay tetapi kredensial Tripay belum lengkap.');
  if (config.payment.provider === 'static_qris' && !config.payment.staticQris.payload) warn.push('PAYMENT_PROVIDER=static_qris tetapi QRIS_STATIC_PAYLOAD kosong.');
  if (config.mikrotik.mode === 'api' && !config.mikrotik.host) warn.push('MIKROTIK_MODE=api tetapi MIKROTIK_HOST kosong.');
  return warn;
}
