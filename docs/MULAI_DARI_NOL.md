# Mulai dari Nol — Hotspot QRIS untuk MikroTik

Panduan ini mengantar Anda dari perangkat kosong sampai **pelanggan bisa membeli
voucher sendiri lewat QRIS**. Ikuti berurutan; setiap langkah punya cara memastikan
berhasil sebelum lanjut.

Perkiraan waktu: **60–90 menit** (belum termasuk pendaftaran QRIS merchant).

---

## 0. Gambaran tiga komponen

| Komponen | Contoh | Fungsi |
|---|---|---|
| **Router** | MikroTik hAP lite / RB951 / CCR | Memancarkan WiFi, mengarahkan pelanggan ke portal, mengizinkan login dengan kode voucher |
| **Server portal** | Raspberry Pi, mini PC, laptop bekas, VPS | Menjalankan aplikasi ini: menampilkan paket, membuat QRIS, menerbitkan voucher, dashboard admin |
| **Rekening QRIS** | GoPay Merchant, BRI, atau Midtrans | Menerima uang pelanggan |

Ketiganya harus saling terhubung:

```
 Internet ──► Modem ──► MikroTik (192.168.88.1)
                            │
                    ┌───────┴────────┐
                 WiFi pelanggan   Server portal
                                  (192.168.88.10:8080)
```

> **Penting:** server portal diletakkan **di jaringan LAN yang sama** dengan hotspot,
> bukan di VPS terpisah, kecuali Anda memakai QRIS otomatis yang membutuhkan alamat
> publik (dibahas di bagian 6).

---

## 1. Siapkan server portal

### 1.1 Pilih perangkat

| Pilihan | Biaya | Catatan |
|---|---|---|
| Raspberry Pi 4 (2 GB) | ± Rp900 rb | Paling hemat daya, cukup untuk puluhan pengguna |
| Mini PC bekas (Intel N100/i3) | ± Rp1,5 jt | Lebih cepat, bisa sekaligus jadi NAS |
| Laptop bekas | gratis | Matikan layar & sleep agar stabil |
| VPS 1 vCPU | ± Rp50 rb/bln | Hanya jika butuh akses dari internet (webhook) |

Spesifikasi minimum: RAM 1 GB, penyimpanan 4 GB, Node.js 22.

### 1.2 Pasang sistem & aplikasi

Di Debian/Ubuntu/Raspberry Pi OS:

```bash
# 1) Node.js 22 (sekali saja)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs git
node -v          # harus v22.13 atau lebih baru

# 2) Ambil aplikasi
sudo mkdir -p /opt/hotspot-qris && sudo chown $USER /opt/hotspot-qris
git clone <URL-REPO-ANDA> /opt/hotspot-qris
cd /opt/hotspot-qris

# 3) Konfigurasi & jalankan
cp .env.example .env
nano .env        # isi seperti contoh di bawah
npm ci --omit=dev
npm start
```

Isi `.env` minimal:

```env
PUBLIC_URL=http://192.168.88.10:8080
ADMIN_PASSWORD=SandiKuatAnda123
SESSION_SECRET=isi-dengan-hasil-openssl-rand-hex-32
PAYMENT_PROVIDER=static_qris
QRIS_STATIC_PAYLOAD=000201...   # isi nanti di bagian 6
MIKROTIK_MODE=pool
HOTSPOT_LOGIN_URL=http://192.168.88.1/login
```

Buat `SESSION_SECRET` acak dengan: `openssl rand -hex 32`

Buka `http://192.168.88.10:8080` dari browser di jaringan yang sama. Bila muncul
halaman paket, server sudah benar.

### 1.3 Jadikan layanan otomatis

```bash
sudo cp deploy/hotspot-qris.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now hotspot-qris
systemctl status hotspot-qris      # harus "active (running)"
```

### 1.4 Beri IP tetap

- **Di server:** atur IP statis `192.168.88.10/24`, gateway `192.168.88.1`.
- **Atau di router:** buat DHCP lease statis berdasarkan MAC server.

Tanpa IP tetap, alamat portal akan berubah dan pelanggan tidak bisa membukanya.

---

## 2. Konfigurasi MikroTik

> **Pengguna hAP lite RB941 + Proxmox:** ada panduan yang sudah disesuaikan
> perangkat Anda di **[PASANG_RB941_PROXMOX.md](PASANG_RB941_PROXMOX.md)** —
> termasuk skrip `deploy/mikrotik/hap-lite-rb941.rsc` dan IP plan lengkap.

### 2.1 Bersihkan router (hati-hati)

Jika router masih berisi konfigurasi lama, **cadangkan dulu** (Files → Backup), lalu:

```
/system reset-configuration no-defaults=yes skip-backup=yes
```

Router akan restart. Sambungkan komputer ke port 2/3, buka **Winbox**:
klik `...` → pilih MAC address → login `admin` tanpa sandi.

### 2.2 Beri nama port

Pastikan Anda tahu port mana yang ke internet. Biasanya `ether1` = modem/ISP,
`ether2-5` = LAN. Jika ragu: cabut kabel modem, lihat port mana yang "link down".

### 2.3 Jalankan skrip konfigurasi

Buka **Terminal** di Winbox, tempel isi file
[`deploy/mikrotik/setup-hotspot.rsc`](../deploy/mikrotik/setup-hotspot.rsc),
setelah menyesuaikan bagian atasnya:

```rsc
:local wanIf     "ether1"
:local lanIf1    "ether2"
:local lanIf2    "ether3"
:local lanIp     "192.168.88.1"
:local portalIp  "192.168.88.10"
```

Tunggu sampai muncul `SELESAI`. Skrip ini membuat: bridge LAN, IP gateway, DHCP,
NAT internet, hotspot, pengecualian server portal, dan profil paket.

**Router dengan WiFi:** tambahkan interface WiFi ke bridge:

```rsc
/interface bridge port add bridge=bridge-hotspot interface=wifi1
```

### 2.4 Ganti halaman login agar mengarah ke portal

1. Winbox → **Files** → buka folder **hotspot**.
2. Unduh `login.html` sebagai cadangan (klik kanan → Download).
3. Buka [`deploy/mikrotik/login.html`](../deploy/mikrotik/login.html), ganti
   `192.168.88.10:8080` dengan alamat server Anda.
4. Di Winbox, klik dua kali `login.html` → tempel seluruh isi file baru → **Save**.

Sekarang setiap perangkat yang terhubung akan melihat sebentar halaman
"Mengalihkan…", lalu masuk ke portal pembelian voucher.

### 2.5 Cek cepat di router

```rsc
/ip hotspot print
/ip hotspot walled-garden print
/ip hotspot ip-binding print
```

Ketiganya harus menampilkan entri yang baru dibuat.

---

## 3. Isi stok voucher pertama

1. Buka dashboard: `http://192.168.88.10:8080/admin`
2. **Voucher → + Buat voucher** → pilih paket, jumlah (mis. 50) → **Buat**.
3. Klik **Ekspor .rsc** (filter status **Tersedia**).
4. Salin seluruh isi file, tempel di **Terminal** RouterOS, tekan Enter.
5. Verifikasi: `/ip hotspot user print count-only` → jumlahnya bertambah.

> Mode ini disebut **pool**: kode sudah ada di router, portal hanya menampilkan
> kode setelah pelanggan membayar. Tidak perlu membuka API router.

---

## 4. Uji dari HP

1. Sambungkan HP ke WiFi hotspot.
2. Notifikasi "Masuk ke jaringan" muncul → buka. Portal pembelian tampil.
   - Jika tidak muncul, buka browser dan ketik `http://192.168.88.10:8080`.
3. Pilih paket → halaman QRIS muncul.
4. Karena masih mode simulasi, tekan **Simulasikan pembayaran** → kode voucher terbit.
5. Tekan **Login Otomatis** (atau masukkan kode sebagai username & password).
6. Buka `google.com` — internet harus jalan.

Bila langkah 6 berhasil, **sistem sudah lengkap**. Sisanya: uang sungguhan.

---

## 5. Rekomendasi pembayaran (untuk Anda yang belum menentukan)

### Mulai dari QRIS statis

| Alasan | Keterangan |
|---|---|
| Tanpa pendaftaran gateway | Cukup QRIS merchant dari GoPay Merchant / BRI / bank Anda |
| Tanpa server publik | Server boleh tetap di LAN, tidak perlu domain/HTTPS |
| Biaya tetap nol | Hanya biaya MDR dari penerbit QRIS Anda |
| Kekurangan | Verifikasi manual: cocokkan nominal unik di dashboard, tekan **Setujui** (± 20 detik/pesanan) |

Langkahnya:

1. Daftar **GoPay Merchant** (aplikasi GoBiz) atau minta QRIS di bank Anda.
   Butuh KTP + usaha (UMKM boleh tanpa NIB pada banyak penyedia).
2. Cetak/simpan gambar QRIS, lalu baca isi QR-nya dengan aplikasi pemindai yang
   menampilkan teks (bukan yang langsung membuka aplikasi bayar).
3. Salin string panjang `000201...`, validasi:

   ```bash
   cd /opt/hotspot-qris
   npm run qris:check -- "00020101021126..."
   ```

4. Isi `.env`:

   ```env
   PAYMENT_PROVIDER=static_qris
   QRIS_STATIC_PAYLOAD=00020101021126...
   ```

5. `sudo systemctl restart hotspot-qris`, lalu uji beli satu voucher dan setujui
   dari dashboard.

### Kapan pindah ke Midtrans?

Pindah ke **Midtrans** (otomatis penuh) bila salah satu terjadi:

- Lebih dari **20–30 pesanan per hari** — verifikasi manual mulai menyita waktu.
- Ingin berjualan **24 jam tanpa operator**.
- Butuh laporan/rekonsiliasi otomatis dan pengembalian dana terkelola.

Syaratnya: badan usaha/UMKM terverifikasi, domain + HTTPS untuk menerima webhook.
Panduan langkahnya ada di [`PEMBAYARAN.md`](PEMBAYARAN.md#3-mode-midtrans--otomatis-rekomendasi).

Ringkasnya: **mulai QRIS statis hari ini, naik ke Midtrans saat penjualan menuntut.**
Kode aplikasi tidak perlu diubah — cukup ganti `PAYMENT_PROVIDER` di `.env`.

---

## 6. (Nanti) Pembayaran otomatis di balik NAT

Bila kelak memakai Midtrans/Tripay, server harus bisa diakses dari internet:

1. Daftarkan domain (mis. `wifi.namausaha.id`) → arahkan ke IP publik Anda.
2. Buka port 443 di router → teruskan ke `192.168.88.10:8080`.
3. Pasang Nginx + sertifikat Let's Encrypt (`deploy/nginx.conf`).
4. Isi webhook di dashboard gateway: `https://wifi.namausaha.id/api/webhook/midtrans`.
5. Set `PUBLIC_URL=https://wifi.namausaha.id` dan `NODE_ENV=production`.

Jika IP publik dinamis, gunakan Cloudflare Tunnel atau DDNS.

---

## 7. Rutinitas setelah berjalan

| Saat | Tindakan |
|---|---|
| Stok voucher < 10 | Dashboard → Voucher → Buat → Ekspor `.rsc` → tempel di router |
| Ada pesanan QRIS statis | Dashboard → Transaksi → cocokkan nominal → **Setujui** |
| Setiap malam | Backup: `sqlite3 data/app.db ".backup '/var/backups/hotspot/app-$(date +%F).db'"` |
| Setiap minggu | Cek **Log** untuk error, cek sisa stok & pendapatan |
| Bulanan | Ganti sandi admin, perbarui sistem |

---

## 8. Bila ada masalah

| Gejala | Periksa |
|---|---|
| WiFi tersambung, portal tidak muncul | `login.html` belum diganti; walled garden belum berisi IP server |
| Portal terbuka tapi "Gagal memuat paket" | Server mati (`systemctl status hotspot-qris`) atau IP di `login.html` salah |
| Halaman login router muncul terus | Router belum diarahkan ke portal (langkah 2.4) |
| Kode voucher ditolak saat login | Voucher belum diimpor ke router (`/ip hotspot user print`) |
| Tombol Login Otomatis tidak bekerja | Isi `HOTSPOT_LOGIN_URL` = `http://192.168.88.1/login`; pelanggan tetap bisa mengetik kode manual |
| Pelanggan terputus tiap 2 menit | Naikkan `keepalive-timeout` profil menjadi `5m` |
| Voucher bisa dipakai 2 HP | Set `shared-users=1` pada profil hotspot |
| Dashboard tidak bisa diakses | Port 8080 diblokir firewall server; buka `sudo ufw allow 8080/tcp` |

---

## 9. Daftar centang akhir

- [ ] Server portal menyala otomatis setelah listrik mati (`systemctl enable`)
- [ ] IP server tetap & tercatat di `login.html` serta `HOTSPOT_LOGIN_URL`
- [ ] Router: hotspot aktif, walled garden berisi IP server, server `bypassed`
- [ ] `login.html` router sudah mengarah ke portal
- [ ] Stok voucher ≥ 30 dan sudah diimpor ke router
- [ ] Uji beli + login berhasil dari HP
- [ ] `ADMIN_PASSWORD` & `SESSION_SECRET` sudah diganti
- [ ] QRIS merchant aktif (statis) atau Midtrans terpasang
- [ ] Backup otomatis berjalan
