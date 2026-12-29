# File Siap Pakai untuk MikroTik

Dua file di folder ini mempercepat pemasangan:

| File | Fungsi |
|---|---|
| `hap-lite-rb941-kantor.rsc` | **Varian jaringan kantor**: portal di LXC `172.23.0.133:8080`, router tetap membuat hotspot `192.168.88.0/24`. Walled garden diarahkan ke portal, tanpa `ip-binding` bypass. |
| `hap-lite-rb941.rsc` | **Khusus hAP lite RB941-2nD (portal di dalam jaringan hotspot)**: 4 port + WiFi terbuka, DHCP client di `ether1`, bypass server portal & host Proxmox. |
| `setup-hotspot.rsc` | Versi umum: bridge, IP, DHCP, NAT, hotspot, walled garden, profil paket. |
| `login-kantor.html` | Pengalih portal untuk skenario kantor (`http://172.23.0.133:8080/`). Timpa `login.html` di folder `hotspot`. |
| `login.html` | Pengalih portal versi lama (server di `192.168.88.x`). |

Pilih panduan sesuai jaringan:

| Kondisi | Panduan |
|---|---|
| Portal di **jaringan kantor** (IP lain, mis. `172.23.0.133`), router membuat subnet hotspot sendiri | [`docs/PASANG_RB941_JARINGAN_KANTOR.md`](../../docs/PASANG_RB941_JARINGAN_KANTOR.md) |
| Portal di **dalam** jaringan hotspot (`192.168.88.10`) | [`docs/PASANG_RB941_PROXMOX.md`](../../docs/PASANG_RB941_PROXMOX.md) |

## Urutan pemakaian

1. **Sesuaikan** bagian atas skrip yang dipakai (`hap-lite-rb941-kantor.rsc` bila portal
   di jaringan kantor, `hap-lite-rb941.rsc` untuk RB941 dengan portal di dalam hotspot,
   atau `setup-hotspot.rsc` untuk tipe lain): nama interface, SSID, IP server portal.
2. Tempel seluruh isi skrip di Terminal RouterOS. Tunggu sampai muncul `SELESAI`.
   - Router dengan WiFi: tambahkan interface WiFi ke bridge:
     `/interface bridge port add bridge=bridge-hotspot interface=wifi1`
3. Buka **Files → hotspot**, unduh `login.html` bawaan sebagai cadangan, lalu timpa
   dengan file `login.html` dari folder ini (ganti IP portalnya lebih dulu).
4. Dari dashboard portal: **Voucher → Ekspor .rsc**, tempel hasilnya di Terminal
   untuk membuat user hotspot.
5. Uji: sambungkan HP ke WiFi → portal pembelian harus terbuka.

## Detail penting

- IP server portal **harus tetap** (`192.168.88.10` pada contoh, atau `172.23.0.133`
  pada varian kantor). Atur IP statis di server, atau buat DHCP lease statis di router.
- Walled garden hanya mengizinkan alamat portal itu saja. Kalau IP portal berubah,
  pelanggan akan melihat halaman error sampai skrip dijalankan ulang dengan IP baru.
- Skrip menambahkan `ip-binding bypassed` untuk IP portal, karena server butuh akses
  internet (menerima notifikasi pembayaran) tanpa login.
- Walled garden mengizinkan semua perangkat membuka portal **sebelum** login.
- Jangan menjalankan skrip dua kali pada router yang sama (akan muncul error
  "already exists" — aman diabaikan, tetapi lebih rapi jika dijalankan sekali).

Panduan lengkap langkah demi langkah: [`docs/MULAI_DARI_NOL.md`](../../docs/MULAI_DARI_NOL.md).

## Catatan skenario kantor

Kalau portal dipasang di jaringan kantor (LXC `172.23.0.133`, gateway `172.23.0.129`),
jangan pakai `hap-lite-rb941.rsc`: skrip itu menganggap server portal berada di
`192.168.88.0/24` sehingga pelanggan tidak akan pernah bisa membuka portal. Gunakan
`hap-lite-rb941-kantor.rsc` + `login-kantor.html`, dan set `MIKROTIK_MODE=pool` di
server portal (mode API tidak bisa menyeberang NAT kantor).
