# Panduan Operasional Harian

## Rutinitas yang disarankan

| Waktu | Tindakan |
|---|---|
| Pagi | Buka **Ringkasan**: cek pendapatan, order menunggu, sisa voucher |
| Saat ada pembayaran statis | **Transaksi** → cocokkan nominal → **Setujui** |
| Sore | Cek **Log** untuk `mikrotik.error`, `order.voucher_pending`, atau login gagal |
| Saat stok < 10 | **Voucher** → Buat → Ekspor `.rsc` → tempel di RouterOS |
| Mingguan | Backup `data/app.db`, cek paket & harga masih sesuai |
| Bulanan | Ganti `ADMIN_PASSWORD`, tinjau log, perbarui Node.js |

---

## Menambah stok voucher (mode pool)

1. **Voucher → + Buat voucher**: pilih paket, isi jumlah (1–2000), beri label batch
   (mis. `des-2026`).
2. **Ekspor .rsc** dengan filter status **Tersedia**, paket yang sama.
3. Winbox → **Terminal** → tempel seluruh isi file → Enter.
4. Verifikasi: `/ip hotspot user print count-only` bertambah sesuai jumlah batch.

Setelah diimpor, stok portal bisa langsung dijual. Tidak perlu restart.

## Menangani pembayaran statis

Pesanan dengan kode unik (3 digit terakhir) tampil di **Transaksi**. Cocokkan dengan
mutasi masuk, lalu **Setujui**. Voucher langsung muncul di perangkat pelanggan.

Bila telanjur kedaluwarsa (lewat 15 menit) tetapi dana sudah masuk:

- Buka pesanan → **Setujui**. Sistem otomatis mengambil voucher baru dari stok.
- Bila stok habis, pesan *"Stok voucher habis"* muncul — tambah stok, lalu setujui ulang.

## Membatalkan / refund

**Transaksi → Batalkan**:

- Status `pending` → dibatalkan, voucher kembali ke stok.
- Status `paid` → voucher di-`void` (dan dihapus dari router pada mode API), order
  berstatus `refunded`. Lakukan pengembalian dana secara manual lewat gateway/bank.

## Status voucher

| Status | Arti |
|---|---|
| **Tersedia** | Stok siap dijual |
| **Dipesan** | Terkunci oleh pesanan yang belum dibayar (otomatis dilepas bila kedaluwarsa) |
| **Terbit** | Sudah dibayar & ditampilkan ke pelanggan |
| **Terpakai** | Sudah dipakai login (mode API: otomatis dari daftar user online; mode pool: tandai manual bila perlu) |
| **Void** | Dicabut / tidak berlaku |

Mode pool: karena server tidak memantau router, status "terpakai" hanya informatif —
tekan **Tandai terpakai** bila ingin merapikan data. Yang menentukan akses tetap router.

## Mengubah harga atau paket

**Paket → Ubah**. Perubahan hanya memengaruhi pesanan baru; pesanan dan voucher lama
tetap memakai harga saat pembelian. Paket dengan riwayat voucher tidak dihapus, hanya
dinonaktifkan.

## Melaporkan pendapatan

- **Ringkasan** menampilkan pendapatan hari ini, total, dan grafik 7 hari.
- Untuk laporan lebih rinci, ekspor data langsung dari SQLite:

```bash
sqlite3 data/app.db "SELECT substr(paid_at,1,10) hari, COUNT(*) transaksi, SUM(total) pendapatan
                     FROM orders WHERE status='paid' GROUP BY hari ORDER BY hari DESC;"
```

---

## Backup & pemulihan

```bash
# Backup harian (tambahkan ke crontab: 0 2 * * *)
mkdir -p /var/backups/hotspot
sqlite3 /opt/hotspot-qris/data/app.db ".backup '/var/backups/hotspot/app-$(date +%F).db'"
find /var/backups/hotspot -name 'app-*.db' -mtime +30 -delete
```

Pemulihan: hentikan layanan, ganti `data/app.db` dengan file backup, jalankan lagi.

Jangan menyalin `app.db` saat server menulis tanpa `.backup` — file WAL bisa tidak
konsisten.

---

## Ganti sandi admin

1. Ubah `ADMIN_PASSWORD` di `.env` (dan isi `SESSION_SECRET` acak).
2. `sudo systemctl restart hotspot-qris`
3. Login ulang. Semua sesi lama otomatis tidak berlaku (cookie ditandatangani dengan
   secret baru).

## Menyesuaikan tampilan portal

**Pengaturan** mengubah:

- Nama situs & nama WiFi (tampil di header)
- Judul & subjudul hero
- Nomor WhatsApp bantuan (muncul di header & footer)
- URL login hotspot (tombol **Login Otomatis**)
- Catatan pembayaran & footer

Perubahan langsung terlihat tanpa restart (portal mengambil data saat dibuka).

---

## Update aplikasi di server (setelah ada perubahan tampilan)

Perubahan tampilan portal tidak berlaku sampai server mengambil versi baru. Dari LXC
`172.23.0.133`:

```bash
# 1. Ambil versi terbaru
sudo -u hotspot git -C /opt/hotspot-qris pull

# 2. Muat ulang layanan (hanya perlu bila berkas di src/ berubah)
sudo systemctl restart hotspot-qris

# 3. Pastikan hidup dan sehat
systemctl is-active hotspot-qris
curl -s http://127.0.0.1:8080/healthz
```

Kalau `git pull` ditolak karena izin, sekali saja: `sudo chown -R hotspot:hotspot /opt/hotspot-qris`.

**Wajib hard refresh** di browser pelanggan/perangkat uji (`Ctrl+Shift+R`), karena
berkas CSS/gambar disimpan di cache. Versi aset juga dinaikkan setiap kali tampilan
berubah (`style.css?v=…`, `hero-*.png?v=…`), jadi pelanggan yang membuka portal baru
langsung mendapat versi terbaru.

Data tidak hilang: `data/app.db` (paket, voucher, transaksi) tidak tersentuh oleh
`git pull` — folder `data/` masuk `.gitignore`.

### Bila memakai Docker

```bash
cd /opt/hotspot-qris
git pull
docker compose up -d --build
```

---

## Ganti halaman login di MikroTik (`login.html`)

Router menyajikan halaman `login.html` miliknya sendiri. Berkas itulah yang harus
mengarahkan pelanggan ke portal. Versi terbaru ada di
[`deploy/mikrotik/login.html`](../deploy/mikrotik/login.html) dan sudah menunjuk ke
`http://172.23.0.133:8080`.

Cara paling aman (hindari copy-paste yang bisa merusak isi berkas):

1. Unduh `deploy/mikrotik/login.html` dari repo ke komputer Anda.
2. Winbox → **Files** → masuk folder **hotspot**.
3. Klik kanan `login.html` lama → **Rename** → `login.html.bak` (cadangan).
4. Seret (drag & drop) berkas `login.html` baru ke folder **hotspot** tersebut.
5. Verifikasi di terminal router:

```
/file print where name~"hotspot"
/tool fetch url="http://172.23.0.133:8080/healthz" mode=http
```

Baris pertama harus menampilkan `hotspot/login.html`, baris kedua berakhir dengan
`status: finished`.

**Kalau IP server portal berubah**, ubah alamat di **tiga tempat** dalam berkas itu
(semua ditandai komentar): `var PORTAL`, `<meta http-equiv="refresh">`, dan `href`
tombol "Buka halaman voucher". Jangan lupa perbarui juga
`/ip hotspot walled-garden ip` dan `HOTSPOT_LOGIN_URL` di `.env` server.

**Uji hasilnya:** sambungkan HP ke WiFi hotspot → halaman voucher harus muncul
sendiri dalam 1–2 detik. Kalau yang muncul malah halaman "Mengalihkan…" terus,
berarti router tidak bisa menjangkau portal (cek walled garden + `fetch` di atas).

---

## Tanda bahaya yang perlu diperiksa

| Log | Arti | Tindakan |
|---|---|---|
| `mikrotik.error` | Gagal membuat/menghapus user di router | Cek API, profil, policy user |
| `order.voucher_pending` | Lunas tetapi stok habis | Tambah voucher, setujui order |
| `order.late_payment` | Bayar setelah kedaluwarsa & stok habis | Tambah stok lalu setujui |
| `webhook.invalid` | Signature salah / kredensial keliru | Periksa key gateway |
| `admin.login_fail` berulang | Percobaan tebak sandi | Ganti sandi, batasi akses `/admin` |
| `order.qr_error` | Gagal mengambil gambar QR | Periksa akses internet server |

---

## FAQ

**Apakah pelanggan harus mendaftar?**
Tidak. Hanya pilih paket → bayar → dapat kode. Nomor HP opsional (dipakai gateway).

**Bisakah dipakai tanpa MikroTik?**
Ya. Mode pool hanya menghasilkan daftar kode; Anda bisa memasukkannya ke router lain
(OpenWrt/CoovaChilli, Ruijie, TP-Link Omada, dsb.) selama mendukung user hotspot.
Mode API khusus RouterOS.

**Apakah satu server bisa untuk beberapa lokasi?**
Satu instalasi melayani satu portal/SSID. Untuk lokasi berbeda, jalankan instance
terpisah (port & database berbeda) atau tambahkan subdomain dengan reverse proxy.

**Berapa spesifikasi server minimal?**
Raspberry Pi 3/4, mini PC 2 GB RAM, atau VPS 1 vCPU sudah cukup. Beban utama hanya
SQLite dan render QR.

**Bagaimana kalau listrik mati?**
Pesanan `pending` tersimpan; setelah server hidup, order yang sudah lewat waktu
ditandai kedaluwarsa. Voucher yang sudah terbit tetap valid karena tersimpan di router.
Aktifkan auto-start (`systemctl enable`) dan UPS bila perlu.

**Bisakah pelanggan memakai satu kode di banyak perangkat?**
Atur `shared-users` di profil hotspot. `1` = satu perangkat.

**Apakah kode voucher bisa ditebak?**
Kode 8 karakter dari 30 simbol (tanpa huruf mirip) ≈ 6,5 × 10¹¹ kombinasi, dan portal
membatasi 15 pesanan per 10 menit per IP. Praktis tidak bisa ditebak.

**Bagaimana menaikkan batas waktu bayar?**
`PAYMENT_TIMEOUT_MINUTES` di `.env` (default 15, minimum 3).

**Perlukah HTTPS?**
Untuk mode `static_qris` di LAN, HTTP cukup (cookie admin diberi `SameSite=Lax`).
Untuk Midtrans/Tripay, HTTPS wajib karena webhook dan keamanan kredensial.
