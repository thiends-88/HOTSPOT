# ============================================================
#  Hotspot QRIS — MikroTik hAP lite RB941-2nD
#  RouterOS v6 / v7 · 4 port (ether1-4) · WiFi 2,4 GHz (wlan1)
#  Tempel SELURUH isi file di: Winbox → New Terminal
#  Aman dijalankan ulang (perintah yang sudah ada dilewati).
# ============================================================

# ------------------------------------------------------------
# 1. SESUAIKAN
# ------------------------------------------------------------
:local wanIf      "ether1"
:local lanIfs     {"ether2";"ether3";"ether4"}
:local wlanIf     "wlan1"
:local ssid       "Hotspot Voucher"
:local lanIp      "192.168.88.1"
:local lanNet     "192.168.88.0/24"
:local poolRange  "192.168.88.50-192.168.88.254"
:local portalIp   "192.168.88.10"
:local proxmoxIp  "192.168.88.5"
:local dnsName    "wifi.hotspot.local"
:local deviceName "Hotspot-RB941"

# ------------------------------------------------------------
# 2. IDENTITAS & IP DARI MODEM
# ------------------------------------------------------------
:put "== 1/7 Identitas & WAN =="
/system identity set name=$deviceName
:do { /ip dhcp-client add interface=$wanIf disabled=no comment="IP dari modem/ISP" } on-error={ :put "  DHCP client sudah ada" }
# Jika modem di-bridge (PPPoE), gunakan:
#   /interface pppoe-client add name=pppoe-out interface=ether1 user="..." password="..." disabled=no
#   lalu ganti out-interface NAT menjadi pppoe-out.

# ------------------------------------------------------------
# 3. BRIDGE LAN (ether2-4 + WiFi)
# ------------------------------------------------------------
:put "== 2/7 Bridge LAN =="
:do { /interface bridge add name=bridge-hotspot comment="LAN + WiFi pelanggan" } on-error={ :put "  bridge sudah ada" }
:foreach iface in=$lanIfs do={ :do { /interface bridge port add bridge=bridge-hotspot interface=$iface } on-error={ :put "  port sudah ada" } }
:do { /interface bridge port add bridge=bridge-hotspot interface=$wlanIf } on-error={ :put "  WiFi sudah terdaftar" }
:do { /ip address add address=($lanIp . "/24") interface=bridge-hotspot comment="gateway hotspot" } on-error={ :put "  IP gateway sudah ada" }

:put "== 3/7 DHCP, DNS, NAT =="
:do { /ip pool add name=hs-pool ranges=$poolRange } on-error={ :put "  pool sudah ada" }
:do { /ip dhcp-server add name=dhcp-hs interface=bridge-hotspot address-pool=hs-pool lease-time=1h disabled=no } on-error={ :put "  DHCP server sudah ada" }
:do { /ip dhcp-server network add address=$lanNet gateway=$lanIp dns-server=($lanIp . ",1.1.1.1") } on-error={ :put "  network DHCP sudah ada" }
/ip dns set allow-remote-requests=yes servers=1.1.1.1,8.8.8.8
:do { /ip firewall nat add chain=srcnat out-interface=$wanIf action=masquerade comment="NAT internet" } on-error={ :put "  NAT sudah ada" }

# ------------------------------------------------------------
# 4. WIFI TERBUKA (akses dikontrol voucher, bukan sandi WiFi)
# ------------------------------------------------------------
:put "== 4/7 WiFi terbuka =="
:if ([:len [/interface wireless find name=$wlanIf]] > 0) do={
  /interface wireless set [find name=$wlanIf] mode=ap ssid=$ssid disabled=no country=indonesia security-profile=default wireless-protocol=802.11 frequency=auto band=2ghz-b/g/n comment="WiFi pelanggan (open)"
  :put "  WiFi aktif: SSID $ssid"
} else={
  :put "  ! /interface wireless tidak tersedia."
  :put "    RouterOS v7: pasang paket 'wireless' (System -> Packages -> wireless), lalu reboot."
}

# ------------------------------------------------------------
# 5. HOTSPOT
# ------------------------------------------------------------
:put "== 5/7 Server hotspot =="
:do { /ip hotspot profile add name=hsprof1 hotspot-address=$lanIp dns-name=$dnsName html-directory=hotspot login-by=cookie,http-chap,http-pap http-cookie-lifetime=1d } on-error={ :put "  profil hotspot sudah ada" }
:do { /ip hotspot add name=hotspot1 interface=bridge-hotspot address-pool=hs-pool profile=hsprof1 disabled=no } on-error={ :put "  server hotspot sudah ada" }

# ------------------------------------------------------------
# 6. PENGECUALIAN SERVER PORTAL & HOST PROXMOX + WALLED GARDEN
# ------------------------------------------------------------
:put "== 6/7 Pengecualian portal & Proxmox =="
# Server portal & host Proxmox tidak boleh terkurung hotspot.
:do { /ip hotspot ip-binding add address=$portalIp type=bypassed comment="server portal voucher" } on-error={ :put "  bypass portal sudah ada" }
:if ([:len $proxmoxIp] > 0) do={
  :do { /ip hotspot ip-binding add address=$proxmoxIp type=bypassed comment="host Proxmox" } on-error={ :put "  bypass Proxmox sudah ada" }
}
# Portal harus bisa dibuka SEBELUM pelanggan login.
:do { /ip hotspot walled-garden ip add action=accept dst-address=$portalIp comment="portal voucher" } on-error={ :put "  walled garden sudah ada" }
:do { /ip hotspot walled-garden ip add action=accept dst-address=$portalIp dst-port=8080 protocol=tcp comment="portal voucher (port)" } on-error={ :put "  walled garden port sudah ada" }

# ------------------------------------------------------------
# 7. PROFIL PAKET & FIREWALL DASAR
# ------------------------------------------------------------
:put "== 7/7 Profil paket & firewall =="
:do { /ip hotspot user profile add name=1jam   shared-users=1 rate-limit=2M/2M  session-timeout=1h  keepalive-timeout=5m } on-error={ }
:do { /ip hotspot user profile add name=3jam   shared-users=1 rate-limit=3M/3M  session-timeout=3h  keepalive-timeout=5m } on-error={ }
:do { /ip hotspot user profile add name=6jam   shared-users=1 rate-limit=4M/4M  session-timeout=6h  keepalive-timeout=5m } on-error={ }
:do { /ip hotspot user profile add name=1hari  shared-users=1 rate-limit=5M/5M  session-timeout=1d  keepalive-timeout=5m } on-error={ }
:do { /ip hotspot user profile add name=7hari  shared-users=1 rate-limit=5M/5M  session-timeout=7d  keepalive-timeout=5m } on-error={ }
:do { /ip hotspot user profile add name=1bulan shared-users=1 rate-limit=8M/8M  session-timeout=30d keepalive-timeout=5m } on-error={ }

# Hanya LAN yang boleh mengakses router; internet tidak.
:if ([:len [/ip firewall filter find comment="blok dari internet"]] = 0) do={
  /ip firewall filter
  add chain=input action=accept connection-state=established,related comment="izinkan balasan"
  add chain=input action=accept protocol=udp dst-port=67-68 comment="izinkan DHCP"
  add chain=input action=accept protocol=icmp comment="izinkan ping"
  add chain=input action=accept in-interface=bridge-hotspot comment="akses dari LAN"
  add chain=input action=drop in-interface=$wanIf comment="blok dari internet"
  :put "  firewall dasar dipasang"
}

# ------------------------------------------------------------
# 8. SANDI ADMIN — WAJIB DIGANTI SENDIRI
# ------------------------------------------------------------
# /user set [find name=admin] password="SandiKuatAnda123"
# /ip service disable telnet,ftp,www
# /ip service set winbox address=192.168.88.0/24

:put ""
:put "SELESAI."
:put "  1) Ganti sandi admin (lihat komentar bagian 8)"
:put "  2) Timpa halaman login: Files -> hotspot -> login.html"
:put "  3) Impor voucher: dashboard -> Voucher -> Ekspor .rsc -> tempel di sini"
:put "  4) Uji: HP ke WiFi '$ssid' -> portal pembelian voucher harus muncul"
