#!/usr/bin/env bash
# 用法: bash scripts/gen-site-demo.sh [--out <输出路径>] [--crf <整数>] [--help]
#
# 生成官网 Hero 产品演示视频（默认输出 site/assets/demo.mp4）：
# 1. 通过 Playwright（?mock=1 + window.__PTT_MOCK__.emit）录制 Retina 1280x800 四拍连贯实录；
# 2. 用 ffmpeg 裁掉前 0.5s 初始化帧并转码为 Safari/iOS/Chrome 通用的 H.264 MP4（yuv420p + faststart）；
# 3. 用 ffprobe 校验编码格式与体积（目标 < 2.5 MB）。
# 依赖：apps/desktop/node_modules、Playwright Chromium、ffmpeg / ffprobe。
# 退出码：0 成功；1 失败；2 用法错误或缺少依赖。
set -euo pipefail
. "$(dirname "$0")/lib/common.sh"

OUT=""
CRF=24
need_val() { [ $# -ge 2 ] || usage_err "$1 需要值"; }
while [ $# -gt 0 ]; do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --out) need_val "$@"; shift; OUT="$1" ;;
    --crf) need_val "$@"; shift; CRF="$1" ;;
    *) usage_err "未知参数：$1" ;;
  esac
  shift
done

case "$CRF" in ''|*[!0-9]*) usage_err "--crf 必须是正整数" ;; esac
[ "$CRF" -ge 1 ] && [ "$CRF" -le 51 ] || usage_err "--crf 范围应为 1..51"

enter_root
# macOS Homebrew 常见安装路径兜底
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
need_cmd pnpm "安装 pnpm 后重试（见 CONTRIBUTING.md「环境要求」）"
need_cmd ffmpeg "安装 ffmpeg（macOS: brew install ffmpeg）"
need_cmd ffprobe "安装 ffmpeg（包含 ffprobe）"
[ -d apps/desktop/node_modules ] || die "缺 apps/desktop/node_modules。下一步：pnpm -C apps/desktop install --frozen-lockfile"

[ -n "$OUT" ] || OUT="$PTT_ROOT/site/assets/demo.mp4"
case "$OUT" in /*) ;; *) OUT="$PTT_ROOT/$OUT" ;; esac
mkdir -p "$(dirname "$OUT")"

make_tmp_dir TMP_DEMO
RAW_VIDEO="$TMP_DEMO/demo-raw.webm"
TMP_MP4="$TMP_DEMO/demo.mp4"

export PTT_UI_PORT="$(ui_port)"
say "录制 Retina 1280x800 四拍连贯演示视频（端口 ${PTT_UI_PORT}）"
(
  cd "$PTT_ROOT/apps/desktop"
  PTT_DEMO=1 PTT_DEMO_RAW_VIDEO="$RAW_VIDEO" \
    pnpm exec playwright test e2e/demo.spec.ts --grep-invert @smoke --reporter=line
)

[ -s "$RAW_VIDEO" ] || die "Playwright 未生成有效录制文件：${RAW_VIDEO}"

say "转码为通用 H.264 MP4（crf=${CRF}，裁剪前 0.5s）"
ffmpeg -y -hide_banner -loglevel error \
  -ss 0.5 -i "$RAW_VIDEO" \
  -c:v libx264 -pix_fmt yuv420p -profile:v high -level 4.1 \
  -movflags +faststart -crf "$CRF" -an \
  "$TMP_MP4"

mv "$TMP_MP4" "$OUT"

say "校验视频元数据："
ffprobe -v error \
  -show_entries format=duration,size \
  -show_entries stream=codec_name,pix_fmt,width,height \
  -of json "$OUT"

SIZE_BYTES="$(wc -c < "$OUT" | tr -d ' ')"
if [ "$SIZE_BYTES" -gt 2621440 ]; then
  warn "产物超过 2.5 MB（当前 ${SIZE_BYTES} 字节），建议调高 --crf 再试"
fi
say "完成：${OUT}（${SIZE_BYTES} 字节）"
