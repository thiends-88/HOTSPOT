# Pasang RB941 + Portal di Jaringan Kantor (172.23.0.128/28)

Skenario ini dipakai bila **server portal (LXC Proxmox) berada di jaringan kantor**,
sedangkan pelanggan WiFi berada di jaringan hotspot milik RB941.

```
 Internet
    │
 Jaringan kantor 172.23.0.128/28
    ├── Proxmox host       172.23.0.130   (contoh — sesuaikan)
    └── LXC portal          172.23.0.133:8080   ← walled garden
    │
 [RB941] ether1 (WAN, DHCP dari kantor: 172.23.0.13x/28, gateway 172.23.0.129)
    │
    ├── ether2–4  ──┐
    └── WiFi        ┴── 192.168.88.0/24 (pelanggan, NAT keluar lewat ether1)
```

Pelanggan (192.168.88.x) membuka portal `http://172.23.0.133:8080` **melewati NAT
router**. Karena itu IP portal harus dimasukkan ke **walled garden** — kalau tidak,
MikroTik akan terus membelokkan pelanggan ke halaman login.

---

## Peta alamat 172.23.0.128/28

| | Alamat |
|---|---|
| Network | `172.23.0.128` |
| Gateway kantor | `172.23.0.129` |
| Rentang host | `172.23.0.130 – 172.23.0.142` |
| Broadcast | `172.23.0.143` |

| Perangkat | IP yang dipakai | Catatan |
|---|---|---|
| Proxmox host | `172.23.0.130` (contoh) | Harus satu subnet, gateway `.129` |
| LXC portal | `172.23.0.133/28` | Rencana Anda — valid |
| RB941 WAN | otomatis dari DHCP kantor | Kalau statis, pakai `.13x` yang kosong |

> **/28 hanya berisi 14 alamat host.** Sebelum memakai `.133`, pastikan tidak
> dipakai perangkat lain dan tidak masuk pool DHCP kantor:
> ```bash
> ping -c2 172.23.0.133        # harus "Destination Host Unreachable" / timeout
> arp -a | grep 172.23.0.133   # seharusnya kosong
> ```
> Bila ragu, minta admin jaringan mengeluarkan `.133` (dan `.130`) dari pool DHCP.

---

## Bagian A — LXC portal

### A1. Set IP container

Bila container sudah dibuat dengan IP lain (mis. `192.168.88.10`):

```bash
# di host Proxmox
pct set <CTID> --net0 name=eth0,bridge=vmbr0,ip=172.23.0.133/28,gw=172.23.0.129
pct reboot <CTID>
```

Ingin container **Ubuntu 24.04** alih-alih Debian? Bila membuat lewat `create-lxc.sh`,
tambahkan `CT_TEMPLATE=ubuntu-24.04` — skrip mengatur `--ostype ubuntu` dan
`keyctl=1` (wajib agar `systemd` jalan di LXC unprivileged); `provision.sh` juga
memperbaiki DNS container bila `systemd-resolved` gagal, dan tetap memasang
Node 22 dari NodeSource (repo Ubuntu hanya punya v18).

Bila membuat baru, langsung pakai IP kantor:

```bash
cd /root/HOTSPOT/deploy/proxmox
CT_IP=172.23.0.133/28 CT_GW=172.23.0.129 CT_DNS=1.1.1.1 \
ADMIN_PASSWORD=SandiKuatAnda123 bash create-lxc.sh
```

> Host Proxmox juga harus berada di `172.23.0.128/28` dengan gateway `172.23.0.129`,
> dan `vmbr0` tersambung ke jaringan kantor.

### A2. Verifikasi di dalam container

```bash
pct enter <CTID>

ip -4 addr show eth0        # harus 172.23.0.133/28
ip route                    # default via 172.23.0.129
ping -c2 172.23.0.129       # gateway kantor
ping -c2 1.1.1.1            # internet
curl -I https://github.com  # untuk apt/npm
curl -s http://127.0.0.1:8080/healthz
```

### A3. Sesuaikan `.env`

```bash
nano /opt/hotspot-qris/.env
```

```env
PUBLIC_URL=http://172.23.0.133:8080
HOTSPOT_LOGIN_URL=http://192.168.88.1/login
MIKROTIK_MODE=pool
PAYMENT_PROVIDER=static_qris
```

`HOTSPOT_LOGIN_URL` tetap `192.168.88.1` karena tombol **Login Otomatis** dibuka
oleh **browser pelanggan** (yang berada di jaringan hotspot), bukan oleh server.

```bash
systemctl restart hotspot-qris
systemctl status hotspot-qris --no-pager
```

### A4. Buka dari jaringan kantor

```bash
curl -s http://172.23.0.133:8080/healthz
```

Lalu di browser kantor: `http://172.23.0.133:8080/admin`.

Bila ping bisa tetapi HTTP gagal:

- Firewall Proxmox: `pve-firewall status` — bila `enabled`, izinkan port 8080
  ke container (`/etc/pve/firewall/<CTID>.fw`).
- Firewall di dalam container: `nft list ruleset` / `iptables -L` (biasanya kosong
  pada Debian/Ubuntu baru).
- Pastikan aplikasi mendengarkan di semua antarmuka: `ss -lntp | grep 8080`
  → `0.0.0.0:8080` (aplikasi ini memang bind ke `0.0.0.0`).

---

## Bagian B — Router RB941

### B1. Jalankan skrip varian kantor

File: [`deploy/mikrotik/hap-lite-rb941-kantor.rsc`](../deploy/mikrotik/hap-lite-rb941-kantor.rsc)

Sesuaikan bagian atas:

```rsc
:local portalIp   "172.23.0.133"
:local proxmoxIp  "172.23.0.130"
```

Lalu tempel seluruh isi di **Winbox → New Terminal**. Skrip mengatur:

- DHCP client di `ether1` (IP dari jaringan kantor)
- bridge `ether2-4 + wlan1` → `192.168.88.1/24` + DHCP pool pelanggan
- NAT masquerade ke `ether1`
- WiFi terbuka `Hotspot Voucher`
- hotspot + profil paket
- **walled garden** ke `172.23.0.133:8080` (dan opsional `172.23.0.130:8006`)
- firewall dasar

> Pada skenario ini **tidak** dipakai `ip-binding bypassed`, karena `172.23.0.133`
> bukan perangkat di dalam jaringan hotspot. Yang berlaku hanya walled garden.

### B2. Ganti halaman login

Pakai [`deploy/mikrotik/login.html`](../deploy/mikrotik/login.html)
(alamat portal sudah `172.23.0.133:8080`).

Winbox → **Files → hotspot** → unduh `login.html` lama sebagai cadangan →
klik dua kali `login.html` → tempel isi file baru → **Save**.

### B3. Cek di router

```rsc
/ip dhcp-client print                  # ether1 mendapat IP 172.23.0.13x
/ip route print                        # default via 172.23.0.129
/interface bridge port print           # ether2-4 + wlan1
/ip hotspot print
/ip hotspot walled-garden ip print     # harus ada 172.23.0.133
```

Uji dari router sendiri:

```rsc
/tool fetch url="http://172.23.0.133:8080/healthz" mode=http
```

Bila gagal dengan pesan *"connection refused"*, masalahnya di server/firewall;
bila *"no route"*, masalahnya di WAN router.

---

## Bagian C — Uji dari pelanggan

1. HP → WiFi **Hotspot Voucher** → notifikasi "Masuk ke jaringan" → portal terbuka.
2. Pilih paket → **Simulasikan pembayaran** → kode voucher terbit.
3. **Login Otomatis** → `google.com` terbuka.
4. Di laptop kantor: cek pesanan muncul di **Transaksi**.

Bila portal tidak muncul, buka manual `http://172.23.0.133:8080` dari HP —
kalau ini berhasil tetapi redirect otomatis gagal, berarti `login.html` belum diganti.

Uji konektivitas berlapis:

| Uji | Perintah | Arti bila berhasil |
|---|---|---|
| L3 ke portal | dari HP: `ping 172.23.0.133` | **Tidak berlaku** — hotspot memblokir ICMP sebelum login |
| HTTP ke portal | dari HP: buka `http://172.23.0.133:8080` | walled garden benar |
| Router → portal | `/tool fetch url=…` | WAN + server sehat |
| Pelanggan internet | buka `google.com` setelah login | voucher & NAT benar |

---

## Bagian D — Batasan skenario ini

| Hal | Dampak | Penanganan |
|---|---|---|
| Semua pelanggan tampil sebagai **satu IP** (IP WAN router) karena NAT | Kolom IP di menu Transaksi berisi IP router; pembatas pesanan dihitung **per MAC** (dikirim `login.html` lewat `?mac=`) — sudah diterapkan di aplikasi | Tidak perlu tindakan; MAC asli tersimpan di pesanan |
| Mode `MIKROTIK_MODE=api` | Tidak bisa — `192.168.88.1` tidak dapat dijangkau dari jaringan kantor | Tetap `pool` + impor `.rsc` |
| Midtrans/Tripay (webhook) | Tidak bisa tanpa alamat publik/HTTPS | Gunakan `static_qris` (verifikasi manual) |
| Trafik portal melewati jaringan kantor | Sedikit menambah hop & beban | Cukup untuk puluhan pelanggan |
| `/28` hanya 14 host | Perangkat kantor + Proxmox + LXC berbagi alamat | Pastikan `.133` & `.130` bebas |

### Opsi jangka panjang (bila mode API/IP asli dibutuhkan)

Bila Proxmox punya **NIC kedua**: sambungkan ke `ether3` RB941, buat `vmbr1`,
lalu beri LXC **IP kedua** `192.168.88.10/24`:

```bash
pct set <CTID> --net1 name=eth1,bridge=vmbr1,ip=192.168.88.10/24
```

Portal lalu bisa diakses langsung dari jaringan hotspot (`http://192.168.88.10:8080`)
sementara manajemen tetap di `172.23.0.133`. Keuntungan: mode API bisa dipakai,
IP pelanggan terlihat benar, dan walled garden tidak diperlukan lagi.

---

## Checklist

- [ ] `172.23.0.133` bebas dan tidak masuk pool DHCP kantor
- [ ] Proxmox host `172.23.0.130/28`, gateway `172.23.0.129`
- [ ] LXC: `ip route` → default via `.129`, `curl` internet berhasil
- [ ] `.env`: `PUBLIC_URL=http://172.23.0.133:8080`, `MIKROTIK_MODE=pool`
- [ ] Skrip router varian kantor dijalankan, `ether1` mendapat IP kantor
- [ ] `/ip hotspot walled-garden ip print` menampilkan `172.23.0.133`
- [ ] `login.html` router sudah diganti dengan berkas dari `deploy/mikrotik/login.html`
- [ ] HP pelanggan: portal terbuka → voucher → login → internet
- [ ] `.env` admin password & `SESSION_SECRET` sudah diganti
- [ ] Voucher diimpor (`/ip hotspot user print count-only`)

---

## Bila masih gagal

Kirimkan hasil perintah berikut agar cepat ditelusuri:

```rsc
# dari router
/ip dhcp-client print detail
/ip route print detail
/ip hotspot walled-garden ip print
/tool fetch url="http://172.23.0.133:8080/healthz" mode=http
```

```bash
# dari dalam LXC
ip -4 addr show; ip route; curl -s http://127.0.0.1:8080/healthz
systemctl status hotspot-qris --no-pager
journalctl -u hotspot-qris -n 30 --no-pager
```
