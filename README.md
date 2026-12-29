# Hotspot QRIS — Captive Portal + Voucher Otomatis

Sistem hotspot WiFi dengan **pembayaran QRIS** dan **kode voucher otomatis**. Pelanggan
yang terhubung ke WiFi diarahkan ke halaman portal, memilih paket, membayar dengan QRIS,
lalu langsung menerima kode voucher yang bisa dipakai login ke hotspot.

Cocok untuk: hotspot kos-kosan, kafe, warung, RT/RW net, sekolah, dan ISP kecil.
Berjalan di satu server kecil (mini PC, Raspberry Pi, laptop bekas, atau VPS) dan
terhubung ke router MikroTik.

```
 Pelanggan                Server Portal (aplikasi ini)              Router
 ─────────                ─────────────────────────────            ──────
 HP/laptop  ── WiFi ──►   MikroTik arahkan ke portal
                          ┌──────────────────────────┐
                          │ 1. pilih paket           │
                          │ 2. minta QRIS ke gateway │──► Midtrans / Tripay
                          │ 3. terima webhook lunas  │◄──  / QRIS statis
                          │ 4. terbitkan voucher     │
                          └──────────┬───────────────┘
                                     │ buat user hotspot (API)
                                     ▼
                          login dengan kode voucher ──► Internet
```

---

## Daftar isi

1. [Fitur](#fitur)
2. [Alur pelanggan](#alur-pelanggan)
3. [Coba dulu (mode demo)](#coba-dulu-mode-demo)
4. [Konfigurasi](#konfigurasi)
5. [Mode pembayaran](#mode-pembayaran)
6. [Mode MikroTik](#mode-mikrotik)
7. [Pasang di produksi](#pasang-di-produksi)
8. [Keamanan](#keamanan)
9. [Dokumentasi lain](#dokumentasi-lain)
10. [Struktur proyek](#struktur-proyek)

---

## Fitur

| Fitur | Keterangan |
|---|---|
| Captive portal mobile-first | Halaman beli voucher tanpa aset eksternal — tetap tampil walau internet pelanggan belum terbuka |
| QRIS otomatis | Midtrans, Tripay, atau QRIS statis milik sendiri (verifikasi manual) |
| Voucher otomatis | Kode 8 karakter (ABCD-EFGH) terbit begitu pembayaran lunas |
| Stok voucher | Voucher dikunci saat pesanan dibuat, dikembalikan otomatis bila kedaluwarsa |
| Login otomatis | Tombol yang langsung memasukkan username & password ke halaman login hotspot |
| Integrasi MikroTik | Mode **pool** (impor `.rsc`, tanpa API) atau mode **API** (buat user otomatis) |
| Dashboard admin | Ringkasan pendapatan, paket, stok voucher, transaksi, log, pengaturan teks portal |
| Tanpa login pelanggan | Cukup bayar → dapat kode. Tidak ada data pribadi yang disimpan selain nomor HP opsional |
| Idempoten & aman | Verifikasi signature webhook, token pesanan, rate limit **per perangkat (MAC)**, kedaluwarsa ganda tidak menerbitkan voucher dobel |

---

## Alur pelanggan

1. Pelanggan menyambung ke WiFi. Router menampilkan halaman login, lalu mengalihkan ke portal.
2. Pelanggan memilih paket (mis. **3 Jam — Rp5.000**).
3. Portal membuat pesanan dan menampilkan **QRIS** beserta hitungan waktu 15 menit.
4. Pelanggan scan & bayar dengan e-wallet / m-banking.
5. Gateway mengirim webhook → server memverifikasi → menerbitkan voucher dari stok.
6. Portal menampilkan **kode voucher**, tombol **Login Otomatis**, dan panduan singkat.
7. Pelanggan login; masa aktif berjalan sesuai paket.

Bila pelanggan menutup halaman sebelum kode muncul, pesanan terakhir tetap bisa dibuka
kembali dari banner di portal (tersimpan di browser). Admin juga dapat melihat kode voucher
di menu **Transaksi**.

---

## Coba dulu (mode demo)

> Baru pertama kali? Ikuti **[docs/MULAI_DARI_NOL.md](docs/MULAI_DARI_NOL.md)** untuk pemasangan
> bertahap: server portal → router MikroTik → stok voucher → pembayaran.

Prasyarat: **Node.js 22.13+ (disarankan 22 LTS terbaru atau 24)** (memakai modul `node:sqlite` bawaan, tanpa kompilasi native).

```bash
cp .env.example .env     # default: PAYMENT_PROVIDER=mock, MIKROTIK_MODE=pool
npm install
npm start
```

Buka `http://localhost:8080` (portal) dan `http://localhost:8080/admin` (sandi awal `admin123`).

Pada mode demo:

- QR yang muncul adalah QRIS simulasi.
- Tekan **Simulasikan pembayaran** → voucher langsung terbit.
- 60 voucher contoh (10 per paket) sudah disiapkan otomatis.

Jalankan pengujian otomatis:

```bash
npm test
```

Cek payload QRIS statis (untuk mode `static_qris`):

```bash
npm run qris:check -- "00020101021126..."
```

---

## Konfigurasi

Semua pengaturan ada di `.env` (lihat `.env.example`). Yang paling penting:

| Variabel | Fungsi |
|---|---|
| `PUBLIC_URL` | Alamat portal yang bisa diakses pelanggan, mis. `http://192.168.88.10:8080` |
| `ADMIN_PASSWORD` | Sandi dashboard admin — **wajib diganti** |
| `SESSION_SECRET` | String acak untuk cookie admin |
| `PAYMENT_PROVIDER` | `mock` \| `static_qris` \| `midtrans` \| `tripay` |
| `PAYMENT_TIMEOUT_MINUTES` | Batas waktu bayar (default 15 menit) |
| `MIKROTIK_MODE` | `pool` (impor manual) \| `api` (otomatis lewat RouterOS API) |
| `HOTSPOT_LOGIN_URL` | Alamat login router, mis. `http://192.168.88.1/login` — dipakai tombol Login Otomatis |
| `QRIS_STATIC_PAYLOAD` | Isi QR QRIS statis Anda (hanya untuk mode `static_qris`) |

Teks portal (nama, sapaan, WhatsApp bantuan, catatan footer) diubah dari
**Dashboard → Pengaturan**, tanpa restart.

---

## Mode pembayaran

| Mode | Otomatis? | Kebutuhan | Cocok untuk |
|---|---|---|---|
| `mock` | Ya (simulasi) | — | Uji coba & demo |
| `static_qris` | Tidak, verifikasi manual | Gambar QRIS merchant Anda | Pemula, tanpa akun gateway, volume kecil |
| `midtrans` | Ya | Akun Midtrans + QRIS aktif | Skala menengah/besar, rekonsiliasi otomatis |
| `tripay` | Ya | Akun Tripay + channel QRIS | Alternatif gateway lokal |

Detail langkah pendaftaran, uji sandbox, dan pengaturan webhook: **[docs/PEMBAYARAN.md](docs/PEMBAYARAN.md)**.

> **Penting untuk mode pembayaran otomatis:** server portal harus bisa diakses dari internet
> (menerima webhook). Kalau portal hanya di LAN, gunakan QRIS statis dengan verifikasi manual,
> atau buka akses lewat tunnel/port forwarding + HTTPS.

---

## Mode MikroTik

**Mode pool (disarankan untuk pemula, tanpa API):**

1. Dashboard → **Voucher** → **+ Buat voucher** (mis. 50 buah untuk paket 3 Jam).
2. **Ekspor .rsc** → tempel isinya di Terminal RouterOS. Semua user hotspot langsung dibuat.
3. Pelanggan membeli → sistem menampilkan satu kode dari stok yang sudah diimpor.

Tidak perlu membuka API router, tidak ada kredensial router di server.

**Mode API (voucher dibuat saat pembayaran):**

1. Aktifkan layanan API router dan buat user khusus (lihat panduan).
2. Isi `.env`: `MIKROTIK_MODE=api`, `MIKROTIK_HOST`, `MIKROTIK_USER`, `MIKROTIK_PASSWORD`.
3. Uji dari **Pengaturan → Uji koneksi router**.

Panduan lengkap konfigurasi router, walled garden, dan redirect halaman login:
**[docs/MIKROTIK.md](docs/MIKROTIK.md)**.

---

## Pasang di produksi

### Opsi A — systemd (mini PC / Raspberry Pi / VPS)

```bash
sudo mkdir -p /opt/hotspot-qris && sudo chown $USER /opt/hotspot-qris
git clone <repo> /opt/hotspot-qris && cd /opt/hotspot-qris
cp .env.example .env && nano .env      # isi kredensial
npm ci --omit=dev
sudo cp deploy/hotspot-qris.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now hotspot-qris
```

### Opsi B — Docker

```bash
cp .env.example .env                   # isi dulu
docker compose up -d --build
```

Data tersimpan di volume `./data` (`app.db`). Backup = salin folder itu.

### HTTPS (wajib untuk mode pembayaran otomatis)

Gunakan reverse proxy Nginx + sertifikat Let's Encrypt. Contoh konfigurasi ada di
`deploy/nginx.conf`. Setelah HTTPS aktif, isi `PUBLIC_URL=https://portal.domainanda.id`
dan `NODE_ENV=production` agar cookie admin memakai atribut `Secure`.

---

## Keamanan

- Ganti `ADMIN_PASSWORD` dan isi `SESSION_SECRET` acak (`openssl rand -hex 32`).
- Webhook Midtrans/Tripay sudah diverifikasi tanda tangannya — jangan menonaktifkan.
- Token pesanan (32+ karakter) wajib ada untuk melihat QR dan kode voucher.
- Rate limit: pembuatan pesanan dan login admin dibatasi per IP.
- Mode API: buat user RouterOS khusus dengan policy minimal (`api,read,write`) dan
  batasi alamat sumbernya; idealnya aktifkan `api-ssl`.
- Jangan menaruh `.env` di repositori (sudah masuk `.gitignore`).
- Backup rutin `data/app.db` (lihat docs/OPERASIONAL.md).

---

## Dokumentasi lain

- **[docs/PASANG_RB941_JARINGAN_KANTOR.md](docs/PASANG_RB941_JARINGAN_KANTOR.md)** — portal di **jaringan kantor** (LXC `172.23.0.133`), router tetap membuat hotspot `192.168.88.0/24` untuk pelanggan.
- **[docs/PASANG_RB941_PROXMOX.md](docs/PASANG_RB941_PROXMOX.md)** — panduan khusus MikroTik hAP lite RB941 + server portal di Proxmox (LXC/VM) dengan portal di dalam jaringan hotspot.
- **[docs/MULAI_DARI_NOL.md](docs/MULAI_DARI_NOL.md)** — panduan pemula: dari perangkat kosong sampai pelanggan bisa membeli voucher (termasuk rekomendasi QRIS statis vs Midtrans).
- **[deploy/mikrotik/](deploy/mikrotik/)** — skrip router siap tempel (`hap-lite-rb941-kantor.rsc`, `hap-lite-rb941.rsc`, `setup-hotspot.rsc`) dan pengalih portal (`login-kantor.html`, `login.html`).
- **[deploy/proxmox/](deploy/proxmox/)** — `create-lxc.sh` (buat LXC + pasang aplikasi sekali jalan) dan `provision.sh`.
- **[docs/MIKROTIK.md](docs/MIKROTIK.md)** — topologi, perintah RouterOS, walled garden, redirect login, mode pool vs API, troubleshooting.
- **[docs/PEMBAYARAN.md](docs/PEMBAYARAN.md)** — Midtrans, Tripay, QRIS statis, uji sandbox, cara verifikasi manual.
- **[docs/OPERASIONAL.md](docs/OPERASIONAL.md)** — rutinitas harian, stok habis, refund, laporan, backup, FAQ.

---

## Struktur proyek

```
public/                  Portal pelanggan & dashboard admin (HTML/CSS/JS tanpa build)
  index.html             Captive portal
  admin.html             Dashboard admin
  assets/style.css       Tampilan portal
  assets/app.js          Logika pembelian & polling status
  assets/admin.*         Dashboard
src/
  server.js              Express + pekerjaan latar (kedaluwarsa, sinkron voucher)
  config.js, env.js      Konfigurasi & pemuat .env
  db.js                  Skema SQLite + helper (node:sqlite)
  lib/qris.js            EMVCo QRIS: parse, buat QR dinamis, CRC16
  lib/qr.js, ratelimit.js
  services/orders.js     Alur pesanan → pembayaran → voucher
  services/vouchers.js   Stok, generator kode, ekspor CSV/.rsc
  services/mikrotik.js   RouterOS API (mode api)
  services/payments/     Adapter mock, static_qris, midtrans, tripay
  routes/portal.js       API publik
  routes/webhook.js      Callback payment gateway
  routes/admin.js        API admin (sesi cookie + HMAC)
test/                    Unit test QRIS + uji end-to-end alur pembelian
deploy/                  systemd, nginx, docker, skrip MikroTik (setup-hotspot.rsc, login.html)
```

Lisensi: MIT. Silakan modifikasi sesuai kebutuhan.
