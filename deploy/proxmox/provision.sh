#!/usr/bin/env bash
# ============================================================
#  Pasang & jalankan Portal Hotspot QRIS di dalam Debian/Ubuntu
#  (LXC atau VM). Dijalankan sebagai root.
#
#  Contoh:
#    REPO_URL=https://github.com/thiends-88/HOTSPOT.git \
#    BRANCH=main \
#    PUBLIC_URL=http://192.168.88.10:8080 \
#    ADMIN_PASSWORD=SandiKuat123 \
#    bash provision.sh
#
#  Variabel opsional:
#    APP_DIR (default /opt/hotspot-qris)
#    PAYMENT_PROVIDER (default static_qris) | mock | midtrans | tripay
#    MIKROTIK_MODE (default pool) | api
#    HOTSPOT_LOGIN_URL (default http://192.168.88.1/login)
#    FORCE_ENV=1  -> tulis ulang .env walau sudah ada
# ============================================================
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/hotspot-qris}"
REPO_URL="${REPO_URL:-https://github.com/thiends-88/HOTSPOT.git}"
BRANCH="${BRANCH:-main}"
PUBLIC_URL="${PUBLIC_URL:-http://192.168.88.10:8080}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-$(head -c 32 /dev/urandom | base64 | tr -d '/+=' | cut -c1-14)}"
PAYMENT_PROVIDER="${PAYMENT_PROVIDER:-static_qris}"
MIKROTIK_MODE="${MIKROTIK_MODE:-pool}"
HOTSPOT_LOGIN_URL="${HOTSPOT_LOGIN_URL:-http://192.168.88.1/login}"
FORCE_ENV="${FORCE_ENV:-0}"

log() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m  ! %s\033[0m\n' "$*"; }

[[ $EUID -eq 0 ]] || { echo "Jalankan sebagai root." >&2; exit 1; }

# ---------- 1. paket dasar ----------
log "Memasang paket dasar"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl git ca-certificates openssl sqlite3 iproute2 >/dev/null

# ---------- 2. Node.js 22 ----------
NODE_MAJOR=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
fi
if [[ "$NODE_MAJOR" -lt 22 ]]; then
  log "Memasang Node.js 22 (NodeSource)"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
log "Node.js $(node -v) siap"

# ---------- 3. ambil kode ----------
if [[ -d "$APP_DIR/.git" ]]; then
  log "Memperbarui kode di $APP_DIR"
  git -C "$APP_DIR" fetch --all --quiet || true
  git -C "$APP_DIR" checkout "$BRANCH" --quiet
  git -C "$APP_DIR" pull --ff-only --quiet || warn "Tidak bisa pull; memakai kode yang ada"
else
  log "Mengambil kode dari $REPO_URL ($BRANCH)"
  rm -rf "$APP_DIR"
  git clone --branch "$BRANCH" --depth 1 "$REPO_URL" "$APP_DIR" --quiet
fi

# ---------- 4. .env ----------
if [[ ! -f "$APP_DIR/.env" || "$FORCE_ENV" == "1" ]]; then
  log "Menulis .env"
  SECRET="$(openssl rand -hex 32)"
  cat > "$APP_DIR/.env" <<EOF
# Dibuat otomatis oleh provision.sh
PORT=8080
PUBLIC_URL=$PUBLIC_URL
DB_PATH=data/app.db
ADMIN_PASSWORD=$ADMIN_PASSWORD
SESSION_SECRET=$SECRET
PAYMENT_PROVIDER=$PAYMENT_PROVIDER
PAYMENT_TIMEOUT_MINUTES=15
QRIS_STATIC_PAYLOAD=
MIDTRANS_SERVER_KEY=
MIDTRANS_IS_PRODUCTION=false
TRIPAY_API_KEY=
TRIPAY_PRIVATE_KEY=
TRIPAY_MERCHANT_CODE=
TRIPAY_IS_PRODUCTION=false
MIKROTIK_MODE=$MIKROTIK_MODE
MIKROTIK_HOST=192.168.88.1
MIKROTIK_PORT=8728
MIKROTIK_USER=hotspot-api
MIKROTIK_PASSWORD=
MIKROTIK_HOTSPOT_PROFILE=default
HOTSPOT_LOGIN_URL=$HOTSPOT_LOGIN_URL
SITE_NAME=Hotspot WiFi
EOF
  chmod 600 "$APP_DIR/.env"
else
  warn ".env sudah ada — tidak ditimpa (pakai FORCE_ENV=1 bila ingin menulis ulang)"
fi

# ---------- 5. pengguna & izin ----------
log "Menyiapkan pengguna layanan"
id -u hotspot >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin hotspot
mkdir -p "$APP_DIR/data"
chown -R hotspot:hotspot "$APP_DIR"
chmod 700 "$APP_DIR/data"

# ---------- 6. dependensi ----------
log "Memasang dependensi aplikasi"
cd "$APP_DIR"
npm ci --omit=dev --no-audit --no-fund --quiet

# ---------- 7. layanan ----------
if command -v systemctl >/dev/null 2>&1; then
  log "Mendaftarkan layanan systemd"
  # Sesuaikan path bila APP_DIR bukan lokasi bawaan
  sed "s#/opt/hotspot-qris#${APP_DIR}#g" "$APP_DIR/deploy/hotspot-qris.service" \
      > /etc/systemd/system/hotspot-qris.service
  systemctl daemon-reload
  systemctl enable hotspot-qris >/dev/null 2>&1 || true
  systemctl restart hotspot-qris
else
  warn "systemd tidak tersedia — menjalankan portal dengan nohup"
  mkdir -p "$APP_DIR/data"
  ( cd "$APP_DIR" && nohup node --disable-warning=ExperimentalWarning src/server.js \
      >> "$APP_DIR/data/portal.log" 2>&1 & echo $! > "$APP_DIR/data/portal.pid" )
fi

# ---------- 8. pemeriksaan ----------
log "Menunggu portal siap"
OK=0
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8080/healthz >/dev/null 2>&1; then OK=1; break; fi
  sleep 1
done

if [[ "$OK" != "1" ]]; then
  echo
  echo "Portal gagal dijalankan. Periksa log berikut:" >&2
  if command -v systemctl >/dev/null 2>&1; then
    journalctl -u hotspot-qris -n 40 --no-pager >&2 || true
  else
    tail -n 40 "$APP_DIR/data/portal.log" >&2 || true
  fi
  exit 1
fi

IP_ADDR="$(hostname -I | awk '{print $1}')"
PORTAL_URL="${PUBLIC_URL%/}"
echo
echo "============================================================"
echo " Portal Hotspot QRIS aktif"
echo "------------------------------------------------------------"
echo " Portal pelanggan : ${PORTAL_URL%/}"
echo " Dashboard admin  : ${PORTAL_URL%/}/admin"
echo " Sandi admin      : (lihat /opt/hotspot-qris/.env -> ADMIN_PASSWORD)"
echo " IP container     : ${IP_ADDR:-tidak diketahui}"
echo " Kode aplikasi    : $(git -C "$APP_DIR" rev-parse --short HEAD 2>/dev/null || echo '-')"
echo "------------------------------------------------------------"
echo " Perintah berguna:"
echo "   systemctl status hotspot-qris"
echo "   journalctl -u hotspot-qris -f"
echo "   nano $APP_DIR/.env && systemctl restart hotspot-qris"
echo "============================================================"
