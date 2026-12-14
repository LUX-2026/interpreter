#!/usr/bin/env bash
# 标准化发版前置脚本：同步更新 package.json / tauri.conf.json / Cargo.toml 版本号，
# 并执行版本一致性与发行说明预检。
#
# 用法：
#   bash scripts/bump-release.sh <version>
# 示例：
#   bash scripts/bump-release.sh 0.0.2
set -euo pipefail

if [ "$#" -ne 1 ] || [ -z "${1:-}" ]; then
  echo "用法: bash scripts/bump-release.sh <semver>" >&2
  exit 2
fi

VERSION="${1#v}"
if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
  echo "错误：非法的语义化版本号: $VERSION" >&2
  exit 2
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

python3 - "$VERSION" <<'PY'
import json, re, sys
from pathlib import Path

ver = sys.argv[1]

pkg = Path("apps/desktop/package.json")
pkg_data = json.loads(pkg.read_text(encoding="utf-8"))
pkg_data["version"] = ver
pkg.write_text(json.dumps(pkg_data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

tauri = Path("apps/desktop/src-tauri/tauri.conf.json")
tauri_data = json.loads(tauri.read_text(encoding="utf-8"))
tauri_data["version"] = ver
tauri.write_text(json.dumps(tauri_data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

cargo = Path("apps/desktop/src-tauri/Cargo.toml")
cargo_text = cargo.read_text(encoding="utf-8")
updated, n = re.subn(
    r'(^version\s*=\s*)"[^"]+"',
    rf'\1"{ver}"',
    cargo_text,
    count=1,
    flags=re.MULTILINE,
)
if n != 1:
    raise SystemExit("未能在 apps/desktop/src-tauri/Cargo.toml 找到 version 字段")
cargo.write_text(updated, encoding="utf-8")
print(f"已同步版本号至 {ver}: package.json / tauri.conf.json / Cargo.toml")
PY

echo "下一步："
echo "  1. 在 CHANGELOG.md 添加 ## [$VERSION] - $(date +%Y-%m-%d) 发行说明"
echo "  2. 运行校验：bash scripts/check-release-version.sh $VERSION"
echo "  3. 提交并打 tag 触发自动发包：git tag -a v$VERSION -m \"release: v$VERSION\" && git push origin v$VERSION"
