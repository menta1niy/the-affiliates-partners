#!/usr/bin/env bash
# Single coordinated API + static release for the Partners Mini App.
# Invocation by an operator through the existing Windows Termius desktop session.
# Only the Partners backend and Partners public static symlink are changed.
set -euo pipefail
umask 077

COMMIT="${1:?Usage: install-three-stage-release.sh full40sha extracted-repo-root}"
SOURCE="${2:?Provide the exact extracted immutable source directory}"
[[ "$EUID" -eq 0 ]] || { echo "Root required" >&2; exit 1; }
[[ "$COMMIT" =~ ^[0-9a-f]{40}$ ]] || { echo "Expected a full pinned Git commit SHA" >&2; exit 1; }
[[ -d "$SOURCE/server" && -d "$SOURCE/database" && -f "$SOURCE/web/index.html" &&
   -f "$SOURCE/web/admin/index.html" && -f "$SOURCE/web/app.js" &&
   -f "$SOURCE/web/admin/admin.js" && -f "$SOURCE/web/style.css" ]] ||
  { echo "Source tree incomplete" >&2; exit 1; }

ROOT=/opt/the-affiliates-partners
PUBLIC=/var/www/theaffiliates-partners
RELEASES=/var/www/theaffiliates-partners.releases
MARKER=/var/www/theaffiliates-partners.deployed
SERVICE=ta-partners-api
LOCK=/run/lock/the-affiliates-partners-combined.lock
SERVICE_HEALTH=http://127.0.0.1:8788/api/health
HTTPS_ROOT=https://82-148-243-63.sslip.io/partners
NEW_STATIC="$RELEASES/$COMMIT"
BACKUP="/root/ta-three-stage-${COMMIT:0:12}-$(date -u +%Y%m%dT%H%M%SZ)"

exec 9>"$LOCK"
flock -n 9 || { echo "Another combined release is running" >&2; exit 1; }
test -L "$PUBLIC" || { echo "Refusing to replace non-symlink public directory" >&2; exit 1; }
OLD_STATIC="$(readlink -f "$PUBLIC")"
test -d "$OLD_STATIC"
OLD_SHA="$(cat "$MARKER" 2>/dev/null || true)"
[[ "$OLD_SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "Invalid existing deployed marker" >&2; exit 1; }
[[ "$COMMIT" != "$OLD_SHA" && ! -e "$NEW_STATIC" ]] ||
  { echo "Release already active or static target already exists" >&2; exit 1; }
[[ ! -e "$PUBLIC.next" && ! -L "$PUBLIC.next" &&
   ! -e "$PUBLIC.rollback" && ! -L "$PUBLIC.rollback" ]] ||
  { echo "Stale public cutover link detected; refusing deployment" >&2; exit 1; }
test -f "$ROOT/.env.local"
test -d "$ROOT/.venv"
command -v pg_dump >/dev/null
command -v pg_restore >/dev/null
command -v rsync >/dev/null

install -d -m 0700 "$BACKUP"
printf '%s\n' "$OLD_SHA" > "$BACKUP/previous-sha"
printf '%s\n' "$OLD_STATIC" > "$BACKUP/previous-static"
cp -a "$ROOT/server" "$ROOT/database" "$BACKUP/"
cp -a "$ROOT/.env.local" "$BACKUP/dot-env-local"
cp -a /etc/the-affiliates-partners/partners.env "$BACKUP/partners-systemd-env"
echo "BACKUP_DIR=$BACKUP"

# A consistent, partners-only PostgreSQL archive is checked by restoring it in
# an isolated temporary database. No CRM public schema data is read or changed.
sudo -u postgres pg_dump -Fc -n partners the_affiliates > "$BACKUP/partners.dump"
test -s "$BACKUP/partners.dump"
test "$(head -c 5 "$BACKUP/partners.dump")" = PGDMP
pg_restore --list "$BACKUP/partners.dump" > "$BACKUP/pg-catalog.txt"
grep -q finance_withdrawals "$BACKUP/pg-catalog.txt"
RESTORE_DB="ta_three_stage_verify_${COMMIT:0:12}"
sudo -u postgres createdb "$RESTORE_DB"
cleanup_restore() {
  sudo -u postgres dropdb --if-exists "$RESTORE_DB" >/dev/null 2>&1 || true
}
trap cleanup_restore EXIT
sudo -u postgres pg_restore --no-owner --no-acl -d "$RESTORE_DB" < "$BACKUP/partners.dump"
ORIGINAL_COUNTS="$(sudo -u postgres psql -d the_affiliates -X -Atqc 'SELECT (SELECT count(*) FROM partners.finance_accruals),(SELECT count(*) FROM partners.finance_withdrawals),(SELECT count(*) FROM partners.referral_rewards)')"
RESTORED_COUNTS="$(sudo -u postgres psql -d "$RESTORE_DB" -X -Atqc 'SELECT (SELECT count(*) FROM partners.finance_accruals),(SELECT count(*) FROM partners.finance_withdrawals),(SELECT count(*) FROM partners.referral_rewards)')"
[[ "$ORIGINAL_COUNTS" == "$RESTORED_COUNTS" ]] ||
  { echo "Backup restore mismatch; refusing release" >&2; exit 1; }
SENSITIVE="$(sudo -u postgres psql -d the_affiliates -X -Atqc "SELECT count(*) FROM partners.finance_withdrawals WHERE payout_details_encrypted!=''")"
[[ "$SENSITIVE" == 0 ]] ||
  { echo "Legacy recipient records exist: review manual backup-first scrub before release" >&2; exit 1; }
cleanup_restore
trap - EXIT
echo "PG_BACKUP_RESTORE_OK count_triplet=$ORIGINAL_COUNTS sha256=$(sha256sum "$BACKUP/partners.dump" | cut -d' ' -f1)"

# Prepare static assets and verify backend syntax before touching live files.
install -d -m 0755 "$NEW_STATIC"
rsync -a --delete "$SOURCE/web/" "$NEW_STATIC/"
chown -R root:www-data "$NEW_STATIC"
find "$NEW_STATIC" -type d -exec chmod 0755 {} +
find "$NEW_STATIC" -type f -exec chmod 0644 {} +
"$ROOT/.venv/bin/python" -m py_compile "$SOURCE/server/api.py" "$SOURCE/server/finance.py" \
  "$SOURCE/server/mvp.py" "$SOURCE/server/offer_workflow.py" "$SOURCE/database/postgres.py"
test -s "$NEW_STATIC/courier-affiliates.svg"
echo "STATIC_STAGED=$NEW_STATIC"

LIVE_CHANGED=0
rollback() {
  result=$?
  if (( result != 0 )) && (( LIVE_CHANGED == 1 )); then
    echo "RELEASE_FAILED: restoring prior Partners backend and static target" >&2
    systemctl stop "$SERVICE" || true
    rsync -a --delete "$BACKUP/server/" "$ROOT/server/" || true
    rsync -a --delete "$BACKUP/database/" "$ROOT/database/" || true
    ln -s "$OLD_STATIC" "$PUBLIC.rollback" && mv -Tf "$PUBLIC.rollback" "$PUBLIC" || true
    printf '%s\n' "$OLD_SHA" > "$MARKER.rollback"
    mv -f "$MARKER.rollback" "$MARKER" || true
    systemctl start "$SERVICE" || true
  fi
}
trap rollback EXIT

LIVE_CHANGED=1
systemctl stop "$SERVICE"
rsync -a --delete "$SOURCE/server/" "$ROOT/server/"
rsync -a --delete "$SOURCE/database/" "$ROOT/database/"
chown -R root:root "$ROOT/server" "$ROOT/database"
systemctl start "$SERVICE"

READY=0
for attempt in $(seq 1 20); do
  if curl -fsS --connect-timeout 2 --max-time 4 "$SERVICE_HEALTH" >/dev/null; then
    READY=1
    break
  fi
  sleep 1
done
(( READY == 1 )) || { echo "API failed local health check" >&2; exit 1; }

ln -s "$NEW_STATIC" "$PUBLIC.next"
mv -Tf "$PUBLIC.next" "$PUBLIC"
printf '%s\n' "$COMMIT" > "$MARKER.next"
mv -f "$MARKER.next" "$MARKER"

[[ "$(readlink -f "$PUBLIC")" == "$NEW_STATIC" ]]
[[ "$(cat "$MARKER")" == "$COMMIT" ]]
for path in / /admin/ /courier-affiliates.svg /app.js /admin/admin.js /style.css /api/health; do
  curl -fsS --connect-timeout 3 --max-time 12 "$HTTPS_ROOT$path" >/dev/null ||
    { echo "HTTPS smoke failed: $path" >&2; exit 1; }
done
auth_status="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 12 \
  -X POST -H 'Content-Type: application/json' --data '{}' "$HTTPS_ROOT/api/admin/finance/pay")"
[[ "$auth_status" == 401 ]] || { echo "Unauthenticated admin payment returned $auth_status" >&2; exit 1; }
AFTER_COUNTS="$(sudo -u postgres psql -d the_affiliates -X -Atqc 'SELECT (SELECT count(*) FROM partners.finance_accruals),(SELECT count(*) FROM partners.finance_withdrawals),(SELECT count(*) FROM partners.referral_rewards)')"
[[ "$ORIGINAL_COUNTS" == "$AFTER_COUNTS" ]] ||
  { echo "Financial row counts unexpectedly changed" >&2; exit 1; }
trap - EXIT
echo "COMBINED_RELEASE_OK=$COMMIT"
echo "POST_SMOKE_OK counts=$AFTER_COUNTS; no production test payments"
echo "RESTORE_PATH=$BACKUP"
