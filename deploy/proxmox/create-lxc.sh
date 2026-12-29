#!/usr/bin/env bash
# ============================================================
#  Buat LXC (Debian 12 atau Ubuntu 24.04) untuk Portal Hotspot QRIS
#  di Proxmox VE. Jalankan di HOST Proxmox sebagai root.
#
#  Cepat:
#     bash create-lxc.sh
#
#  Sesuaikan bila perlu:
#     CT_IP=192.168.88.10/24 CT_GW=192.168.88.1 \
#     ADMIN_PASSWORD=SandiKuat123 bash create-lxc.sh
#
#  Pilih sistem operasi container:
#     CT_TEMPLATE=ubuntu-24.04 bash create-lxc.sh   # Ubuntu 24.04 LTS
#     CT_TEMPLATE=debian-12   bash create-lxc.sh    # bawaan
#
#  Variabel: CTID, CT_HOSTNAME, CORES, RAM, SWAP, DISK, BRIDGE,
#            CT_TEMPLATE, CT_FEATURES, CT_IP, CT_GW, CT_DNS,
#            STORAGE, TEMPLATE_STORAGE, REPO_URL, BRANCH,
#            ADMIN_PASSWORD, PAYMENT_PROVIDER, MIKROTIK_MODE,
#            HOTSPOT_LOGIN_URL, SKIP_PROVISION=1
# ============================================================
set -euo pipefail

CTID="${CTID:-$(pvesh get /cluster/nextid)}"
CT_HOSTNAME="${CT_HOSTNAME:-hotspot-qris}"
CORES="${CORES:-1}"
RAM="${RAM:-1024}"
SWAP="${SWAP:-256}"
DISK="${DISK:-8}"
BRIDGE="${BRIDGE:-vmbr0}"
CT_IP="${CT_IP:-192.168.88.10/24}"
CT_GW="${CT_GW:-192.168.88.1}"
CT_DNS="${CT_DNS:-1.1.1.1}"
CT_TEMPLATE="${CT_TEMPLATE:-debian-12}"
CT_FEATURES="${CT_FEATURES:-}"
REPO_URL="${REPO_URL:-https://github.com/thiends-88/HOTSPOT.git}"
BRANCH="${BRANCH:-main}"
PAYMENT_PROVIDER="${PAYMENT_PROVIDER:-static_qris}"
MIKROTIK_MODE="${MIKROTIK_MODE:-pool}"
HOTSPOT_LOGIN_URL="${HOTSPOT_LOGIN_URL:-http://192.168.88.1/login}"
SKIP_PROVISION="${SKIP_PROVISION:-0}"
PORTAL_HOST="${CT_IP%%/*}"
PUBLIC_URL="${PUBLIC_URL:-http://${PORTAL_HOST}:8080}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-14)}"
ROOT_PASS="${ROOT_PASS:-$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-14)}"

log()  { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m  ! %s\033[0m\n' "$*"; }
die()  { printf '\n\033[1;31m!! %s\033[0m\n' "$*" >&2; exit 1; }
trap 'die "Gagal di baris $LINENO. Periksa pesan di atas."' ERR

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# ---------- pemeriksaan awal ----------
[[ $EUID -eq 0 ]] || die "Jalankan sebagai root di host Proxmox."
command -v pct >/dev/null   || die "Perintah 'pct' tidak ditemukan — ini bukan host Proxmox VE?"
command -v pvesm >/dev/null || die "Perintah 'pvesm' tidak ditemukan."
command -v openssl >/dev/null || die "openssl tidak tersedia."

if pct status "$CTID" >/dev/null 2>&1; then
  die "CTID $CTID sudah dipakai. Hapus/ganti: CTID=105 bash create-lxc.sh"
fi
[[ -x "$SCRIPT_DIR/provision.sh" || -f "$SCRIPT_DIR/provision.sh" ]] || die "provision.sh tidak ditemukan di $SCRIPT_DIR"

log "LXC yang akan dibuat"
cat <<EOF
  CTID            : $CTID
  Hostname        : $CT_HOSTNAME
  Sistem operasi  : $CT_TEMPLATE
  Resource        : ${CORES} core / ${RAM} MB RAM / ${DISK} GB disk
  Jaringan        : $BRIDGE, IP $CT_IP, gateway $CT_GW
  Portal          : $PUBLIC_URL
  Repo            : $REPO_URL ($BRANCH)
EOF

# ---------- storage & template ----------
# Dukungan PVE 6/7/8: coba filter --content dulu, lalu jatuh ke daftar bawaan.
detect_storage() {
  local content="$1"; shift
  local s
  for s in "$@"; do
    [[ -n "$s" ]] || continue
    if pvesm status -storage "$s" >/dev/null 2>&1; then
      printf '%s' "$s"
      return 0
    fi
  done
  return 1
}

if [[ -z "${TEMPLATE_STORAGE:-}" ]]; then
  TEMPLATE_STORAGE="$(pvesm status --content vztmpl 2>/dev/null | awk 'NR>1 && $3=="active" {print $1; exit}')"
fi
if [[ -z "${TEMPLATE_STORAGE:-}" ]]; then
  TEMPLATE_STORAGE="$(detect_storage vztmpl local local-lvm local-zfs || true)"
fi
[[ -n "${TEMPLATE_STORAGE:-}" ]] || die "Tidak ada storage untuk template (vztmpl). Set mis: TEMPLATE_STORAGE=local"
log "Storage template: $TEMPLATE_STORAGE"

if [[ -z "${STORAGE:-}" ]]; then
  STORAGE="$(pvesm status --content rootdir 2>/dev/null | awk 'NR>1 && $3=="active" {print $1; exit}')"
fi
if [[ -z "${STORAGE:-}" ]]; then
  STORAGE="$(detect_storage rootdir local-lvm local local-zfs || true)"
fi
[[ -n "${STORAGE:-}" ]] || die "Tidak ada storage untuk rootfs. Set mis: STORAGE=local-lvm"
log "Storage disk: $STORAGE"

# ---------- pilih template & ostype ----------
# CT_TEMPLATE menerima alias singkat (debian-12, ubuntu-24.04, ...) atau pola
# nama template pveam apa pun (mis. ubuntu-24.04-standard).
case "$CT_TEMPLATE" in
  debian-12|debian12)     TPL_KEY="debian-12-standard";    CT_OSTYPE="debian" ;;
  debian-13|debian13)     TPL_KEY="debian-13-standard";    CT_OSTYPE="debian" ;;
  ubuntu-22.04|ubuntu22)  TPL_KEY="ubuntu-22.04-standard"; CT_OSTYPE="ubuntu" ;;
  ubuntu-24.04|ubuntu24)  TPL_KEY="ubuntu-24.04-standard"; CT_OSTYPE="ubuntu" ;;
  *)
    TPL_KEY="$CT_TEMPLATE"
    case "$CT_TEMPLATE" in
      *ubuntu*)                   CT_OSTYPE="ubuntu" ;;
      *debian*)                   CT_OSTYPE="debian" ;;
      *alpine*)                   CT_OSTYPE="alpine" ;;
      *centos*|*rocky*|*alma*)    CT_OSTYPE="centos" ;;
      *fedora*)                   CT_OSTYPE="fedora" ;;
      *opensuse*)                 CT_OSTYPE="opensuse" ;;
      *archlinux*)                CT_OSTYPE="archlinux" ;;
      *)                          CT_OSTYPE="unmanaged" ;;
    esac
    ;;
esac
log "Sistem operasi container: $CT_OSTYPE ($TPL_KEY)"

# systemd di Ubuntu (dan distro modern lain) butuh keyctl pada container
# unprivileged. Bisa ditimpa lewat CT_FEATURES.
if [[ -z "$CT_FEATURES" ]]; then
  case "$CT_OSTYPE" in
    ubuntu|fedora|centos|opensuse|archlinux) CT_FEATURES="nesting=1,keyctl=1" ;;
    *)                                       CT_FEATURES="nesting=1" ;;
  esac
fi
log "Fitur container: $CT_FEATURES"

TPL_VOLID="$(pvesm list "$TEMPLATE_STORAGE" 2>/dev/null | awk -v pat="$TPL_KEY" 'NR>1 && $1 ~ pat {print $1}' | sort -V | tail -1 || true)"
if [[ -z "$TPL_VOLID" ]]; then
  log "Mengunduh template $TPL_KEY"
  pveam update >/dev/null 2>&1 || warn "pveam update gagal (lanjutkan bila template sudah ada)"
  TPL_NAME="$(pveam available --section system 2>/dev/null | awk -v pat="$TPL_KEY" '$2 ~ pat {print $2}' | sort -V | tail -1)"
  if [[ -z "$TPL_NAME" ]]; then
    echo >&2
    echo "Template '$TPL_KEY' tidak tersedia di daftar pveam. Pilihan yang ada:" >&2
    pveam available --section system 2>/dev/null | awk '{print "  - " $2}' >&2 || true
    die "Unduh manual: pveam download $TEMPLATE_STORAGE <nama-template>"
  fi
  pveam download "$TEMPLATE_STORAGE" "$TPL_NAME" >/dev/null
  TPL_VOLID="${TEMPLATE_STORAGE}:vztmpl/${TPL_NAME}"
fi
log "Template: $TPL_VOLID"

# ---------- buat container ----------
log "Membuat container $CTID"
pct create "$CTID" "$TPL_VOLID" \
  --hostname "$CT_HOSTNAME" \
  --cores "$CORES" --memory "$RAM" --swap "$SWAP" \
  --rootfs "${STORAGE}:${DISK}" \
  --net0 "name=eth0,bridge=${BRIDGE},ip=${CT_IP},gw=${CT_GW}" \
  --nameserver "$CT_DNS" \
  --ostype "$CT_OSTYPE" --unprivileged 1 --features "$CT_FEATURES" \
  --onboot 1 --password "$ROOT_PASS" \
  --description "Portal Hotspot QRIS (captive portal + voucher QRIS)" >/dev/null

log "Menjalankan container"
pct start "$CTID"
for _ in $(seq 1 60); do
  pct exec "$CTID" -- true >/dev/null 2>&1 && break
  sleep 1
done
pct exec "$CTID" -- true >/dev/null 2>&1 || die "Container tidak merespons."

if [[ "$SKIP_PROVISION" == "1" ]]; then
  log "SKIP_PROVISION=1 — aplikasi tidak dipasang."
else
  log "Memasang aplikasi di dalam container (beberapa menit)"
  pct push "$CTID" "$SCRIPT_DIR/provision.sh" /root/provision.sh --perms 755
  pct exec "$CTID" -- env \
    APP_DIR="/opt/hotspot-qris" \
    REPO_URL="$REPO_URL" \
    BRANCH="$BRANCH" \
    PUBLIC_URL="$PUBLIC_URL" \
    ADMIN_PASSWORD="$ADMIN_PASSWORD" \
    PAYMENT_PROVIDER="$PAYMENT_PROVIDER" \
    MIKROTIK_MODE="$MIKROTIK_MODE" \
    HOTSPOT_LOGIN_URL="$HOTSPOT_LOGIN_URL" \
    bash /root/provision.sh
fi

# ---------- ringkasan ----------
echo
echo "============================================================"
echo " LXC $CTID ($CT_HOSTNAME) siap"
echo "------------------------------------------------------------"
echo " Portal pelanggan : ${PUBLIC_URL%/}/"
echo " Dashboard admin  : ${PUBLIC_URL%/}/admin"
echo " Sandi admin      : $ADMIN_PASSWORD"
echo " Sandi root LXC   : $ROOT_PASS"
echo " IP container     : $CT_IP"
echo "------------------------------------------------------------"
echo " Perawatan:"
echo "   pct enter $CTID"
echo "   pct exec $CTID -- systemctl status hotspot-qris"
echo "   pct exec $CTID -- journalctl -u hotspot-qris -n 50"
echo "============================================================"
echo
echo "Langkah berikutnya:"
echo "  1) Buka portal di browser: ${PUBLIC_URL%/}/admin  (sandi di atas)"
echo "  2) Konfigurasi router: deploy/mikrotik/hap-lite-rb941-kantor.rsc atau hap-lite-rb941.rsc"
echo "  3) Bypass IP host Proxmox di router (lihat dokumen)"
