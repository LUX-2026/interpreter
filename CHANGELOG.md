# Changelog

All notable changes are listed here, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/). Release notes on GitHub are built from the section of the tagged version.

## [Unreleased]

## [0.0.3] - 2026-12-28

Added OpenAI-compatible Cloud Model speech ASR / 1-Hop direct audio translation (`llm_audio_test` IPC, presets, local fallback) and C2/C3 disclosure alignment; fixed Cloud S2S deadlock, silence gate, overlay smoothness, home diagnostics, quick panel switches, settings dialogs/IA, and synced `tts_fixed` (Kokoro) manifest checksum.

## [0.0.2] - 2026-12-23

- Raised minimum supported macOS version to macOS 26.0+ (System Translation / Xcode 26 SDK).
- Unified `SystemState` machine, `SubtitleStream` gating, Home readiness page redesign, and Tray/Panel/Overlay status.
- Decoupled Local / Cloud / Text channel settings, added Live provider registry, and redesigned VoicePicker, Recording, Incremental Minutes, and Cloud Live glossary.
- Hardened config and onboarding pipeline with typed `cfg_keys`, compile-time audio port contracts, unified `ConfigStore`, and full-chain runtime fixes.
- Updated product website, DMG packaging, and release/CI workflows; includes DMG first-open guide, model bundle grouping, About/licenses page, four-state virtual mic & one-click driver install/repair, mic-bleed & room-mic AEC toggles, four-step onboarding, and async speaker diarization.

## [0.0.1] - 2026-12-14

First downloadable release. Universal minimal and recommended DMGs for macOS 15+, each with a matching `.sha256`, plus `SHA256SUMS`, SBOM and build provenance on the release. README now carries download/install, checksum and Gatekeeper steps and product screenshots, and states processing facts instead of privacy slogans.

## [1.0.0] - 2026-12-04

First public release.

- 旁听与发言：系统声音 → VAD → 本地识别 → 翻译 → 双语字幕，可选朗读；按住说话 / 一直说 / 点击开始结束，本地合成后写入虚拟麦克风，支持确认后发送。
- 说话人区分、内置多音色 TTS、术语表与常用语；历史记录与增量纪要，译文可修正；设备能力报告与一键体检；原声直通。
- 可选同网络字幕页与云端实时同传；源码公开，PolyForm Noncommercial 1.0.0（仅限非商业使用）；提供构建、测试、契约检查与打包脚本。

## Pre-release history

- 2026-11: listen and speak chains working end to end; local speech models, speaker diarization, TTS and virtual microphone integrated; main window, subtitle overlay, quick panel and onboarding usable; end-to-end tests and packaging in place; built on Rust, Tauri v2 and Svelte 5 with a local-first privacy boundary, platform abstraction, contract-first specs and automated checks.
