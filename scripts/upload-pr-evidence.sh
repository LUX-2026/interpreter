#!/usr/bin/env bash
# Upload PR UI screenshot(s) to the orphan `pr-evidence` branch via GitHub Contents API
# and print ready-to-paste Markdown links for the PR `## UI` section.
#
# Usage:
#   bash scripts/upload-pr-evidence.sh <pr-number> <image-path>...
#
# Options:
#   --help, -h    Show this help message
#
# Environment:
#   GITHUB_REPOSITORY       Override owner/repo (default: derived from git remote `origin`)
#   PTT_EVIDENCE_MAX_BYTES  Max allowed image size in bytes (default: 10485760 = 10 MiB)
#
# Compatible with macOS bash 3.2.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: bash scripts/upload-pr-evidence.sh <pr-number> <image-path>...

Upload UI screenshot(s) to the `pr-evidence` orphan branch under `pr-<N>/<file>`
and print Markdown image links (`![alt](https://github.com/.../blob/pr-evidence/pr-<N>/<file>?raw=true)`).

Supported image extensions: .png, .jpg, .jpeg, .gif, .webp (max 10 MiB per file).
EOF
}

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
  usage
  exit 0
fi

resolve_repo_slug() {
  if [ -n "${GITHUB_REPOSITORY:-}" ]; then
    printf '%s\n' "$GITHUB_REPOSITORY"
    return 0
  fi
  local url="${1:-$(git remote get-url origin 2>/dev/null || true)}"
  if [ -z "$url" ]; then
    return 1
  fi
  python3 - "$url" <<'PY'
import re
import sys

url = sys.argv[1].strip()
m = re.search(r"github\.com[:/]([^/]+/[^/]+?)(?:\.git)?/?$", url)
if m:
    print(m.group(1))
PY
}

if [ "${1:-}" = "--selftest" ]; then
  if [ "$(resolve_repo_slug 'https://github.com/LUX-2026/interpreter.git')" != "LUX-2026/interpreter" ] \
    || [ "$(resolve_repo_slug 'git@github.com:LUX-2026/interpreter.git')" != "LUX-2026/interpreter" ] \
    || [ "$(resolve_repo_slug 'https://github.com/LUX-2026/interpreter')" != "LUX-2026/interpreter" ]; then
    printf 'selftest failed: resolve_repo_slug\n' >&2
    exit 1
  fi
  _st_dir="$(mktemp -d)"
  trap 'rm -rf "$_st_dir"' EXIT
  mkdir -p "$_st_dir/a" "$_st_dir/b"
  printf 'x' > "$_st_dir/a/shot.png"
  printf 'y' > "$_st_dir/b/shot.png"
  printf 'z' > "$_st_dir/shot(1).png"
  printf 'w' > "$_st_dir/shot]1.png"
  if GITHUB_REPOSITORY=LUX-2026/interpreter bash "$0" 79 "$_st_dir/a/shot.png" "$_st_dir/b/shot.png" >/dev/null 2>&1; then
    printf 'selftest failed: duplicate basename should be rejected\n' >&2
    exit 1
  fi
  if GITHUB_REPOSITORY=LUX-2026/interpreter bash "$0" 79 "$_st_dir/shot(1).png" >/dev/null 2>&1; then
    printf 'selftest failed: parentheses should be rejected\n' >&2
    exit 1
  fi
  if GITHUB_REPOSITORY=LUX-2026/interpreter bash "$0" 79 "$_st_dir/shot]1.png" >/dev/null 2>&1; then
    printf 'selftest failed: square bracket should be rejected\n' >&2
    exit 1
  fi
  printf 'upload-pr-evidence selftest OK\n'
  exit 0
fi

if [ $# -lt 2 ]; then
  usage >&2
  exit 2
fi

PR_NUM="$1"
shift

case "$PR_NUM" in
  ''|*[!0-9]*|0*)
    printf 'error: <pr-number> must be a positive integer, got: %s\n' "$PR_NUM" >&2
    exit 2
    ;;
esac

MAX_BYTES="${PTT_EVIDENCE_MAX_BYTES:-10485760}"
case "$MAX_BYTES" in
  ''|*[!0-9]*)
    printf 'error: PTT_EVIDENCE_MAX_BYTES must be an integer, got: %s\n' "$MAX_BYTES" >&2
    exit 2
    ;;
esac

for cmd in gh git python3; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    printf 'error: missing required command: %s\n' "$cmd" >&2
    exit 1
  fi
done

REPO="$(resolve_repo_slug || true)"
if [ -z "$REPO" ]; then
  printf 'error: could not determine GitHub owner/repo; set GITHUB_REPOSITORY=owner/repo\n' >&2
  exit 1
fi

seen_names=""
for img in "$@"; do
  if [ ! -f "$img" ]; then
    printf 'error: file not found: %s\n' "$img" >&2
    exit 1
  fi
  if [ ! -s "$img" ]; then
    printf 'error: file is empty: %s\n' "$img" >&2
    exit 1
  fi

  fname="$(basename "$img")"
  case "$fname" in
    *[[:space:]?#\(\)\[\]]*)
      printf 'error: filename must not contain spaces, ?, #, parentheses, or square brackets: %s\n' "$fname" >&2
      exit 2
      ;;
  esac

  case "$seen_names" in
    *"|${fname}|"*)
      printf 'error: duplicate screenshot destination filename: %s\n' "$fname" >&2
      exit 2
      ;;
  esac
  seen_names="${seen_names}|${fname}|"

  lower_fname="$(printf '%s' "$fname" | tr '[:upper:]' '[:lower:]')"
  case "$lower_fname" in
    *.png|*.jpg|*.jpeg|*.gif|*.webp) ;;
    *)
      printf 'error: unsupported image extension for %s (allowed: .png, .jpg, .jpeg, .gif, .webp)\n' "$fname" >&2
      exit 2
      ;;
  esac

  size_bytes="$(wc -c < "$img" | tr -d '[:space:]')"
  if [ "$size_bytes" -gt "$MAX_BYTES" ]; then
    printf 'error: %s is %s bytes, exceeding max %s bytes\n' "$img" "$size_bytes" "$MAX_BYTES" >&2
    exit 2
  fi
done

for img in "$@"; do
  fname="$(basename "$img")"
  alt="${fname%.*}"
  [ -n "$alt" ] || alt="$fname"
  remote_path="pr-${PR_NUM}/${fname}"

  existing_sha="$(gh api "repos/${REPO}/contents/${remote_path}?ref=pr-evidence" --jq '.sha // empty' 2>/dev/null || true)"

  python3 - "$img" "$fname" "$PR_NUM" "$existing_sha" <<'PY' | gh api -X PUT "repos/${REPO}/contents/${remote_path}" --input - >/dev/null
import base64
import json
import sys

img_path, fname, pr_num, existing_sha = sys.argv[1:5]
with open(img_path, "rb") as f:
    content = base64.b64encode(f.read()).decode("ascii")

payload = {
    "message": f"chore(evidence): upload {fname} for PR #{pr_num}",
    "content": content,
    "branch": "pr-evidence",
}
if existing_sha:
    payload["sha"] = existing_sha

json.dump(payload, sys.stdout)
PY

  printf '![%s](https://github.com/%s/blob/pr-evidence/%s?raw=true)\n' "$alt" "$REPO" "$remote_path"
done
