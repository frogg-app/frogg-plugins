#!/usr/bin/env bash
# Re-vendors the feedback-loop skill from a frogg checkout into assets/skill.
# usage: scripts/sync-skill.sh <path-to-frogg-checkout>
set -euo pipefail
src="${1:?usage: $0 <frogg checkout>}/.claude/skills/feedback-loop"; dst="$(cd "$(dirname "$0")/.." && pwd)/assets/skill"
[ -f "$src/SKILL.md" ] || { echo "no skill at $src" >&2; exit 1; }
rm -rf "$dst" && cp -r "$src" "$dst" && echo "synced $src -> $dst"
