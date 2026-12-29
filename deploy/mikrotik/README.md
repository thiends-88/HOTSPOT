# File Siap Pakai untuk MikroTik

Dua file di folder ini mempercepat pemasangan:

| File | Fungsi |
|---|---|
| `setup-hotspot.rsc` | Skrip konfigurasi awal: bridge, IP, DHCP, NAT, hotspot, walled garden, profil paket. Tempel di **Winbox → New Terminal**. |
| `login.html` | Halaman login router yang langsung mengalihkan pelanggan ke portal pembelian voucher. Timpa `login.html` di folder `hotspot` pada router. |

## Urutan pemakaian

1. **Sesuaikan** bagian atas `setup-hotspot.rsc` (nama interface, IP server portal).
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
