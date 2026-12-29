# Panduan Pembayaran QRIS

Sistem mendukung empat mode. Pilih satu sesuai kesiapan Anda — bisa diganti kapan saja
cukup dengan mengubah `PAYMENT_PROVIDER` di `.env` dan restart aplikasi.

| Mode | Otomatis | Butuh akun gateway | Butuh webhook publik |
|---|---|---|---|
| `mock` | ya (simulasi) | tidak | tidak |
| `static_qris` | tidak (verifikasi manual) | tidak | tidak |
| `midtrans` | ya | ya | ya (HTTPS) |
| `tripay` | ya | ya | ya (HTTPS) |

---

## 1. Mode `mock` — demo

```env
PAYMENT_PROVIDER=mock
```

Portal menampilkan QRIS simulasi dan tombol **Simulasikan pembayaran**.
Seluruh alur (stok, penerbitan voucher, log) sama seperti mode asli, sehingga cocok
untuk pelatihan staf sebelum sistem dipakai.

---

## 2. Mode `static_qris` — QRIS merchant sendiri (verifikasi manual)

Paling mudah: tidak perlu akun gateway, tidak perlu server bisa diakses dari internet.
Anda hanya perlu **QRIS statis** dari GoPay Merchant, BRI, BCA, Dana, atau bank lain.

### 2.1 Ambil payload QRIS

1. Buka gambar QRIS merchant Anda (dari aplikasi merchant atau poster).
2. Baca isi QR-nya dengan aplikasi pembaca QR (mis. "QR & Barcode Scanner" yang
   menampilkan isi teks, bukan hanya membuka aplikasi pembayaran).
3. Salin string panjang yang diawali `000201...`. Jika terpotong, gunakan fitur
   "copy" pada aplikasi pemindai.

### 2.2 Validasi payload

```bash
npm run qris:check -- "00020101021126...6304ABCD"
```

Keluaran yang benar:

```
✅ QRIS valid
   Merchant : WARUNG BU SITI
   Kota     : SOLOK
   Nominal  : (statis — akan diisi otomatis per pesanan)
   Contoh QR dinamis Rp25.000: 00020101021226...6304XXXX
```

### 2.3 Aktifkan

```env
PAYMENT_PROVIDER=static_qris
QRIS_STATIC_PAYLOAD=00020101021126...6304ABCD
QRIS_STATIC_MERCHANT_NAME=WiFi Hotspot
```

Restart aplikasi. Sekarang setiap pesanan:

- Nominal = harga paket + **kode unik 3 digit** (mis. Rp5.000 → Rp5.347), sehingga
  setiap pembayaran bisa dibedakan.
- QR yang ditampilkan berisi nominal tersebut (QRIS dinamis yang dibuat di server).
- Pelanggan membayar, lalu menekan **Saya sudah bayar**.

### 2.4 Verifikasi manual

1. Buka **Dashboard → Transaksi**; pesanan dengan status *Menunggu* sudah tampil.
2. Cocokkan nominal **Rp5.347** dengan mutasi masuk di aplikasi merchant/bank.
3. Tekan **Setujui** → voucher terbit dan langsung tampil di halaman pelanggan
   (portal memeriksa status tiap 4 detik).

> **Tips:** aktifkan notifikasi mutasi di aplikasi bank/merchant. Verifikasi biasanya
> selesai di bawah satu menit. Jika lupa menyetujui, voucher tidak akan muncul meski
> pelanggan sudah membayar — pantau menu Transaksi secara berkala.

### 2.5 Batasan

- Nominal ditambah kode unik, jadi harga yang dibayar sedikit di atas harga paket.
  Jika tidak ingin kode unik, ubah `computeAmounts` di `src/services/orders.js`.
- Pembayaran tidak terverifikasi otomatis. Disarankan hanya untuk volume kecil.

---

## 3. Mode `midtrans` — otomatis (rekomendasi)

Dokumentasi resmi: <https://docs.midtrans.com/reference/qris>

### 3.1 Persiapan akun

1. Daftar di <https://dashboard.midtrans.com> dan lengkapi data bisnis.
2. Aktifkan **QRIS** pada menu *Settings → Payment Channels* (butuh persetujuan;
   akun baru berstatus *sandbox* sampai verifikasi selesai).
3. Ambil **Server Key** di *Settings → Access Keys*:
   - `SB-Mid-server-...` untuk sandbox
   - `Mid-server-...` untuk produksi

### 3.2 Konfigurasi

```env
PAYMENT_PROVIDER=midtrans
MIDTRANS_SERVER_KEY=SB-Mid-server-XXXXXXXXXXXXXXXX
MIDTRANS_IS_PRODUCTION=false
MIDTRANS_QRIS_ACQUIRER=gopay
PUBLIC_URL=https://portal.domainanda.id
```

`MIDTRANS_QRIS_ACQUIRER` mengikuti acquirer yang aktif pada akun Anda:
`gopay` (default) atau `airpay_shopee`.

### 3.3 Webhook

1. *Settings → Configuration → Payment Notification URL*:
   `https://portal.domainanda.id/api/webhook/midtrans`
2. Sertifikat HTTPS harus valid (Let's Encrypt cukup).
3. Midtrans mengirim `POST` JSON; server memverifikasi
   `sha512(order_id + status_code + gross_amount + ServerKey)` sebelum memproses.

### 3.4 Uji tanpa uang sungguhan (sandbox)

- Buka dashboard sandbox → **Simulator** → pilih order → kirim status `settlement`.
- Dalam hitungan detik voucher harus muncul di portal.
- Alternatif via terminal (ganti nilai sesuai transaksi):

```bash
ORDER=HS-260101-ABCD
AMOUNT=5000.00
STATUS=200
SIG=$(printf "%s%s%s%s" "$ORDER" "$STATUS" "$AMOUNT" "$MIDTRANS_SERVER_KEY" | sha512sum | cut -d' ' -f1)

curl -X POST https://portal.domainanda.id/api/webhook/midtrans \
  -H 'Content-Type: application/json' \
  -d "{\"order_id\":\"$ORDER\",\"status_code\":\"$STATUS\",\"gross_amount\":\"$AMOUNT\",
       \"transaction_status\":\"settlement\",\"transaction_id\":\"test-1\",
       \"signature_key\":\"$SIG\"}"
```

### 3.5 Catatan

- `gross_amount` Midtrans dikirim sebagai string dengan dua desimal (`"5000.00"`).
  Jangan mengubahnya — nilai itulah yang ikut ditandatangani.
- Mode `capture` dengan `fraud_status=challenge` **tidak** dianggap lunas (sesuai
  praktik aman).
- Refund dari dashboard Midtrans akan membatalkan voucher terkait bila belum dipakai.

---

## 4. Mode `tripay` — otomatis

Dokumentasi resmi: <https://tripay.co.id/developer>

### 4.1 Persiapan

1. Daftar di <https://tripay.co.id>, buat merchant, tunggu verifikasi.
2. Aktifkan channel **QRIS**.
3. Salin **API Key**, **Private Key**, dan **Merchant Code** dari menu merchant.

### 4.2 Konfigurasi

```env
PAYMENT_PROVIDER=tripay
TRIPAY_API_KEY=DEV-xxxxxxxxxxxxxxxx
TRIPAY_PRIVATE_KEY=xxxx-xxxx-xxxx-xxxx
TRIPAY_MERCHANT_CODE=T0001
TRIPAY_IS_PRODUCTION=false
PUBLIC_URL=https://portal.domainanda.id
```

### 4.3 Callback

- Dashboard Tripay → *Callback URL*: `https://portal.domainanda.id/api/webhook/tripay`
- Event yang perlu aktif: **Payment Status**.
- Server memverifikasi header `X-Callback-Signature` = HMAC-SHA256(body mentah, Private Key)
  dan hanya memproses event `payment_status`.

### 4.4 Uji sandbox

Tripay menyediakan mode sandbox dengan channel uji. Buat pesanan di portal lalu
selesaikan pembayaran di halaman checkout sandbox — callback akan masuk otomatis.

---

## 5. Perbandingan & rekomendasi

| Kebutuhan | Pilihan |
|---|---|
| Coba-coba / demo ke pengurus | `mock` |
| Warung kecil, belum punya badan usaha | `static_qris` |
| Ingin otomatis & rekonsiliasi rapi | `midtrans` |
| Butuh banyak channel pembayaran lokal | `tripay` |

**Jangan** memakai `static_qris` bila pesanan lebih dari ±30/hari — verifikasi manual
akan jadi hambatan. Untuk volume seperti itu, daftar Midtrans/Tripay.

---

## 6. Uji cepat seluruh alur

```bash
# mode mock
curl -s localhost:8080/api/config | head -c 200
curl -s -X POST localhost:8080/api/orders -H 'Content-Type: application/json' -d '{"package_id":1}'
# salin id & token dari respons, lalu:
curl -s -X POST "localhost:8080/api/orders/<ID>/simulate-pay" \
  -H 'Content-Type: application/json' -d '{"token":"<TOKEN>"}'
```

Kode voucher akan muncul di respons.

---

## 7. Masalah umum

| Gejala | Solusi |
|---|---|
| `Midtrans menolak transaksi: ...` | Periksa Server Key, status QRIS aktif, `MIDTRANS_IS_PRODUCTION` sesuai kunci (SB- untuk sandbox) |
| Webhook tidak masuk | `PUBLIC_URL` harus HTTPS publik; cek log server & riwayat notifikasi di dashboard gateway |
| `Signature ... tidak valid` | Server Key / Private Key salah, atau ada proxy yang mengubah body (pastikan tidak ada yang memodifikasi request) |
| QR tampil tapi tidak bisa discan | Pastikan `qrImageUrl` Midtrans bisa diakses server (walled garden hanya membatasi klien, bukan server) |
| Voucher tidak terbit meski sudah bayar | Cek **Log**: `order.voucher_pending` berarti stok habis — tambah voucher lalu **Setujui** di menu Transaksi |
| Nominal tidak cocok di mode statis | Kode unik 3 digit harus ikut dibayar; lihat total di portal, bukan harga paket |
