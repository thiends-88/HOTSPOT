# ============================================================
#  Hotspot QRIS — MikroTik hAP lite RB941-2nD
#  Kompatibel RouterOS v6.42+ dan v7 · 4 port · WiFi 2,4 GHz
#  Tempel SELURUH isi file di: Winbox → New Terminal
#  Aman dijalankan ulang: perintah yang sudah ada dilewati
#  (memakai pengecekan, bukan :do/on-error yang tidak ada di v6 lama).
# ============================================================

# ------------------------------------------------------------
# 1. SESUAIKAN BAGIAN INI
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
:if ([:len [/ip dhcp-client find interface=$wanIf]] = 0) do={
  /ip dhcp-client add interface=$wanIf disabled=no comment="IP dari modem/ISP"
  :put "  DHCP client dipasang di $wanIf"
} else={
  :put "  DHCP client sudah ada"
}
# Bila modem di-bridge (PPPoE), ganti dengan:
#   /interface pppoe-client add name=pppoe-out interface=ether1 user="..." password="..." disabled=no
#   lalu ganti out-interface NAT menjadi pppoe-out.

# ------------------------------------------------------------
# 3. BRIDGE LAN (ether2-4 + WiFi)
# ------------------------------------------------------------
:put "== 2/7 Bridge LAN =="
:if ([:len [/interface bridge find name=bridge-hotspot]] = 0) do={
  /interface bridge add name=bridge-hotspot comment="LAN + WiFi pelanggan"
  :put "  bridge dibuat"
} else={ :put "  bridge sudah ada" }

:foreach iface in=$lanIfs do={
  :if ([:len [/interface bridge port find interface=$iface]] = 0) do={
    /interface bridge port add bridge=bridge-hotspot interface=$iface
    :put "  port $iface ditambahkan"
  }
}
:if ([:len [/interface bridge port find interface=$wlanIf]] = 0) do={
  /interface bridge port add bridge=bridge-hotspot interface=$wlanIf
  :put "  WiFi ditambahkan ke bridge"
}

:if ([:len [/ip address find interface=bridge-hotspot]] = 0) do={
  /ip address add address=($lanIp . "/24") interface=bridge-hotspot comment="gateway hotspot"
  :put "  IP gateway $lanIp dipasang"
}

# ------------------------------------------------------------
# 4. DHCP, DNS, NAT
# ------------------------------------------------------------
:put "== 3/7 DHCP, DNS, NAT =="
:if ([:len [/ip pool find name=hs-pool]] = 0) do={ /ip pool add name=hs-pool ranges=$poolRange }
:if ([:len [/ip dhcp-server find name=dhcp-hs]] = 0) do={
  /ip dhcp-server add name=dhcp-hs interface=bridge-hotspot address-pool=hs-pool lease-time=1h disabled=no
}
:if ([:len [/ip dhcp-server network find address=$lanNet]] = 0) do={
  /ip dhcp-server network add address=$lanNet gateway=$lanIp dns-server=($lanIp . ",1.1.1.1")
}
/ip dns set allow-remote-requests=yes servers=1.1.1.1,8.8.8.8
:if ([:len [/ip firewall nat find comment="NAT internet"]] = 0) do={
  /ip firewall nat add chain=srcnat out-interface=$wanIf action=masquerade comment="NAT internet"
}
:put "  selesai"

# ------------------------------------------------------------
# 5. WIFI TERBUKA (akses dikontrol voucher, bukan sandi WiFi)
# ------------------------------------------------------------
:put "== 4/7 WiFi terbuka =="
:if ([:len [/interface wireless find name=$wlanIf]] > 0) do={
  /interface wireless set [find name=$wlanIf] mode=ap ssid=$ssid disabled=no country=indonesia security-profile=default wireless-protocol=802.11 frequency=auto band=2ghz-b/g/n comment="WiFi pelanggan (open)"
  :put "  WiFi aktif: SSID $ssid"
} else={
  :put "  ! menu /interface wireless tidak ada."
  :put "    RouterOS v6: pastikan paket wireless terpasang (System -> Packages)."
}

# ------------------------------------------------------------
# 6. HOTSPOT
# ------------------------------------------------------------
:put "== 5/7 Server hotspot =="
:if ([:len [/ip hotspot profile find name=hsprof1]] = 0) do={
  /ip hotspot profile add name=hsprof1 hotspot-address=$lanIp dns-name=$dnsName html-directory=hotspot login-by=cookie,http-chap,http-pap http-cookie-lifetime=1d
  :put "  profil hsprof1 dibuat"
}
:if ([:len [/ip hotspot find name=hotspot1]] = 0) do={
  /ip hotspot add name=hotspot1 interface=bridge-hotspot address-pool=hs-pool profile=hsprof1 disabled=no
  :put "  server hotspot diaktifkan"
} else={ :put "  server hotspot sudah ada" }

# ------------------------------------------------------------
# 7. PENGECUALIAN PORTAL & PROXMOX + WALLED GARDEN
# ------------------------------------------------------------
:put "== 6/7 Pengecualian portal & Proxmox =="
# Server portal & host Proxmox tidak boleh terkurung hotspot.
:if ([:len [/ip hotspot ip-binding find comment="server portal voucher"]] = 0) do={
  /ip hotspot ip-binding add address=$portalIp type=bypassed comment="server portal voucher"
  :put "  bypass portal $portalIp"
}
:if ([:len $proxmoxIp] > 0) do={
  :if ([:len [/ip hotspot ip-binding find comment="host Proxmox"]] = 0) do={
    /ip hotspot ip-binding add address=$proxmoxIp type=bypassed comment="host Proxmox"
    :put "  bypass Proxmox $proxmoxIp"
  }
}
# Portal harus bisa dibuka SEBELUM pelanggan login.
:if ([:len [/ip hotspot walled-garden ip find comment="portal voucher"]] = 0) do={
  /ip hotspot walled-garden ip add action=accept dst-address=$portalIp comment="portal voucher"
  :put "  walled garden portal"
}

# ------------------------------------------------------------
# 8. PROFIL PAKET & FIREWALL DASAR
# ------------------------------------------------------------
:put "== 7/7 Profil paket & firewall =="
:if ([:len [/ip hotspot user profile find name="1jam"]] = 0)   do={ /ip hotspot user profile add name="1jam"   shared-users=1 rate-limit=2M/2M  session-timeout=1h  keepalive-timeout=5m }
:if ([:len [/ip hotspot user profile find name="3jam"]] = 0)   do={ /ip hotspot user profile add name="3jam"   shared-users=1 rate-limit=3M/3M  session-timeout=3h  keepalive-timeout=5m }
:if ([:len [/ip hotspot user profile find name="6jam"]] = 0)   do={ /ip hotspot user profile add name="6jam"   shared-users=1 rate-limit=4M/4M  session-timeout=6h  keepalive-timeout=5m }
:if ([:len [/ip hotspot user profile find name="1hari"]] = 0)  do={ /ip hotspot user profile add name="1hari"  shared-users=1 rate-limit=5M/5M  session-timeout=1d  keepalive-timeout=5m }
:if ([:len [/ip hotspot user profile find name="7hari"]] = 0)  do={ /ip hotspot user profile add name="7hari"  shared-users=1 rate-limit=5M/5M  session-timeout=7d  keepalive-timeout=5m }
:if ([:len [/ip hotspot user profile find name="1bulan"]] = 0) do={ /ip hotspot user profile add name="1bulan" shared-users=1 rate-limit=8M/8M  session-timeout=30d keepalive-timeout=5m }

# Hanya LAN yang boleh mengakses router; internet tidak.
:if ([:len [/ip firewall filter find comment="blok dari internet"]] = 0) do={
  /ip firewall filter
  add chain=input action=accept connection-state=established,related comment="izinkan balasan"
  add chain=input action=accept protocol=udp dst-port=67-68 comment="izinkan DHCP"
  add chain=input action=accept protocol=icmp comment="izinkan ping"
  add chain=input action=accept in-interface=bridge-hotspot comment="akses dari LAN"
  add chain=input action=drop in-interface=$wanIf comment="blok dari internet"
  :put "  firewall dasar dipasang"
} else={ :put "  firewall dasar sudah ada" }

# ------------------------------------------------------------
# 9. SANDI ADMIN — JALANKAN SENDIRI
# ------------------------------------------------------------
# /user set [find name=admin] password="SandiKuatAnda123"
# /ip service disable telnet,ftp,www
# /ip service set winbox address=192.168.88.0/24

:put ""
:put "SELESAI."
:put "  1) Ganti sandi admin (lihat komentar bagian 9)"
:put "  2) Timpa halaman login: Files -> hotspot -> login.html"
:put "  3) Impor voucher: dashboard -> Voucher -> Ekspor .rsc -> tempel di sini"
:put "  4) Uji: HP ke WiFi '$ssid' -> portal pembelian voucher harus muncul"
