# Pasang di MikroTik hAP lite RB941 + Proxmox

Panduan khusus untuk perangkat Anda: **RB941-2nD** (4 port, WiFi 2,4 GHz) dan
**server portal di Proxmox** (LXC atau VM). Router masih baru, jadi kita mulai
dari konfigurasi bersih.

> **Asumsi penting:** host Proxmox berada di **jaringan lokal yang sama** dengan
> router (kabel ke `ether2-4`). Bila Proxmox ada di lokasi lain (data center),
> pelanggan tidak bisa membuka `192.168.88.10` — portal harus punya alamat publik
> + HTTPS, lihat [MULAI_DARI_NOL.md bagian 6](MULAI_DARI_NOL.md#6-nanti-pembayaran-otomatis-di-balik-nat).

---

## Rencana alamat IP

| Perangkat | IP | Keterangan |
|---|---|---|
| Modem / ISP | — | `ether1` mengambil IP otomatis (DHCP client) |
| Router RB941 | `192.168.88.1` | Gateway + DHCP + hotspot |
| Host Proxmox | `192.168.88.5` | Tetap, dikecualikan dari hotspot (web UI 8006) |
| LXC/VM portal | `192.168.88.10` | Menjalankan aplikasi, port 8080 |
| Pelanggan | `192.168.88.50–254` | Pool DHCP, wajib login voucher |

```
 Modem ── ether1 [RB941] ether2-4 + WiFi ──┬── HP pelanggan
                                           └── Host Proxmox (192.168.88.5)
                                                   └── LXC portal (192.168.88.10:8080)
```

> Urutan pengerjaan penting: **siapkan Proxmox dengan IP tetap dulu**, baru aktifkan
> hotspot. Kalau hotspot diaktifkan lebih dulu, host Proxmox ikut terkurung dan
> koneksi Anda ke web UI bisa terputus.

---

## Bagian A — Server portal di Proxmox

### A0. Cara cepat: satu skrip (disarankan)

Di **host Proxmox** (bukan di dalam container):

```bash
apt install -y git
git clone https://github.com/thiends-88/HOTSPOT.git /root/HOTSPOT
cd /root/HOTSPOT/deploy/proxmox

CT_IP=192.168.88.10/24 CT_GW=192.168.88.1 \
ADMIN_PASSWORD=SandiKuatAnda123 bash create-lxc.sh
```

Skrip membuat LXC (1 core, 1 GB RAM, 8 GB disk, bridge `vmbr0`, IP statis),
memasang Node.js 22 + aplikasi + layanan `systemd`, lalu menampilkan alamat portal
dan sandi admin. Selesai dalam ± 3–5 menit.

Sistem operasi container bisa dipilih — tambahkan `CT_TEMPLATE`:

| `CT_TEMPLATE` | Keterangan |
|---|---|
| `debian-12` *(default)* | Paling ringan; jalur yang paling sering diuji |
| `ubuntu-24.04` | LTS 24.04; skrip otomatis memakai `nesting=1,keyctl=1` dan memperbaiki DNS container bila `systemd-resolved` bermasalah |
| `debian-13` / `ubuntu-22.04` | Bila template tersedia di repo Proxmox Anda |

```bash
CT_TEMPLATE=ubuntu-24.04 \
CT_IP=192.168.88.10/24 CT_GW=192.168.88.1 \
ADMIN_PASSWORD=SandiKuatAnda123 bash create-lxc.sh
```

> Jangan mengandalkan Node.js dari repo Ubuntu 24.04: di sana hanya tersedia v18
> dan aplikasi ini butuh **v22.13+**. `provision.sh` selalu memasang Node 22 dari
> NodeSource dan berhenti dengan pesan jelas bila versinya masih kurang.

Bila ingin membuat container saja lalu memasang manual:

```bash
CT_IP=192.168.88.10/24 CT_GW=192.168.88.1 SKIP_PROVISION=1 bash create-lxc.sh
```

Lanjutkan dengan langkah A2 di bawah. Langkah A1 (GUI) tetap disediakan bila Anda
lebih nyaman membuat container lewat antarmuka web.

### A1. Buat container lewat GUI (alternatif, paling ringan)

Di web UI Proxmox (`https://IP-PROXMOX:8006`):

1. **Datacenter → node → local (storage) → CT Templates → Templates** → unduh
   `debian-12-standard` (atau `ubuntu-24.04-standard` bila ingin Ubuntu).
2. Klik **Create CT**:
   - Hostname: `hotspot-qris`
   - Password: sandi root container
   - Template: `debian-12-standard` (atau `ubuntu-24.04-standard`)
   - **Advanced → Features**: centang `nesting` (Ubuntu: tambahkan `keyctl`)
   - Disk: **8 GB**
   - CPU: **1 core**
   - Memory: **1024 MB**, Swap: 256 MB
   - Network: **bridge `vmbr0`**, IPv4 **Static** `192.168.88.10/24`,
     Gateway `192.168.88.1`, DNS `1.1.1.1`
3. **Finish** → Start → buka **Console**.

> Alternatif VM (isolasi lebih baik): buat VM Debian 12 atau Ubuntu 24.04, 1 vCPU,
> 2 GB RAM, 16 GB disk, network bridge `vmbr0`, lalu ikuti langkah A2 yang sama.
> Di VM, `keyctl`/`nesting` tidak diperlukan.

### A2. Pasang aplikasi di dalam container

```bash
apt update && apt install -y curl git sqlite3
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs
node -v                     # harus v22.13+

git clone <URL-REPO-ANDA> /opt/hotspot-qris
cd /opt/hotspot-qris
cp .env.example .env
nano .env
```

Isi `.env`:

```env
PUBLIC_URL=http://192.168.88.10:8080
ADMIN_PASSWORD=SandiKuatAnda123
SESSION_SECRET=hasil-openssl-rand-hex-32
PAYMENT_PROVIDER=static_qris
QRIS_STATIC_PAYLOAD=000201...        # isi setelah QRIS merchant siap
MIKROTIK_MODE=pool
HOTSPOT_LOGIN_URL=http://192.168.88.1/login
```

Buat secret: `openssl rand -hex 32`

```bash
npm ci --omit=dev
npm start
```

Buka dari browser di jaringan yang sama: `http://192.168.88.10:8080` — halaman paket
harus muncul. Dashboard: `/admin`.

### A3. Jalankan otomatis

```bash
cp deploy/hotspot-qris.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now hotspot-qris
systemctl status hotspot-qris
```

### A4. IP tetap host Proxmox

Di host (bukan container): **System → Network → vmbr0 → Edit**, set IPv4 static
`192.168.88.5/24`, gateway `192.168.88.1`, DNS `1.1.1.1`. Klik **Apply Configuration**.

> Jika host memakai DHCP dari router, lakukan reservasi DHCP di router nanti
> (`/ip dhcp-server lease`) agar IP-nya tidak berubah.

---

## Bagian B — Konfigurasi router RB941

> **RouterOS v6.42.12 Anda:** skrip `hap-lite-rb941.rsc` sudah disesuaikan untuk v6 —
> memakai pengecekan `:if ([:len [.. find ..]] = 0)` dan **bukan** `:do … on-error`
> yang tidak tersedia di versi lama. `wireless` sudah menyatu di paket utama v6,
> jadi tidak perlu memasang paket tambahan seperti di v7.

### B1. Reset bersih

**Cara tombol:** tahan tombol **Reset** di belakang, colok daya, lepaskan setelah
lampu LED berkedip (mode tanpa konfigurasi default).

**Cara terminal** (jika masih bisa login):

```
/system reset-configuration no-defaults=yes skip-backup=yes
```

Router restart tanpa IP. Itu normal.

### B2. Masuk dengan Winbox via MAC

1. Colok kabel dari laptop/PC ke **ether2**.
2. Buka **Winbox** → klik tombol `...` (Neighbors) → pilih **MAC address** router.
3. Login: user `admin`, sandi **kosong**.

### B3. Sesuaikan lalu tempel skrip

Buka file [`deploy/mikrotik/hap-lite-rb941.rsc`](../deploy/mikrotik/hap-lite-rb941.rsc),
periksa bagian atas:

```rsc
:local ssid       "Hotspot Voucher"
:local portalIp   "192.168.88.10"
:local proxmoxIp  "192.168.88.5"
```

Buka **Terminal** di Winbox, tempel seluruh isi skrip, Enter. Tunggu sampai `SELESAI`.

Skrip ini mengatur: identitas router, DHCP client di `ether1`, bridge `ether2-4 + wlan1`,
IP gateway, DHCP pool, DNS, NAT, **WiFi terbuka** `Hotspot Voucher`, pengecualian
server portal & host Proxmox, hotspot, walled garden, profil paket, dan firewall dasar.

### B4. Ganti halaman login router

1. Winbox → **Files** → folder **hotspot** → unduh `login.html` sebagai cadangan.
2. Buka [`deploy/mikrotik/login.html`](../deploy/mikrotik/login.html), ganti
   `192.168.88.10:8080` sesuai alamat portal Anda.
3. Klik dua kali `login.html` di Winbox → tempel isi baru → **Save**.

### B5. Amankan router

```
/user set [find name=admin] password="SandiKuatAnda123"
/ip service disable telnet,ftp,www
/ip service set winbox address=192.168.88.0/24
```

### B6. Catatan khusus RouterOS v6.42.12

| Hal | Keterangan |
|---|---|
| Kesesuaian skrip | Semua perintah yang dipakai (`/ip hotspot`, `walled-garden ip`, `user profile`, `security-profile`, `bridge`) tersedia di v6.42 |
| WiFi | `wireless` sudah termasuk di paket utama v6 — tidak perlu unduh paket |
| Upgrade | v6.42.12 (2019) sudah sangat lama dan punya celah keamanan yang sudah diperbaiki di rilis berikutnya. Disarankan naik ke **v6.49.x** (long-term) setelah backup: `System → Packages → Check for Updates` |
| Flash 16 MB | Bila upgrade gagal karena ruang tidak cukup, gunakan **Netinstall** (unduh paket `smips` dari mikrotik.com, netinstall via kabel LAN) |
| Bila tetap di v6.42 | Pastikan firewall dasar terpasang (skrip melakukannya) dan `winbox` hanya dibuka untuk LAN: `/ip service set winbox address=192.168.88.0/24` |
| Sebelum apa pun | Backup: `/system backup save name=sebelum-hotspot` dan `/export file=konfigurasi-awal` |

### B7. Cek cepat

```rsc
/interface bridge port print
/interface wireless print
/ip hotspot print
/ip hotspot walled-garden print
/ip hotspot ip-binding print
/ip address print
```

Semua harus menampilkan entri yang sesuai dengan rencana IP di atas.

---

## Bagian C — Stok voucher & uji

1. Dashboard → **Voucher → + Buat voucher** → pilih paket, jumlah 50 → **Buat**.
2. **Ekspor .rsc** (status *Tersedia*) → salin → tempel di Terminal RouterOS.
3. Cek: `/ip hotspot user print count-only` bertambah.
4. Uji dari HP:
   - Sambungkan ke WiFi **Hotspot Voucher** (tanpa sandi).
   - Notifikasi "Masuk ke jaringan" → portal terbuka otomatis.
   - Pilih paket → **Simulasikan pembayaran** → kode voucher terbit.
   - Tekan **Login Otomatis** → buka `google.com`.

Bila `google.com` terbuka, sistem sudah siap. Tinggal mengaktifkan QRIS sungguhan
(lihat [`PEMBAYARAN.md`](PEMBAYARAN.md) atau langkah ringkas di
[`MULAI_DARI_NOL.md`](MULAI_DARI_NOL.md#5-rekomendasi-pembayaran-untuk-anda-yang-belum-menentukan)).

---

## Bagian D — Kapasitas, perawatan, dan masalah

### Kemampuan RB941

| Aspek | Nilai | Implikasi |
|---|---|---|
| RAM | 32 MB | Nyaman untuk **± 10–20 pengguna aktif** |
| Port | 100 Mbps | Cukup untuk paket 2–10 Mbps |
| WiFi | 2,4 GHz saja | Jangkauan lebih luas, tetapi lebih padat |
| CPU | 650 MHz | Hindari paket di atas 20 Mbps per pengguna |

Bila pelanggan bertambah, pertimbangkan **hAP ac²** (RAM 128 MB, gigabit, dual-band)
atau **hEX + access point** terpisah. Aplikasi tidak perlu diubah.

### Perawatan

```bash
# Backup harian database portal (di dalam container)
sqlite3 /opt/hotspot-qris/data/app.db \
  ".backup '/opt/hotspot-qris/data/backup-$(date +%F).db'"

# Backup router (di Terminal RouterOS)
/system backup save name=sebelum-update
/export file=konfigurasi-router
```

Di Proxmox, aktifkan **Backup** terjadwal untuk container `hotspot-qris`.

### Masalah yang sering muncul

| Gejala | Penyebab | Solusi |
|---|---|---|
| WiFi tidak muncul | Paket `wireless` belum terpasang di RouterOS v7 | System → Packages → unduh `wireless` untuk smips → reboot |
| HP tersambung tapi tidak dapat IP | DHCP tidak jalan di bridge | Pastikan `dhcp-hs` memakai `interface=bridge-hotspot` |
| Portal tidak terbuka | `login.html` belum diganti / walled garden kosong | Ulangi B3–B4, cek `/ip hotspot walled-garden print` |
| Portal terbuka tetapi lambat | RB941 memproses trafik + portal | Pastikan portal di LAN, bukan lewat internet |
| Host Proxmox kehilangan internet setelah hotspot aktif | Host ikut terkurung | Tambahkan `/ip hotspot ip-binding add address=192.168.88.5 type=bypassed` |
| Web UI 8006 tidak bisa dibuka | Sama seperti di atas | Bypass host, atau akses dari `ether` yang bukan bridge hotspot |
| Voucher ditolak saat login | Belum diimpor ke router | Ekspor `.rsc`, tempel, cek `/ip hotspot user print` |
| Dashboard menampilkan "Stok habis" | Semua voucher terjual/terkunci | Buat batch baru dan impor |

---

## Checklist akhir

- [ ] LXC/VM portal hidup otomatis (`systemctl enable hotspot-qris`)
- [ ] IP portal tetap `192.168.88.10`, host Proxmox `192.168.88.5` (keduanya di-bypass)
- [ ] `login.html` router mengarah ke portal
- [ ] WiFi `Hotspot Voucher` terbuka dan menyala
- [ ] Stok voucher sudah diimpor ke router
- [ ] Uji beli + login berhasil dari HP
- [ ] Sandi admin router & dashboard sudah diganti
- [ ] Backup Proxmox terjadwal
