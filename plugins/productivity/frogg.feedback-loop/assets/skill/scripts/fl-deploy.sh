#!/usr/bin/env bash
# usage: fl-deploy.sh --item <id> [--src <plugin dir>] [--env <vfl.env>] [--migrates-data] [--validate-only] [--allow-dirty]
# Ships a Feedback Loop build (the plugin dir of a worker's worktree) to the live page, safely:
#   lock -> refuse sources that don't contain the live commit -> validate in a scratch root (smoke suite) -> backup -> promote -> heartbeat + live smoke -> rollback on failure.
# The only supported way to change the live page's site/ or tools/. Run the INSTALLED copy (@VFL_ROOT@/tools/fl-deploy.sh),
# never one from a worktree. Never restarts review-page-tunnel.
set -uo pipefail
ITEM="" SRC="" ENVF="" MIGRATES=0 VALIDATE_ONLY=0 ALLOW_DIRTY=0
while [ $# -gt 0 ]; do case "$1" in
  --item) ITEM="$2"; shift 2 ;; --src) SRC="$2"; shift 2 ;; --env) ENVF="$2"; shift 2 ;;
  --migrates-data) MIGRATES=1; shift ;; --validate-only) VALIDATE_ONLY=1; shift ;; --allow-dirty) ALLOW_DIRTY=1; shift ;;
  *) echo "unknown option $1" >&2; exit 2 ;; esac; done
[ -n "$ITEM" ] || { echo "usage: $0 --item <id> [--src <plugin dir>] [--env <vfl.env>] [--migrates-data] [--validate-only]" >&2; exit 2; }
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${VFL_ROOT_OVERRIDE:-@VFL_ROOT@}"; [ -n "$ENVF" ] || ENVF="$ROOT/vfl.env"
[ -f "$ENVF" ] || { echo "no env file $ENVF" >&2; exit 2; }
if [ -z "$SRC" ]; then top=$(git rev-parse --show-toplevel 2>/dev/null) && SRC="$top/plugins/productivity/frogg.feedback-loop"; fi
[ -f "$SRC/assets/skill/scripts/install.sh" ] || { echo "not a feedback-loop plugin dir: $SRC" >&2; exit 2; }
SRC="$(cd "$SRC" && pwd)"
SVC="${FL_SERVICE:-review-page}" WSVC="${FL_WORKER_SERVICE:-review-page-feedback}"
KEEP="${FL_DEPLOY_KEEP:-5}" WAIT="${FL_DEPLOY_WAIT:-1800}" MAX="${FL_DEPLOY_MAX:-1500}" HEALTH_S="${FL_DEPLOY_HEALTH_S:-60}"
PW_DIR="${FL_PLAYWRIGHT_DIR:-$ROOT/tools/node_modules}"
TS=$(date -u +%Y%m%dT%H%M%SZ); ID="$TS-$ITEM"
mkdir -p "$ROOT/state/deploys" "$ROOT/backups"; LOG="$ROOT/state/deploys/$ID.log"
exec > >(tee -a "$LOG") 2>&1
say() { echo "$(date -u +%H:%M:%S) fl-deploy: $*"; }

COMMIT=$(git -C "$SRC" rev-parse --short=10 HEAD 2>/dev/null || echo unknown)
if [ "$ALLOW_DIRTY" != 1 ] && [ -n "$(git -C "$SRC" status --porcelain -- . 2>/dev/null)" ]; then say "uncommitted changes in $SRC; commit first"; exit 2; fi
[ -n "$(git -C "$SRC" status --porcelain -- . 2>/dev/null)" ] && COMMIT="$COMMIT-dirty"

# ---- outcome reporting: one plain line to the item's chat and the Discord thread
set -a; . "$ENVF"; set +a
notify() {
  local line="$1" fid
  fid=$(python3 -c 'import json,sys
fb=[f for f in json.load(open(sys.argv[1])).get("feedback",[]) if str(f.get("itemId"))==sys.argv[2]]
print(fb[-1]["id"] if fb else "")' "$ROOT/site/feedback.json" "$ITEM" 2>/dev/null)
  [ -n "$fid" ] && FEEDBACK_JSON="$ROOT/site/feedback.json" python3 "$ROOT/tools/feedback.py" msg "$fid" agent "fl-deploy" "$line" >/dev/null 2>&1
  [ "${FL_DEPLOY_NO_DISCORD:-0}" = 1 ] || { [ -n "${VFL_DISCORD_REPO:-}" ] && [ -n "${VFL_DISCORD_THREAD:-}" ] && \
    (cd "$VFL_DISCORD_REPO" && node scripts/discord/discord.mjs reply "$VFL_DISCORD_THREAD" - <<< "$line" >/dev/null 2>&1); }
  say "notified: $line"
}
# Chat (page-level) deploys report into the Chat thread only; they never get a board ticket.
case "$ITEM" in lead|chat) ITEM=lead; NOTICKET=1 ;; *) NOTICKET=0 ;; esac
SUBJ=$(git -C "$SRC" log -1 --format=%s 2>/dev/null | sed -E 's/^Merge .*/latest changes/; s/^[a-z]+\([^)]*\): //' | cut -c1-90)
WHAT=$([ "$ITEM" = lead ] && echo "\"$SUBJ\"" || echo "#$ITEM (\"$SUBJ\")")
smoke_reason() { grep -h "SMOKE FAIL" "$LOG" 2>/dev/null | tail -1 | sed 's/^.*SMOKE FAIL: *//' | cut -c1-120; }
set_status() { [ "$NOTICKET" = 1 ] && return 0; ITEMS_JSON="$ROOT/site/items.json" python3 "$ROOT/tools/items.py" status "$ITEM" "$1" "$2" >/dev/null 2>&1 || say "could not set #$ITEM $1"; }

# ---- 1. lock (flock; holder written inside). The lock dies with its holder, and a holder can't outlive $MAX (watchdog).
LOCK="$ROOT/state/deploy.lock"; exec 9<>"$LOCK"
if ! flock -n 9; then
  say "queued behind: $(tr -d '\n' < "$LOCK")"
  flock -w "$WAIT" 9 || { say "lock wait timed out after ${WAIT}s"; exit 3; }
fi
printf '{"holder":"%s","pid":%d,"item":"%s","commit":"%s","at":"%s","staleAfterS":%d}\n' "${FB_AUTHOR:-${USER:-?}}" $$ "$ITEM" "$COMMIT" "$(date -u +%FT%TZ)" "$MAX" > "$LOCK"
SCR="" SPID="" PROMOTED=0 BK="" WORKER_RESTART=0
# ---- 1b. never go backwards: the source must contain what is live now (checked under the lock, so it sees the
# latest promotion). Two agents deploying from branches cut at different times would otherwise undo each other.
LIVE=$(python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));print(d.get("sha") or d.get("commit") or "")' "$ROOT/state/deployed.json" 2>/dev/null | sed 's/-dirty$//')
if [ -n "$LIVE" ] && [ "$LIVE" != unknown ] && [ "${FL_ALLOW_OLDER:-0}" != 1 ]; then
  git -C "$SRC" cat-file -e "$LIVE^{commit}" 2>/dev/null || git -C "$SRC" fetch -q origin 2>/dev/null
  if ! git -C "$SRC" merge-base --is-ancestor "$LIVE" HEAD 2>/dev/null; then
    say "REFUSED: live is $LIVE (#$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1])).get("item","?"))' "$ROOT/state/deployed.json")), which $COMMIT does not contain. Rebase onto main first: git fetch origin && git merge origin/main (or rebase), re-test, commit, then run fl-deploy again."
    : > "$LOCK"; flock -u 9; exit 4
  fi
fi
cleanup() { [ -n "$SPID" ] && kill "$SPID" 2>/dev/null; [ -n "$SCR" ] && [ "${FL_KEEP_SCRATCH:-0}" != 1 ] && rm -rf "$SCR"; : > "$LOCK"; flock -u 9; }
trap cleanup EXIT
( trap 'kill $s; exit 0' TERM; sleep "$MAX" & s=$!; wait $s; kill -TERM $$ ) </dev/null >/dev/null 2>&1 & WD=$!
trap 'kill $WD 2>/dev/null; cleanup' EXIT
trap 'say "terminated"; [ $PROMOTED = 1 ] && rollback "deploy timed out"; exit 4' TERM INT
say "#$ITEM $COMMIT from $SRC (log $LOG)"

# ---- 2. validate in isolation
fail_validation() { say "VALIDATION FAILED: $1"; [ "$VALIDATE_ONLY" = 1 ] && exit 10; local why="$1" r; r=$(smoke_reason); [ -n "$r" ] && why="$why: $r"; set_status failed "Deploy failed validation: $why"
  notify "Deploy of $WHAT failed validation: $why. Live page unchanged; fixing and retrying."; exit 10; }
SCR=$(mktemp -d /tmp/fl-deploy.XXXXXX)
PORT=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
mkdir -p "$SCR/site" "$SCR/state" "$SCR/auth"
cp -a "$ROOT/site/." "$SCR/site/" 2>/dev/null; rm -f "$SCR/site/"*.lock
sed -e "s#^VFL_ROOT=.*#VFL_ROOT=$SCR#; s#^VFL_PORT=.*#VFL_PORT=$PORT#" "$ENVF" > "$SCR/vfl.env"
bash "$SRC/assets/skill/scripts/install.sh" "$SCR/vfl.env" --page || fail_validation "install.sh failed"
for f in "$SCR"/tools/*.mjs; do node --check "$f" 2>&1 || fail_validation "syntax error in $(basename "$f")"; done
for f in "$SCR"/tools/*.py; do python3 -m py_compile "$f" 2>&1 || fail_validation "syntax error in $(basename "$f")"; done
for f in "$SCR"/tools/*.sh; do bash -n "$f" 2>&1 || fail_validation "syntax error in $(basename "$f")"; done
SPASS=$(openssl rand -hex 12)
(cd "$SCR/tools" && node -e 'import("./auth.mjs").then(({hashPassword})=>{const s=require("crypto").randomBytes(16).toString("hex");
  require("fs").writeFileSync(process.argv[1],JSON.stringify({salt:s,users:{smoke:hashPassword(process.argv[2],s,"smoke")}}))})' "$SCR/auth/users.json" "$SPASS") \
  || fail_validation "could not create the scratch login"
( cd "$SCR" && exec env SITE_ROOT="$SCR/site" PORT="$PORT" HOST=127.0.0.1 VFL_TOOLS="$SCR/tools" VFL_STATE_DIR="$SCR/state" VFL_AUTH=1 VFL_AUTH_DIR="$SCR/auth" \
  VFL_GH_SYNC=0 VFL_ACTIVITY=0 VFL_CANCEL_MOCK=1 VFL_FEEDBACK_OPEN=1 node "$SCR/tools/server.mjs" ) > "$SCR/server.log" 2>&1 & SPID=$!
up() { local c; c=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/health"); [ "$c" = 200 ] || { [ "$c" = 404 ] && curl -fs -o /dev/null -H 'cf-connecting-ip: 203.0.113.9' "http://127.0.0.1:$PORT/auth/login"; }; }
for _ in $(seq 40); do up && break; sleep 0.5; done   # 404 = a build without /api/health (pre fl-deploy)
up || { tail -20 "$SCR/server.log"; fail_validation "scratch server not healthy"; }
SMOKE="$HERE/fl-smoke.mjs"; [ -f "$SMOKE" ] || SMOKE="$SRC/assets/skill/scripts/fl-smoke.mjs"
timeout 240 env FL_PLAYWRIGHT_DIR="$PW_DIR" node "$SMOKE" --base "http://127.0.0.1:$PORT" --full --remote --user smoke --pass "$SPASS" \
  || { tail -20 "$SCR/server.log"; fail_validation "smoke suite failed"; }
grep -E "Error|error" "$SCR/server.log" | grep -v "gh sync" | head -5
kill "$SPID" 2>/dev/null; SPID=""
say "validation passed"
[ "$VALIDATE_ONLY" = 1 ] && { say "validate-only: done"; exit 0; }

# ---- 3. backup
BK="$ROOT/backups/$ID"; mkdir -p "$BK/tools" "$BK/site"
rsync -a --exclude node_modules --exclude __pycache__ --exclude 'worker-state*.json' "$ROOT/tools/" "$BK/tools/"
cp -a "$ROOT/site/index.html" "$ROOT/site/tokens.css" "$BK/site/" 2>/dev/null
[ "$MIGRATES" = 1 ] && { mkdir -p "$BK/data"; for f in items.json feedback.json activity.json; do [ -f "$ROOT/site/$f" ] && cp -a "$ROOT/site/$f" "$BK/data/"; done; }
NEWFILES=$(cd "$SRC/assets/skill/scripts" && for f in * render/*; do [ -f "$f" ] && [ "$f" != install.sh ] && basename "$f"; done; echo BUILD.json)
ls -1d "$ROOT"/backups/*/ 2>/dev/null | head -n "-$KEEP" | xargs -r rm -rf
say "backup $BK"
health_old=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${VFL_PORT}/api/health")
TUNNEL=$(cat "$ROOT/tunnel-url" 2>/dev/null); tun_up=0
[ -n "$TUNNEL" ] && [ "$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$TUNNEL/auth/login")" != 000 ] && tun_up=1

rollback() {
  local why="$1"; say "ROLLING BACK: $why"
  for f in $NEWFILES; do [ -e "$BK/tools/$f" ] || rm -f "$ROOT/tools/$f"; done
  cp -a "$BK/tools/." "$ROOT/tools/"; cp -a "$BK/site/." "$ROOT/site/"
  [ "$MIGRATES" = 1 ] && cp -a "$BK/data/." "$ROOT/site/"
  systemctl --user restart "$SVC"; [ "$WORKER_RESTART" = 1 ] && systemctl --user restart "$WSVC"
  local ok=0; for _ in $(seq 30); do c=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${VFL_PORT}/api/health")
    if [ "$c" = 200 ] || { [ "$health_old" != 200 ] && [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${VFL_PORT}/")" = 200 ]; }; then ok=1; break; fi; sleep 2; done
  [ $ok = 1 ] && say "rollback healthy" || say "ROLLBACK NOT HEALTHY: check systemctl --user status $SVC"
  set_status failed "fl-deploy: rolled back $COMMIT ($why). Log: $LOG"
  notify "Deploy of $WHAT rolled back: $why$( r=$(smoke_reason); [ -n "$r" ] && echo " ($r)"). Live page restored$([ $ok = 1 ] || echo ' but NOT healthy'); fixing and retrying."
  PROMOTED=0
}

# ---- 4. promote
PROMOTED=1
bash "$SRC/assets/skill/scripts/install.sh" "$ENVF" --page || { rollback "install failed"; exit 11; }
printf '{"commit":"%s","item":"%s","deployedAt":"%s","src":"%s"}\n' "$COMMIT" "$ITEM" "$(date -u +%FT%TZ)" "$SRC" > "$ROOT/tools/BUILD.json"
for f in $NEWFILES; do case "$f" in server.mjs|auth.mjs|activity.mjs|BUILD.json|fl-*) continue ;; esac
  cmp -s "$ROOT/tools/$f" "$BK/tools/$f" || { WORKER_RESTART=1; break; }; done
T0=$(date +%s)
systemctl --user restart "$SVC"; [ "$WORKER_RESTART" = 1 ] && systemctl --user restart "$WSVC"
say "promoted; restarted $SVC$([ $WORKER_RESTART = 1 ] && echo " + $WSVC")"

# ---- 5. heartbeat + live smoke
hok() { curl -s -m 8 "$1/api/health" | python3 -c 'import json,sys
h=json.load(sys.stdin); w=sys.argv[2]=="1"; t0=int(sys.argv[3])
hb=h["worker"]["heartbeatAgeS"]
ok=h["ok"] and h["commit"]==sys.argv[1] and (not w or (hb is not None and hb < __import__("time").time()-t0+1 and h["worker"]["fresh"]))
sys.exit(0 if ok else 1)' "$COMMIT" "$WORKER_RESTART" "$T0" 2>/dev/null; }
deadline=$((T0 + HEALTH_S)); lok=0 tok=0
while [ "$(date +%s)" -lt "$deadline" ]; do
  [ $lok = 1 ] || { hok "http://127.0.0.1:${VFL_PORT}" && lok=1 && say "local heartbeat ok"; }
  [ $lok = 1 ] && { [ $tun_up = 0 ] || [ $tok = 1 ] || { hok "$TUNNEL" && tok=1 && say "tunnel heartbeat ok"; }; }
  [ $lok = 1 ] && { [ $tun_up = 0 ] || [ $tok = 1 ]; } && break; sleep 3; done
[ $tun_up = 0 ] && say "tunnel was down before the deploy; skipping tunnel checks"
if [ $lok != 1 ] || { [ $tun_up = 1 ] && [ $tok != 1 ]; }; then
  curl -s -m 5 "http://127.0.0.1:${VFL_PORT}/api/health"; echo; journalctl --user -u "$SVC" -n 15 --no-pager 2>/dev/null
  rollback "no healthy heartbeat within ${HEALTH_S}s"; exit 12; fi
LBASE="http://127.0.0.1:${VFL_PORT}"; [ $tun_up = 1 ] && LBASE="$TUNNEL"
timeout 120 env FL_PLAYWRIGHT_DIR="$PW_DIR" node "$HERE/fl-smoke.mjs" --base "$LBASE" --live --auth-dir "${VFL_AUTH_DIR:-$ROOT/auth}" --cookie-port "$VFL_PORT" \
  || { rollback "live smoke failed"; exit 13; }

# ---- 6. success
PROMOTED=0
printf '{"commit":"%s","sha":"%s","item":"%s","at":"%s","backup":"%s","log":"%s"}\n' "$COMMIT" "$(git -C "$SRC" rev-parse HEAD 2>/dev/null)" "$ITEM" "$(date -u +%FT%TZ)" "$BK" "$LOG" | tee "$ROOT/state/deployed.json" >> "$ROOT/state/deploys.jsonl"
set_status in-review "fl-deploy: deployed $COMMIT to the live page"
notify "Deployed $WHAT ($COMMIT) to the live page."
say "DEPLOYED $COMMIT"
