# Konfigurasi MikroTik untuk Hotspot QRIS

Panduan ini membuat hotspot MikroTik yang menampilkan portal pembayaran, lalu
mengizinkan pelanggan login memakai kode voucher.

> Ditulis untuk **RouterOS v7** (sebagian besar perintah sama di v6). Ganti nama
> interface (`ether2`, `wifi1`) sesuai perangkat Anda.

---

## 1. Topologi yang dipakai

```
 Internet ── ether1 (WAN)
                │
          [ MikroTik ]  192.168.88.1  ← gateway + hotspot
                │
     ┌──────────┴───────────┐
  WiFi / ether2-5      Server portal
  (pelanggan)          192.168.88.10:8080
                       (mini PC / Raspberry Pi)
```

Server portal berada **di dalam jaringan hotspot** (alamat LAN tetap) dan dibuka
sebelum login melalui *walled garden*. Pelanggan tidak perlu internet untuk
membuka portal.

---

## 2. Konfigurasi dasar router

```rsc
# Bridge untuk LAN + WiFi
/interface bridge add name=bridge-hotspot
/interface bridge port add bridge=bridge-hotspot interface=ether2
/interface bridge port add bridge=bridge-hotspot interface=ether3
# Untuk router dengan WiFi (mis. hAP): tambahkan interface wireless/wifi ke bridge
# /interface bridge port add bridge=bridge-hotspot interface=wifi1

# Alamat LAN
/ip address add address=192.168.88.1/24 interface=bridge-hotspot

# Pool & DHCP untuk pelanggan
/ip pool add name=hs-pool ranges=192.168.88.20-192.168.88.254
/ip dhcp-server add name=dhcp-hs interface=bridge-hotspot address-pool=hs-pool disabled=no lease-time=1h
/ip dhcp-server network add address=192.168.88.0/24 gateway=192.168.88.1 dns-server=192.168.88.1,1.1.1.1

# DNS & NAT internet
/ip dns set allow-remote-requests=yes servers=1.1.1.1,8.8.8.8
/ip firewall nat add chain=srcnat out-interface=ether1 action=masquerade

# Alamat tetap untuk server portal (sesuaikan MAC)
/ip dhcp-server lease add address=192.168.88.10 mac-address=AA:BB:CC:DD:EE:FF comment="server portal"
```

Pastikan server portal **tidak** berada dalam rentang pool DHCP (`hs-pool` dimulai
dari `.20`, jadi `.10` aman). Kalau server portal memakai IP statis, cukup atur di
sisi server.

---

## 3. Aktifkan hotspot

```rsc
# Profil hotspot
/ip hotspot profile add name=hsprof1 hotspot-address=192.168.88.1 dns-name=wifi.hotspot.local \
    html-directory=hotspot login-by=cookie,http-chap,http-pap http-cookie-lifetime=1d

# Server hotspot pada bridge
/ip hotspot add name=hotspot1 interface=bridge-hotspot address-pool=hs-pool profile=hsprof1 disabled=no
```

Setelah ini, perangkat yang baru terhubung akan menerima halaman login router.

### Izinkan portal & gateway pembayaran sebelum login (walled garden)

```rsc
# Server portal (wajib)
/ip hotspot walled-garden ip add action=accept dst-address=192.168.88.10 comment="portal voucher"

# Bila memakai domain untuk portal
/ip hotspot walled-garden add dst-host=portal.domainanda.id action=allow

# Midtrans (bila memakai Midtrans)
/ip hotspot walled-garden add dst-host=*.midtrans.com action=allow
/ip hotspot walled-garden add dst-host=api.sandbox.midtrans.com action=allow

# Tripay (bila memakai Tripay)
/ip hotspot walled-garden add dst-host=*.tripay.co.id action=allow
```

> QR ditampilkan sebagai gambar lokal (data URI) sehingga tidak butuh akses ke
> internet saat pelanggan membayar. Walled garden di atas hanya untuk keperluan
> cadangan bila ada tautan eksternal.

---

## 4. Arahkan halaman login router ke portal

MikroTik tidak bisa menunjuk halaman login ke URL eksternal secara langsung, jadi
kita ubah `login.html` menjadi pengalih halaman.

**Cara 1 — Winbox:** buka **Files → hotspot**, unduh `login.html` sebagai cadangan,
lalu timpa isinya dengan kode berikut (klik dua kali untuk mengedit teks).

**Cara 2 — Terminal (unduh, sunting, unggah):**
`/tool fetch` + FTP, atau gunakan Winbox yang lebih praktis.

```html
<html>
<head>
<meta http-equiv="refresh" content="0; url=http://192.168.88.10:8080/?mac=$(mac)&ip=$(ip)&orig=$(link-orig)">
<title>Mengalihkan…</title>
</head>
<body style="font-family:sans-serif;text-align:center;padding-top:40px">
  Mengalihkan ke halaman pembayaran voucher…
  <p><a href="http://192.168.88.10:8080/?mac=$(mac)">Klik di sini bila tidak otomatis</a></p>
</body>
</html>
```

Variabel `$(mac)`, `$(ip)`, `$(link-orig)` diisi otomatis oleh hotspot MikroTik.
Portal akan menyimpan MAC pelanggan pada pesanan.

> Setelah login berhasil, MikroTik tetap menampilkan halaman sukses bawaannya
> (`status.html`/`redirect.html`). Anda bisa menggantinya dengan pesan selamat datang.

### Alternatif tanpa menyentuh file router

Biarkan halaman login bawaan MikroTik, lalu tambahkan tautan "Beli voucher" pada
`login.html` ke portal. Pelanggan masuk lewat menu tersebut. Cara ini lebih tahan
terhadap update RouterOS.

---

## 5. Profil paket & masa aktif

Setiap paket di dashboard punya kolom **Profil hotspot RouterOS**. Buat profil
dengan nama yang sama di router agar batas kecepatan & masa aktif diterapkan.

```rsc
# Contoh profil 3 jam, kecepatan 3 Mbps
/ip hotspot user profile add name=3jam shared-users=1 rate-limit=3M/3M \
    session-timeout=3h keepalive-timeout=2m

# Contoh profil 1 hari
/ip hotspot user profile add name=1hari shared-users=1 rate-limit=5M/5M \
    session-timeout=1d keepalive-timeout=2m
```

Catatan penting:

- `rate-limit=3M/3M` = 3 Mbps unduh / 3 Mbps unggah.
- `shared-users=1` membatasi satu kode untuk satu perangkat.
- `session-timeout` mengakhiri sesi setelah durasi tersebut sejak login.
- Server juga menulis `limit-uptime` pada user (dari kolom **Durasi** paket) —
  ini batas akumulasi waktu online. Bila ingin murni memakai `session-timeout`,
  kosongkan durasi atau samakan nilainya.
- Paket bulanan: gunakan `30d` atau `4w2d`.

---

## 6. Mode pool (tanpa API — disarankan pemula)

Alur: buat stok voucher di dashboard → impor ke router → pelanggan membeli →
kode dari stok ditampilkan.

1. Dashboard → **Voucher** → **+ Buat voucher** → pilih paket & jumlah (mis. 50).
2. Klik **Ekspor .rsc** (filter status *Tersedia*).
3. Buka **Winbox → Terminal**, tempel isi file. Contoh isinya:

```rsc
/ip hotspot user
add name="K7QF2M9A" password="K7QF2M9A" profile="3jam" comment="order -" limit-uptime=180m
add name="T4XV8P2R" password="T4XV8P2R" profile="3jam" comment="order -" limit-uptime=180m
```

4. Cek: `/ip hotspot user print` — user sudah ada.
5. Beli voucher dari portal untuk memastikan kode yang tampil bisa login.

Kelebihan: router tidak perlu membuka API, server tidak menyimpan kredensial router.
Kekurangan: stok harus diimpor ulang setiap kali habis (dashboard menampilkan sisa stok).

> Kode yang belum terbayar tetap ada di router (karena diimpor lebih dulu), tetapi
> tidak pernah ditampilkan ke pelanggan. Ruang kode 8 karakter dari 30 huruf/angka
> (± 6,5 × 10¹¹ kemungkinan) membuat tebakan praktis mustahil; rate limit portal
> juga membatasi percobaan.

---

## 7. Mode API (voucher dibuat saat pembayaran)

### 7.1 Aktifkan layanan API di router

```rsc
/ip service enable api
/ip service set api port=8728 address=192.168.88.0/24

# User khusus dengan hak minimum
/user group add name=hotspot-api policy=api,read,write,test
/user add name=hotspot-api password="SANDI-PANJANG-ACAK" group=hotspot-api \
      address=192.168.88.10 comment="server voucher"
```

Untuk koneksi terenkripsi (disarankan), pakai `api-ssl`:

```rsc
/ip service enable api-ssl
/ip service set api-ssl port=8729 address=192.168.88.0/24
/certificate add name=ca-template common-name=ca
# buat & sign sertifikat, lalu aktifkan "trusted" pada sertifikat yang dipakai api-ssl
```

Lalu di `.env`:

```env
MIKROTIK_MODE=api
MIKROTIK_HOST=192.168.88.1
MIKROTIK_PORT=8728
MIKROTIK_USER=hotspot-api
MIKROTIK_PASSWORD=SANDI-PANJANG-ACAK
MIKROTIK_HOTSPOT_PROFILE=default
MIKROTIK_TLS=false
```

Restart aplikasi, lalu **Pengaturan → Uji koneksi router**. Bila berhasil, identitas
dan versi RouterOS akan tampil.

### 7.2 Yang dilakukan server saat pembayaran lunas

```
/ip hotspot user add name=<KODE> password=<KODE> profile=<profil paket>
    limit-uptime=<durasi> rate-limit=<kecepatan> comment="order HS-…"
```

Voucher ditandai `mikrotik_synced=1`. Setiap 90 detik server memeriksa
`/ip/hotspot/active` untuk menandai voucher yang sudah dipakai (`used`).

### 7.3 Bila pembuatan user gagal

Order tetap lunas dan kode voucher tetap ditampilkan. Kegagalan tercatat di
**Log** (`mikrotik.error`). Tindakan: cek koneksi API, lalu buat user manual
memakai kode tersebut, atau batalkan & setujui ulang order setelah koneksi pulih.

---

## 8. Mengganti tampilan setelah login

- `status.html` — halaman setelah login berhasil.
- `redirect.html` — halaman saat membuka situs tertentu sebelum login.
- `alogin.html` — halaman login untuk perangkat yang memakai popup.

Unggah lewat Winbox → **Files → hotspot**. Untuk menyembunyikan tautan bantuan
bawaan, sunting `errors.txt`/`md5.js` sesuai kebutuhan.

---

## 9. Troubleshooting

| Gejala | Penyebab umum | Solusi |
|---|---|---|
| Portal tidak terbuka saat connect WiFi | walled garden belum mengizinkan IP server | tambah `/ip hotspot walled-garden ip … dst-address=192.168.88.10 action=accept` |
| Halaman login muncul tapi tidak redirect | `login.html` belum diganti, atau IP portal salah | periksa file hotspot & alamat di URL |
| Portal terbuka tapi "Gagal memuat paket" | server mati atau IP/port salah | cek `systemctl status hotspot-qris`, buka `http://IP:8080/healthz` |
| QRIS tidak muncul | kredensial gateway kosong / QRIS belum aktif | lihat docs/PEMBAYARAN.md dan log aplikasi |
| Tombol Login Otomatis tidak bekerja | `HOTSPOT_LOGIN_URL` salah, atau router memakai `login` versi POST | isi `http://192.168.88.1/login`; pelanggan tetap bisa memasukkan kode manual |
| Voucher "tidak valid" saat login | kode belum diimpor ke router / salah profil | cek `/ip hotspot user print` dan profil paket |
| Voucher dipakai di 2 perangkat | `shared-users` lebih dari 1 | set `shared-users=1` di profil |
| Pelanggan terputus tiap 2 menit | `keepalive-timeout` terlalu kecil | naikkan menjadi `5m` |
| Server tidak bisa diakses dari HP | firewall Windows / IP berbeda subnet | pastikan server satu subnet dengan hotspot & port 8080 terbuka |
| API gagal connect | layanan `api` mati / user salah policy | `/ip service print`, cek policy `api,read,write` |
| RouterOS menolak `limit-uptime=180m` | format durasi salah | gunakan `3h`, `1d`, atau `180m` (sudah otomatis dari durasi paket) |

---

## 10. Perintah pemeriksaan cepat

```rsc
/ip hotspot print
/ip hotspot active print
/ip hotspot user print count-only
/ip hotspot user print where name="KODE-VOUCHER"
/ip hotspot walled-garden print
/log print where topics~"hotspot"
```
