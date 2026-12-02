#!/usr/bin/env bash
# =============================================================================
#  logs.sh
#  Baca log layanan server Trip Angkutan (Docker Compose).
#
#  Script ini tidak mengubah apa pun: hanya menampilkan log container.
#  Gunakan ./restart.sh untuk menyalakan ulang dan ./rebuild.sh untuk build.
#
#  Pemakaian:
#      ./logs.sh                       # LIVE log API (baris baru saja)
#      ./logs.sh web                   # LIVE log web (admin + mobile)
#      ./logs.sh db                    # LIVE log PostgreSQL
#      ./logs.sh all                   # LIVE semua layanan
#      ./logs.sh api -n 500            # 500 baris terakhir, tetap live
#      ./logs.sh api -n 200 --no-follow # riwayat saja lalu keluar
#      ./logs.sh api --since 30m       # log 30 menit terakhir, tetap live
#      ./logs.sh --list                # status semua container
#
#  Pilihan layanan:
#      api | server     API intranet (default)
#      web              Web admin + mobile
#      db               PostgreSQL
#      rest             PostgREST
#      backup           Backup database
#      all              Semua layanan di atas
#
#  Opsi:
#      -f, --follow         Ikuti log realtime (default; Ctrl+C berhenti)
#      -n, --tail N         Jumlah baris riwayat (default 0 = baris baru saja)
#          --since WAKTU    Sejak kapan, contoh 10m, 2h, 2026-11-30T08:00:00
#      -t, --timestamps     Tampilkan timestamp Docker
#      -l, --list           Daftar status container lalu keluar
#      -h, --help           Tampilkan bantuan ini
# =============================================================================
set -uo pipefail

BASE="$(cd "$(dirname "$0")" && pwd)"
COMPOSE_FILE="$BASE/docker-compose.yml"

TARGET=""
TAIL=0
SINCE=""
FOLLOW=1
TIMESTAMPS=0
LIST_ONLY=0

usage() {
    sed -n '2,34p' "$0" | sed 's/^#  \{0,1\}//; s/^#$//'
}

die() {
    echo "[X] $*" >&2
    exit 1
}

# ── Baca argumen ──────────────────────────────────────────────────────────────

while [ $# -gt 0 ]; do
    case "$1" in
        -f|--follow)
            FOLLOW=1
            ;;
        --no-follow)
            FOLLOW=0
            ;;
        -n|--tail)
            [ $# -ge 2 ] || die "Opsi $1 butuh nilai jumlah baris."
            TAIL="$2"
            shift
            ;;
        --tail=*)
            TAIL="${1#*=}"
            ;;
        --since)
            [ $# -ge 2 ] || die "Opsi $1 butuh nilai waktu, contoh 30m atau 2h."
            SINCE="$2"
            shift
            ;;
        --since=*)
            SINCE="${1#*=}"
            ;;
        -t|--timestamps)
            TIMESTAMPS=1
            ;;
        -l|--list)
            LIST_ONLY=1
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        --)
            shift
            break
            ;;
        -*)
            echo "Opsi tidak dikenal: $1" >&2
            echo "Pakai --help untuk melihat daftar opsi." >&2
            exit 2
            ;;
        *)
            [ -z "$TARGET" ] || die "Hanya satu layanan yang bisa dipilih. Pakai 'all' untuk semua."
            TARGET="$1"
            ;;
    esac
    shift
done

# Sisa argumen setelah `--` diperlakukan sebagai nama layanan.
if [ $# -gt 0 ]; then
    [ -z "$TARGET" ] || die "Hanya satu layanan yang bisa dipilih."
    TARGET="$1"
fi

case "$TAIL" in
    ''|*[!0-9]*) die "Nilai --tail harus angka, contoh: -n 200." ;;
esac

# ── Peta layanan ──────────────────────────────────────────────────────────────

SERVICES=()
LABEL=""

if [ "$LIST_ONLY" -eq 1 ]; then
    TARGET="all"
fi

case "${TARGET:-api}" in
    api|server|api-intranet)
        SERVICES=(api-intranet)
        LABEL="API intranet"
        ;;
    web|admin|mobile)
        SERVICES=(web)
        LABEL="Web admin + mobile"
        ;;
    db|database)
        SERVICES=(db)
        LABEL="PostgreSQL"
        ;;
    rest|postgrest)
        SERVICES=(rest)
        LABEL="PostgREST"
        ;;
    backup|db-backup)
        SERVICES=(db-backup)
        LABEL="Backup database"
        ;;
    all|semua)
        # Urutan sengaja: web dulu, lalu API, database, PostgREST, backup.
        SERVICES=(web api-intranet db rest db-backup)
        LABEL="Semua layanan"
        ;;
    *)
        die "Layanan tidak dikenal: ${TARGET}. Pilihan: api, web, db, rest, backup, all."
        ;;
esac

[ -f "$COMPOSE_FILE" ] || die "docker-compose.yml tidak ditemukan di $BASE."

# ── Deteksi Docker (sama seperti restart.sh) ─────────────────────────────────

if [ "$(id -u)" -eq 0 ]; then
    DOCKER="docker"
elif docker info > /dev/null 2>&1; then
    DOCKER="docker"
elif sudo -n true 2>/dev/null; then
    DOCKER="sudo -n docker"
else
    DOCKER="sudo docker"
    if [ ! -t 0 ]; then
        echo "[!] Menjalankan tanpa TTY dan sudo butuh password - perintah docker bisa gagal."
    fi
fi

# Jalankan docker dengan aman untuk bentuk "docker" maupun "sudo -n docker".
run_docker() {
    if [ "$DOCKER" = "docker" ]; then
        docker "$@"
    else
        $DOCKER "$@"
    fi
}

if ! run_docker info > /dev/null 2>&1; then
    die "Docker tidak bisa diakses. Pastikan daemon berjalan dan user punya izin, atau jalankan: sudo ./logs.sh"
fi

print_list() {
    echo "== Status container Trip Angkutan =="
    printf "  %-14s %-16s %-12s %s\n" "LAYANAN" "CONTAINER" "STATUS" "HEALTH"
    local pair label container info state health
    for pair in \
        "Web|trip-web" \
        "API|trip-api" \
        "PostgreSQL|trip-db" \
        "PostgREST|trip-rest" \
        "Backup|trip-db-backup"
    do
        label="${pair%%|*}"
        container="${pair##*|}"
        info="$(run_docker inspect --format '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}}' "$container" 2>/dev/null)"
        if [ -z "$info" ]; then
            printf "  %-14s %-16s %-12s %s\n" "$label" "$container" "tidak ada" "-"
        else
            state="${info%%|*}"
            health="${info##*|}"
            printf "  %-14s %-16s %-12s %s\n" "$label" "$container" "$state" "$health"
        fi
    done
    echo
    echo "  Baca log : ./logs.sh <layanan>"
    echo "  Ikuti    : ./logs.sh <layanan> -f"
}

if [ "$LIST_ONLY" -eq 1 ]; then
    print_list
    exit 0
fi

# ── Header ────────────────────────────────────────────────────────────────────

echo "=========================================="
echo "        LOG SERVER TRIP ANGKUTAN          "
echo "=========================================="
echo " Host     : $(hostname 2>/dev/null || echo '-')"
echo " Waktu    : $(date '+%Y-%m-%d %H:%M:%S %Z')"
echo " Layanan  : $LABEL"
echo " Container: ${SERVICES[*]}"
if [ "$TAIL" -eq 0 ] && [ -z "$SINCE" ]; then
    echo " Riwayat  : tidak ada - mulai dari baris baru"
else
    echo " Riwayat  : $TAIL baris terakhir${SINCE:+ sejak $SINCE}"
fi
echo " Mode     : $([ "$FOLLOW" -eq 1 ] && echo 'ikuti realtime (Ctrl+C berhenti)' || echo 'tampilkan lalu keluar')"
if git -C "$BASE" rev-parse --git-dir > /dev/null 2>&1; then
    echo " Commit   : $(git -C "$BASE" log --oneline -1 2>/dev/null || echo '-')"
fi
echo "=========================================="
echo

# ── Tampilkan log ─────────────────────────────────────────────────────────────

LOG_ARGS=(logs "--tail=$TAIL")
[ "$TIMESTAMPS" -eq 1 ] && LOG_ARGS+=(--timestamps)
[ -n "$SINCE" ] && LOG_ARGS+=("--since=$SINCE")
[ "$FOLLOW" -eq 1 ] && LOG_ARGS+=(--follow)
LOG_ARGS+=("${SERVICES[@]}")

run_docker compose -f "$COMPOSE_FILE" "${LOG_ARGS[@]}"
STATUS=$?

echo
if [ "$FOLLOW" -eq 1 ]; then
    echo "[OK] Berhenti mengikuti log."
else
    echo "[OK] Selesai menampilkan log $LABEL."
fi
echo "     Log lain : ./logs.sh <api|web|db|rest|backup|all>"
exit "$STATUS"
