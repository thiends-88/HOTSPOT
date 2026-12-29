# ============================================================
#  Hotspot QRIS — konfigurasi awal MikroTik RouterOS v7
#  Tempel SELURUH isi file ini di: Winbox → New Terminal
#  Skrip aman dijalankan ulang: perintah yang sudah ada akan dilewati.
#  Uji dulu di router cadangan bila memungkinkan.
# ============================================================

# ------------------------------------------------------------
# 1. SESUAIKAN BAGIAN INI
# ------------------------------------------------------------
:local wanIf     "ether1"                     # port ke internet/modem
:local lanIf1    "ether2"                     # port ke WiFi/switch pelanggan
:local lanIf2    "ether3"                     # (opsional) port LAN kedua
:local lanIp     "192.168.88.1"               # gateway hotspot
:local lanNet    "192.168.88.0/24"
:local poolRange "192.168.88.20-192.168.88.254"
:local portalIp  "192.168.88.10"              # IP server portal (harus tetap!)
:local dnsName   "wifi.hotspot.local"         # nama yang muncul di popup login

# Jika router punya WiFi (hAP / cAP / wAP), tambahkan interface WiFi ke bridge
# SETELAH skrip ini selesai, contoh:
#   v7 : /interface bridge port add bridge=bridge-hotspot interface=wifi1
#   v6 : /interface bridge port add bridge=bridge-hotspot interface=wlan1

# ------------------------------------------------------------
# 2. JARINGAN DASAR
# ------------------------------------------------------------
:put "== 1/6 Bridge & alamat LAN =="
:do { /interface bridge add name=bridge-hotspot comment="LAN + WiFi pelanggan" } on-error={ :put "  bridge sudah ada" }
:do { /interface bridge port add bridge=bridge-hotspot interface=$lanIf1 } on-error={ :put "  port $lanIf1 sudah terdaftar" }
:do { /interface bridge port add bridge=bridge-hotspot interface=$lanIf2 } on-error={ :put "  port $lanIf2 sudah terdaftar" }
:do { /ip address add address=($lanIp . "/24") interface=bridge-hotspot comment="gateway hotspot" } on-error={ :put "  IP gateway sudah ada" }

:put "== 2/6 DHCP pelanggan =="
:do { /ip pool add name=hs-pool ranges=$poolRange } on-error={ :put "  pool sudah ada" }
:do {
  /ip dhcp-server add name=dhcp-hs interface=bridge-hotspot address-pool=hs-pool lease-time=1h disabled=no
} on-error={ :put "  DHCP server sudah ada" }
:do {
  /ip dhcp-server network add address=$lanNet gateway=$lanIp dns-server=($lanIp . ",1.1.1.1")
} on-error={ :put "  network DHCP sudah ada" }

:put "== 3/6 DHCP client, DNS & NAT internet =="
:do { /ip dhcp-client add interface=$wanIf disabled=no comment="IP dari modem/ISP" } on-error={ :put "  DHCP client sudah ada" }
/ip dns set allow-remote-requests=yes servers=1.1.1.1,8.8.8.8
:do {
  /ip firewall nat add chain=srcnat out-interface=$wanIf action=masquerade comment="NAT internet"
} on-error={ :put "  NAT sudah ada" }

# ------------------------------------------------------------
# 3. HOTSPOT
# ------------------------------------------------------------
:put "== 4/6 Server hotspot =="
:do {
  /ip hotspot profile add name=hsprof1 hotspot-address=$lanIp dns-name=$dnsName \
      html-directory=hotspot login-by=cookie,http-chap,http-pap http-cookie-lifetime=1d
} on-error={ :put "  profil hotspot sudah ada" }

:do {
  /ip hotspot add name=hotspot1 interface=bridge-hotspot address-pool=hs-pool \
      profile=hsprof1 disabled=no
} on-error={ :put "  server hotspot sudah ada" }

# Server portal TIDAK boleh terkurung hotspot: ia perlu internet untuk menerima
# notifikasi pembayaran dan menyajikan QR.
:do {
  /ip hotspot ip-binding add address=$portalIp type=bypassed comment="server portal voucher"
} on-error={ :put "  ip-binding portal sudah ada" }

# Halaman portal harus bisa dibuka SEBELUM pelanggan login (walled garden).
:do {
  /ip hotspot walled-garden ip add action=accept dst-address=$portalIp comment="portal voucher"
} on-error={ :put "  walled garden sudah ada" }
:do {
  /ip hotspot walled-garden ip add action=accept dst-address=$portalIp dst-port=8080 protocol=tcp comment="portal voucher (port)"
} on-error={ :put "  walled garden port sudah ada" }

# ------------------------------------------------------------
# 5. PROFIL PAKET (opsional)
# ------------------------------------------------------------
# Aplikasi sudah menulis rate-limit & limit-uptime pada tiap user voucher,
# jadi profil ini hanya untuk pengaturan dari sisi router. Nama profil harus
# sama dengan kolom "Profil hotspot RouterOS" di dashboard bila ingin dipakai.
:put "== 6/6 Profil paket contoh =="
:do { /ip hotspot user profile add name=1jam   shared-users=1 rate-limit=2M/2M  session-timeout=1h  keepalive-timeout=5m } on-error={ :put "  1jam sudah ada" }
:do { /ip hotspot user profile add name=3jam   shared-users=1 rate-limit=3M/3M  session-timeout=3h  keepalive-timeout=5m } on-error={ :put "  3jam sudah ada" }
:do { /ip hotspot user profile add name=6jam   shared-users=1 rate-limit=5M/5M  session-timeout=6h  keepalive-timeout=5m } on-error={ :put "  6jam sudah ada" }
:do { /ip hotspot user profile add name=1hari  shared-users=1 rate-limit=5M/5M  session-timeout=1d  keepalive-timeout=5m } on-error={ :put "  1hari sudah ada" }
:do { /ip hotspot user profile add name=7hari  shared-users=1 rate-limit=5M/5M  session-timeout=7d  keepalive-timeout=5m } on-error={ :put "  7hari sudah ada" }
:do { /ip hotspot user profile add name=1bulan shared-users=1 rate-limit=10M/10M session-timeout=30d keepalive-timeout=5m } on-error={ :put "  1bulan sudah ada" }

# ------------------------------------------------------------
# 6. PENGAMANAN DASAR (opsional, sesuaikan)
# ------------------------------------------------------------
# Blokir akses pengaturan router dari internet (buka komentar bila yakin):
# /ip firewall filter
# add chain=input action=accept connection-state=established,related
# add chain=input action=accept protocol=udp dst-port=67-68
# add chain=input action=accept in-interface=bridge-hotspot
# add chain=input action=drop in-interface=$wanIf comment="blok dari internet"

:put ""
:put "SELESAI. Langkah berikutnya:"
:put "  1) Timpa halaman login: Files -> hotspot -> login.html (pakai file deploy/mikrotik/login.html)"
:put "  2) Impor voucher: dashboard -> Voucher -> Ekspor .rsc -> tempel di Terminal"
:put "  3) Uji: sambungkan HP ke WiFi, halaman pembelian voucher harus muncul"
