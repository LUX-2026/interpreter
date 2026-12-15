#!/usr/bin/env bash
# 用法: bash scripts/gen-site-demo.sh [--out <输出路径>] [--help]
#
# 生成官网与 README 共用的产品演示动图（默认输出 site/assets/demo.gif）：
# 1. 通过 Playwright（?mock=1 + window.__PTT_MOCK__.emit）录制 Retina 1280x800 四拍连贯实录；
# 2. 用 ffmpeg 裁掉前 0.5s 初始化帧并生成自适应调色板 GIF；
# 3. 用 ffprobe 校验动图元数据与体积（目标 < 2.5 MB）。
# 依赖：apps/desktop/node_modules、Playwright Chromium、ffmpeg / ffprobe。
# 退出码：0 成功；1 失败；2 用法错误或缺少依赖。
set -euo pipefail
. "$(dirname "$0")/lib/common.sh"

OUT=""
need_val() { [ $# -ge 2 ] || usage_err "$1 需要值"; }
while [ $# -gt 0 ]; do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --out) need_val "$@"; shift; OUT="$1" ;;
    *) usage_err "未知参数：$1" ;;
  esac
  shift
done

enter_root
# macOS Homebrew 常见安装路径兜底
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
need_cmd pnpm "安装 pnpm 后重试（见 CONTRIBUTING.md「环境要求」）"
need_cmd ffmpeg "安装 ffmpeg（macOS: brew install ffmpeg）"
need_cmd ffprobe "安装 ffmpeg（包含 ffprobe）"
[ -d apps/desktop/node_modules ] || die "缺 apps/desktop/node_modules。下一步：pnpm -C apps/desktop install --frozen-lockfile"

[ -n "$OUT" ] || OUT="$PTT_ROOT/site/assets/demo.gif"
case "$OUT" in /*) ;; *) OUT="$PTT_ROOT/$OUT" ;; esac
mkdir -p "$(dirname "$OUT")"

make_tmp_dir TMP_DEMO
RAW_VIDEO="$TMP_DEMO/demo-raw.webm"
TMP_GIF="$TMP_DEMO/demo.gif"

export PTT_UI_PORT="$(ui_port)"
say "录制 Retina 1280x800 四拍连贯演示（端口 ${PTT_UI_PORT}）"
(
  cd "$PTT_ROOT/apps/desktop"
  PTT_DEMO=1 PTT_DEMO_RAW_VIDEO="$RAW_VIDEO" \
    pnpm exec playwright test e2e/demo.spec.ts --grep-invert @smoke --reporter=line
)

[ -s "$RAW_VIDEO" ] || die "Playwright 未生成有效录制文件：${RAW_VIDEO}"

say "生成优化动图（裁剪前 0.5s，800px 宽，10fps）"
ffmpeg -y -hide_banner -loglevel error \
  -ss 0.5 -i "$RAW_VIDEO" \
  -vf "fps=10,scale=800:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3" \
  -loop 0 "$TMP_GIF"

mv "$TMP_GIF" "$OUT"

say "校验动图元数据："
ffprobe -v error \
  -show_entries format=duration,size \
  -show_entries stream=codec_name,width,height \
  -of json "$OUT"

SIZE_BYTES="$(wc -c < "$OUT" | tr -d ' ')"
if [ "$SIZE_BYTES" -gt 2621440 ]; then
  warn "产物超过 2.5 MB（当前 ${SIZE_BYTES} 字节）"
fi
say "完成：${OUT}（${SIZE_BYTES} 字节）"
