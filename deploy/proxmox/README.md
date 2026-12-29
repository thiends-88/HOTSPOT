# Skrip Proxmox untuk Server Portal

Dua skrip yang membuat pemasangan di Proxmox menjadi sekali jalan.

| Skrip | Dijalankan di | Fungsi |
|---|---|---|
| `create-lxc.sh` | **Host Proxmox** (root) | Membuat LXC (Debian 12/13 atau Ubuntu 22.04/24.04), IP statis, lalu memasang aplikasi di dalamnya |
| `provision.sh` | **Dalam container/VM** (Debian/Ubuntu) | Memasang Node 22, mengambil kode, menulis `.env`, membuat layanan systemd, dan menyalakan portal |

## Cara pakai (host Proxmox)

```bash
apt install -y git
git clone https://github.com/thiends-88/HOTSPOT.git /root/HOTSPOT
cd /root/HOTSPOT/deploy/proxmox

# IP menyesuaikan rencana jaringan Anda
CT_IP=192.168.88.10/24 CT_GW=192.168.88.1 ADMIN_PASSWORD=SandiKuat123 bash create-lxc.sh

# Ingin Ubuntu 24.04 sebagai sistem operasi container?
CT_TEMPLATE=ubuntu-24.04 \
CT_IP=172.23.0.133/28 CT_GW=172.23.0.129 \
ADMIN_PASSWORD=SandiKuat123 bash create-lxc.sh
```

Skrip akan:

1. Mengunduh template yang dipilih (`debian-12-standard` bawaan) bila belum ada
2. Membuat LXC `hotspot-qris` (1 core, 1 GB RAM, 8 GB disk, `vmbr0`, IP statis)
3. Memasang Node.js 22 + aplikasi + layanan `systemd hotspot-qris`
4. Menampilkan alamat portal, sandi admin, dan sandi root container

## Pilihan sistem operasi container

| `CT_TEMPLATE` | Template pveam | `--ostype` | Catatan |
|---|---|---|---|
| `debian-12` *(default)* | `debian-12-standard` | `debian` | Paling ringan, jalur yang paling sering diuji |
| `debian-13` | `debian-13-standard` | `debian` | Bila template tersedia di repo Proxmox Anda |
| `ubuntu-24.04` | `ubuntu-24.04-standard` | `ubuntu` | LTS sampai 2029; otomatis memakai `keyctl=1` |
| `ubuntu-22.04` | `ubuntu-22.04-standard` | `ubuntu` | Alternatif LTS |
| pola lain | mis. `ubuntu-24.04-standard` | ditebak dari nama | Untuk distro lain yang tersedia di `pveam` |

`CT_TEMPLATE` boleh diisi alias singkat (`ubuntu-24.04`) **atau** nama template
pveam apa adanya; `--ostype` ditebak otomatis dari namanya.

Penyesuaian khusus Ubuntu (sudah ditangani skrip):

- `--features nesting=1,keyctl=1` dipakai otomatis — tanpa `keyctl`, `systemd`
  di container *unprivileged* tidak mau jalan dan `systemctl status hotspot-qris`
  akan gagal.
- `provision.sh` memeriksa DNS lebih dulu. Di LXC Ubuntu 24.04, `systemd-resolved`
  kerap gagal start sehingga `resolv.conf` menunjuk `127.0.0.53` dan `apt` tidak
  bisa me-resolve domain; skrip menonaktifkan resolved lalu menulis nameserver
  yang benar. Matikan perbaikan ini dengan `SKIP_DNS_FIX=1`.
- Node.js **tidak** diambil dari repo Ubuntu (di sana hanya v18). Skrip memasang
  Node 22 dari NodeSource dan berhenti dengan pesan jelas bila hasilnya < v22.

## Menyesuaikan

| Variabel | Default |
|---|---|
| `CTID` | nomor otomatis |
| `CT_HOSTNAME` | `hotspot-qris` |
| `CORES` / `RAM` / `DISK` | `1` / `1024` / `8` |
| `BRIDGE` | `vmbr0` |
| `CT_TEMPLATE` | `debian-12` (pilihan: `ubuntu-24.04`, `debian-13`, …) |
| `CT_FEATURES` | otomatis (`nesting=1`, ditambah `keyctl=1` untuk Ubuntu) |
| `CT_IP` / `CT_GW` / `CT_DNS` | `192.168.88.10/24` / `192.168.88.1` / `1.1.1.1` |
| `ADMIN_PASSWORD` | acak (ditampilkan di akhir) |
| `PAYMENT_PROVIDER` | `static_qris` |
| `MIKROTIK_MODE` | `pool` |
| `SKIP_PROVISION=1` | hanya membuat container, aplikasi dipasang manual |

Contoh hanya membuat container:

```bash
CT_IP=192.168.88.10/24 SKIP_PROVISION=1 bash create-lxc.sh
CT_TEMPLATE=ubuntu-24.04 CT_IP=172.23.0.133/28 CT_GW=172.23.0.129 SKIP_PROVISION=1 bash create-lxc.sh
```

## Memasang di container/VM yang sudah ada

```bash
REPO_URL=https://github.com/thiends-88/HOTSPOT.git BRANCH=main \
PUBLIC_URL=http://192.168.88.10:8080 ADMIN_PASSWORD=SandiKuat123 \
bash provision.sh
```

Bila `.env` sudah ada, skrip **tidak** menimpanya. Gunakan `FORCE_ENV=1` bila ingin menulis ulang.

Panduan lengkap: [`docs/PASANG_RB941_PROXMOX.md`](../../docs/PASANG_RB941_PROXMOX.md).
