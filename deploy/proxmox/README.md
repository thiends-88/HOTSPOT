# Skrip Proxmox untuk Server Portal

Dua skrip yang membuat pemasangan di Proxmox menjadi sekali jalan.

| Skrip | Dijalankan di | Fungsi |
|---|---|---|
| `create-lxc.sh` | **Host Proxmox** (root) | Membuat LXC Debian 12, IP statis, lalu memasang aplikasi di dalamnya |
| `provision.sh` | **Dalam container/VM Debian** | Memasang Node 22, mengambil kode, menulis `.env`, membuat layanan systemd, dan menyalakan portal |

## Cara pakai (host Proxmox)

```bash
apt install -y git
git clone https://github.com/thiends-88/HOTSPOT.git /root/HOTSPOT
cd /root/HOTSPOT/deploy/proxmox

# IP menyesuaikan rencana jaringan Anda
CT_IP=192.168.88.10/24 CT_GW=192.168.88.1 ADMIN_PASSWORD=SandiKuat123 bash create-lxc.sh
```

Skrip akan:

1. Mengunduh template `debian-12-standard` bila belum ada
2. Membuat LXC `hotspot-qris` (1 core, 1 GB RAM, 8 GB disk, `vmbr0`, IP statis)
3. Memasang Node.js 22 + aplikasi + layanan `systemd hotspot-qris`
4. Menampilkan alamat portal, sandi admin, dan sandi root container

## Menyesuaikan

| Variabel | Default |
|---|---|
| `CTID` | nomor otomatis |
| `CT_HOSTNAME` | `hotspot-qris` |
| `CORES` / `RAM` / `DISK` | `1` / `1024` / `8` |
| `BRIDGE` | `vmbr0` |
| `CT_IP` / `CT_GW` / `CT_DNS` | `192.168.88.10/24` / `192.168.88.1` / `1.1.1.1` |
| `ADMIN_PASSWORD` | acak (ditampilkan di akhir) |
| `PAYMENT_PROVIDER` | `static_qris` |
| `MIKROTIK_MODE` | `pool` |
| `SKIP_PROVISION=1` | hanya membuat container, aplikasi dipasang manual |

Contoh hanya membuat container:

```bash
CT_IP=192.168.88.10/24 SKIP_PROVISION=1 bash create-lxc.sh
```

## Memasang di container/VM yang sudah ada

```bash
REPO_URL=https://github.com/thiends-88/HOTSPOT.git BRANCH=main \
PUBLIC_URL=http://192.168.88.10:8080 ADMIN_PASSWORD=SandiKuat123 \
bash provision.sh
```

Bila `.env` sudah ada, skrip **tidak** menimpanya. Gunakan `FORCE_ENV=1` bila ingin menulis ulang.

Panduan lengkap: [`docs/PASANG_RB941_PROXMOX.md`](../../docs/PASANG_RB941_PROXMOX.md).
