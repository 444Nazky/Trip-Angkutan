#!/usr/bin/env bash
# =============================================================================
#  logs.sh
#  Read Trip Angkutan server logs (Docker Compose).
#
#  This script changes nothing; it only displays container logs.
#  Use ./restart.sh to restart services and ./rebuild.sh to build images.
#
#  Usage:
#      ./logs.sh                        # LIVE API log (new lines only)
#      ./logs.sh web                    # LIVE web log (admin + mobile)
#      ./logs.sh db                     # LIVE PostgreSQL log
#      ./logs.sh all                    # LIVE all services
#      ./logs.sh api -n 500             # last 500 lines, then keep following
#      ./logs.sh api -n 200 --no-follow # history only, then exit
#      ./logs.sh api --since 30m        # last 30 minutes, then keep following
#      ./logs.sh --list                 # container status
#
#  Services:
#      api | server     API intranet (default)
#      web              Web admin + mobile
#      db               PostgreSQL
#      rest             PostgREST
#      backup           Database backup
#      all              Every service above
#
#  Options:
#      -f, --follow         Follow live (default; Ctrl+C to stop)
#      -n, --tail N         History lines; use "all" for every line
#          --since TIME     Start time, e.g. 10m, 2h, 2026-11-30T08:00:00
#      -t, --timestamps     Show Docker timestamps
#      -l, --list           Show container status and exit
#      -h, --help           Show this help
# =============================================================================
set -uo pipefail

BASE="$(cd "$(dirname "$0")" && pwd)"
COMPOSE_FILE="$BASE/docker-compose.yml"

TARGET=""
TAIL=0
TAIL_SET=0
SINCE=""
FOLLOW=1
TIMESTAMPS=0
LIST_ONLY=0

usage() {
    cat <<'EOF'
logs.sh - Trip Angkutan server logs

Usage:
    ./logs.sh                        LIVE API log (new lines only)
    ./logs.sh web                    LIVE web log (admin + mobile)
    ./logs.sh db                     LIVE PostgreSQL log
    ./logs.sh all                    LIVE all services
    ./logs.sh api -n 500             last 500 lines, then keep following
    ./logs.sh api -n 200 --no-follow history only, then exit
    ./logs.sh api --since 30m        last 30 minutes, then keep following
    ./logs.sh --list                 container status

Services:
    api | server     API intranet (default)
    web              Web admin + mobile
    db               PostgreSQL
    rest             PostgREST
    backup           Database backup
    all              Every service above

Options:
    -f, --follow         Follow live (default; Ctrl+C to stop)
    -n, --tail N         History lines; use "all" for every line
        --since TIME     Start time, e.g. 10m, 2h, 2026-11-30T08:00:00
    -t, --timestamps     Show Docker timestamps
    -l, --list           Show container status and exit
    -h, --help           Show this help
EOF
}

die() {
    echo "[X] $*" >&2
    exit 1
}

# ── Parse arguments ──────────────────────────────────────────────────────────

while [ $# -gt 0 ]; do
    case "$1" in
        -f|--follow)
            FOLLOW=1
            ;;
        --no-follow)
            FOLLOW=0
            ;;
        -n|--tail)
            [ $# -ge 2 ] || die "Option $1 requires a line count."
            TAIL="$2"
            TAIL_SET=1
            shift
            ;;
        --tail=*)
            TAIL="${1#*=}"
            TAIL_SET=1
            ;;
        --since)
            [ $# -ge 2 ] || die "Option $1 requires a time value, e.g. 30m or 2h."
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
            echo "Unknown option: $1" >&2
            echo "Run --help to see available options." >&2
            exit 2
            ;;
        *)
            [ -z "$TARGET" ] || die "Only one service can be selected. Use 'all' for every service."
            TARGET="$1"
            ;;
    esac
    shift
done

# Remaining arguments after `--` are treated as a service name.
if [ $# -gt 0 ]; then
    [ -z "$TARGET" ] || die "Only one service can be selected."
    TARGET="$1"
fi

case "$TAIL" in
    all) ;;
    ''|*[!0-9]*) die "Value for --tail must be a number, e.g. -n 200, or 'all'." ;;
esac

# ── Service map ──────────────────────────────────────────────────────────────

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
        LABEL="Database backup"
        ;;
    all)
        # Deliberate order: web, API, database, PostgREST, backup.
        SERVICES=(web api-intranet db rest db-backup)
        LABEL="All services"
        ;;
    *)
        die "Unknown service: ${TARGET}. Choose: api, web, db, rest, backup, all."
        ;;
esac

[ -f "$COMPOSE_FILE" ] || die "docker-compose.yml not found in $BASE."

# ── Docker detection (same approach as restart.sh) ───────────────────────────

if [ "$(id -u)" -eq 0 ]; then
    DOCKER="docker"
elif docker info > /dev/null 2>&1; then
    DOCKER="docker"
elif sudo -n true 2>/dev/null; then
    DOCKER="sudo -n docker"
else
    DOCKER="sudo docker"
    if [ ! -t 0 ]; then
        echo "[!] No TTY and sudo requires a password; Docker commands may fail."
    fi
fi

# Run docker safely for both "docker" and "sudo -n docker".
run_docker() {
    if [ "$DOCKER" = "docker" ]; then
        docker "$@"
    else
        $DOCKER "$@"
    fi
}

if ! run_docker info > /dev/null 2>&1; then
    die "Docker is not accessible. Ensure the daemon is running and the user has permission, or run: sudo ./logs.sh"
fi

print_list() {
    echo "== Trip Angkutan container status =="
    printf "  %-14s %-16s %-12s %s\n" "SERVICE" "CONTAINER" "STATUS" "HEALTH"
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
            printf "  %-14s %-16s %-12s %s\n" "$label" "$container" "not found" "-"
        else
            state="${info%%|*}"
            health="${info##*|}"
            printf "  %-14s %-16s %-12s %s\n" "$label" "$container" "$state" "$health"
        fi
    done
    echo
    echo "  Read logs : ./logs.sh <service>"
    echo "  Follow    : ./logs.sh <service> -f"
}

if [ "$LIST_ONLY" -eq 1 ]; then
    print_list
    exit 0
fi

# ── Header ───────────────────────────────────────────────────────────────────

echo "=========================================="
echo "      TRIP ANGKUTAN SERVER LOGS           "
echo "=========================================="
echo " Host     : $(hostname 2>/dev/null || echo '-')"
echo " Time     : $(date '+%Y-%m-%d %H:%M:%S %Z')"
echo " Service  : $LABEL"
echo " Container: ${SERVICES[*]}"
if [ "$TAIL_SET" -eq 1 ]; then
    if [ "$TAIL" = "all" ]; then
        echo " History  : all lines${SINCE:+ since $SINCE}"
    else
        echo " History  : last $TAIL lines${SINCE:+ since $SINCE}"
    fi
elif [ -n "$SINCE" ]; then
    echo " History  : since $SINCE"
else
    echo " History  : none - starting from new lines"
fi
echo " Mode     : $([ "$FOLLOW" -eq 1 ] && echo 'live follow (Ctrl+C to stop)' || echo 'print once and exit')"
if git -C "$BASE" rev-parse --git-dir > /dev/null 2>&1; then
    echo " Commit   : $(git -C "$BASE" log --oneline -1 2>/dev/null || echo '-')"
fi
echo "=========================================="
echo

# ── Stream logs ──────────────────────────────────────────────────────────────

LOG_ARGS=(logs)
# tail=0 means new lines only. Without an explicit tail, --since must not be
# overridden by tail=0 or the requested history would never appear.
if [ "$TAIL_SET" -eq 1 ]; then
    LOG_ARGS+=("--tail=$TAIL")
elif [ -z "$SINCE" ]; then
    LOG_ARGS+=("--tail=0")
fi
[ "$TIMESTAMPS" -eq 1 ] && LOG_ARGS+=(--timestamps)
[ -n "$SINCE" ] && LOG_ARGS+=("--since=$SINCE")
[ "$FOLLOW" -eq 1 ] && LOG_ARGS+=(--follow)
LOG_ARGS+=("${SERVICES[@]}")

run_docker compose -f "$COMPOSE_FILE" "${LOG_ARGS[@]}"
STATUS=$?

echo
if [ "$FOLLOW" -eq 1 ]; then
    echo "[OK] Stopped following logs."
else
    echo "[OK] Finished displaying $LABEL logs."
fi
echo "     Other logs: ./logs.sh <api|web|db|rest|backup|all>"
exit "$STATUS"
