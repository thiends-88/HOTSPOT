# File Siap Pakai untuk MikroTik

Dua file di folder ini mempercepat pemasangan:

| File | Fungsi |
|---|---|
| `hap-lite-rb941.rsc` | **Khusus hAP lite RB941-2nD**: 4 port + WiFi terbuka, DHCP client di `ether1`, bypass server portal & host Proxmox. |
| `setup-hotspot.rsc` | Versi umum: bridge, IP, DHCP, NAT, hotspot, walled garden, profil paket. |
| `login.html` | Halaman login router yang mengalihkan pelanggan ke portal pembelian voucher. Timpa `login.html` di folder `hotspot`. |

Untuk perangkat RB941 + server Proxmox, ikuti panduan khusus:
[`docs/PASANG_RB941_PROXMOX.md`](../../docs/PASANG_RB941_PROXMOX.md).

## Urutan pemakaian

1. **Sesuaikan** bagian atas skrip yang dipakai (`hap-lite-rb941.rsc` untuk RB941,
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

- IP server portal **harus tetap** (`192.168.88.10` pada contoh). Atur IP statis di
  server, atau buat DHCP lease statis di router.
- Skrip menambahkan `ip-binding bypassed` untuk IP portal, karena server butuh akses
  internet (menerima notifikasi pembayaran) tanpa login.
- Walled garden mengizinkan semua perangkat membuka portal **sebelum** login.
- Jangan menjalankan skrip dua kali pada router yang sama (akan muncul error
  "already exists" — aman diabaikan, tetapi lebih rapi jika dijalankan sekali).

Panduan lengkap langkah demi langkah: [`docs/MULAI_DARI_NOL.md`](../../docs/MULAI_DARI_NOL.md).
