(() => {
  'use strict';

  const REPO = 'LUX-2026/interpreter';
  const REPO_API = `https://api.github.com/repos/${REPO}`;
  const RELEASES_API = `${REPO_API}/releases?per_page=30`;
  const LATEST_API = `${REPO_API}/releases/latest`;
  const SEMVER_TAG = /^v\d+\.\d+\.\d+/;
  const LANG_KEY = 'interpreter_site_lang';
  const CACHE_PREFIX = 'interpreter_gh_cache_v1:';

  function safeStorageGet(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function safeStorageSet(key, val) {
    try {
      localStorage.setItem(key, val);
    } catch {
      // Ignore blocked storage (e.g. private mode / sandboxed iframe)
    }
  }

  const I18N = {
    'zh-CN': {
      pageTitle: '同传箱 Interpreter — 本地优先的 macOS 实时会议同声传译',
      skip: '跳到正文',
      brand: '同传箱 Interpreter',
      'nav.speak': '按住说话',
      'nav.engines': '三路引擎',
      'nav.download': '下载与校验',
      'nav.cta': '下载 macOS 版',
      'hero.title': '开会<span class="listen-hl">听懂每一句</span>，<br />开口即刻传进会场',
      'hero.desc':
        '面向跨语言远程会议的 macOS 实时同声传译。系统音频直采出字幕与译音，按住说话即可把你的中文实时译进会场。',
      'hero.primary': '下载 macOS 最新版',
      'hero.secondary': '版本与 SHA256 校验',
      'hero.fact1': 'Apple Silicon & Intel Universal DMG',
      'hero.fact2': 'PolyForm Noncommercial 1.0.0',
      'replica1.tabDemo': '实机演示',
      'replica1.tabHud': '桌面双语浮窗',
      'replica1.tabLan': '局域网手机同屏',
      'hud.status': '字幕：开',
      'hud.scheme': '纯本地离线',
      'hud.swTrans': '译',
      'hud.swVoice': '音',
      'hud.swMin': '纪',
      'hud.collapse': '收起',
      'hud.displayMode': '显示内容',
      'hud.modeBoth': '双语',
      'hud.modeTrans': '仅译文',
      'hud.modeOrig': '仅原文',
      'hud.fontSize': '字号',
      'hud.sizeSm': '小',
      'hud.sizeMd': '中',
      'hud.sizeLg': '大',
      'hud.opacity': '不透明度',
      'hud.peer': '对方',
      'hud.peerMeta': 'EN → ZH',
      'hud.me': '我',
      'hud.meMeta': 'ZH → EN',
      'hud.hintLeft': '实时双语字幕',
      'hud.hintRight': '点击 Aa 调整显示 · 收起可折叠成小条',
      'hud.collapsedStatus': '在听 · 字幕已收起',
      'hud.collapsedPtt': '按住 Option 说话',
      'hud.expand': '展开字幕',
      'lan.qrNote': '同一 Wi-Fi · 扫码即看 · 无需安装 App',
      'lan.liveSync': '同步字幕中',
      'speak.kicker': 'SPEAK & VIRTUAL MIC',
      'speak.title': '按住说话，确认后再注进会场麦克风',
      'speak.sub':
        '按住热键收音、确认译文后注入虚拟麦克风，或切到「一直说」连续同传。',
      'speak.p1Title': '不派机器人进会',
      'speak.p1Desc': '直接工作在系统音频与虚拟麦克风层，Zoom、Teams、飞书与腾讯会议开箱即用。',
      'speak.p2Title': '不串音、不误播',
      'speak.p2Desc': '听说双通道彻底隔离，只传你的发言；支持先看译文预览再确认发送。',
      'speak.p3Title': '收起成小条照样用',
      'speak.p3Desc': '共享单窗口时可收起字幕窗，在小条上直接切换「按住说 / 一直说」。',
      'ptt.title': '按住热键说话',
      'ptt.replay': '重播演示',
      'ptt.spaceKey': 'Space',
      'ptt.idleOrig': '“下周二的上线计划不变，我们今天下午同步给欧洲团队。”',
      'ptt.idleTrans': '“Tuesday’s launch plan stays on track; we’ll sync with the Europe team this afternoon.”',
      'ptt.micTag': '麦克风',
      'ptt.speakingTag': '正在播报',
      'ptt.feishu': '飞书会议',
      'ptt.footnote': '只传你的发言，不会把会议对面的声音回传回去。',
      'media.heroTitle': '实机演示 · 听懂 / 说话 / 确认 / 切换',
      'media.overlayTitle': '真实界面 · 桌面实时双语字幕',
      'media.panelTitle': '真实界面 · 桌面快捷控制面板',
      'media.pause': '暂停',
      'media.play': '播放',
      'engines.kicker': 'PRIVACY & ROUTING',
      'engines.title': '三条通道独立切换，音频边界一目了然',
      'engines.sub':
        '会议音频默认不出本机；按需在纯本地、云端文字与端到端实时同传间切换。',
      'eng.local.name': '纯本地离线',
      'eng.local.tag': '免费 · 不联网',
      'eng.text.name': '云端文字',
      'eng.text.tag': '录音不出本机',
      'eng.s2s.name': '云端实时同传',
      'eng.s2s.tag': 'Gemini / 豆包',
      'eng.cmpLocalTitle': '纯本地离线 · 0费用 / 录音不出电脑',
      'eng.cmpLocalDesc': '语音识别、翻译与播报全在本机完成，断网也能开会。',
      'eng.cmpCloudTitle': '接入云端模型 · 追求极限质量',
      'eng.cmpCloudDesc': '可选只传文字做高精翻译，或显式开启端到端实时同传。',
      'eng.mPrivacy': '音频隐私',
      'eng.mCost': '调用成本',
      'eng.mLatency': '典型延迟',
      'dl.kicker': 'RELEASES & VERIFICATION',
      'dl.title': '下载 macOS 安装包与校验清单',
      'dl.loading': '正在实时同步 GitHub Releases…',
      'dl.recName': '标准推荐版 · 开箱即用',
      'dl.recDesc': '内置离线识别与语音模型，装好断网即可使用，适合绝大多数用户。',
      'dl.recBtn': '下载标准版 DMG',
      'dl.minName': '轻量版 · 适合自配云端 Key',
      'dl.minDesc': '不含预置离线大模型，安装包更小巧，适合自配云端 Key 或按需下载模型。',
      'dl.minBtn': '下载轻量版 DMG',
      'dl.notes': '发行说明 ↗',
      'dl.verifyDrawer': '校验与构建溯源（SHA256 / SBOM，可选）',
      'dl.verifyTitle': '构建溯源与完整性校验',
      'dl.packRec': '标准版',
      'dl.packMin': '轻量版',
      'dl.copy': '复制命令',
      'dl.copied': '已复制',
      'dl.history': '查看全部历史版本',
      'footer.licensePrefix': '同传箱 Interpreter · 开源协议：',
      'footer.licenseTerms': '许可条款 ↗',
      'footer.security': '安全说明 ↗',
    },
    en: {
      pageTitle: 'Interpreter — Local-First Real-Time Meeting Interpretation for macOS',
      skip: 'Skip to content',
      brand: 'Interpreter',
      'nav.speak': 'Push-to-Talk',
      'nav.engines': 'Engines',
      'nav.download': 'Download & Verify',
      'nav.cta': 'Download macOS',
      'hero.title': '<span class="listen-hl">Understand every word</span>,<br />speak straight into the room',
      'hero.desc':
        'Real-time macOS meeting interpreter. Captures system audio into live captions and voice, and injects your push-to-talk translation straight into the meeting.',
      'hero.primary': 'Download Latest macOS',
      'hero.secondary': 'Builds & SHA256 Verify',
      'hero.fact1': 'Apple Silicon & Intel Universal DMG',
      'hero.fact2': 'PolyForm Noncommercial 1.0.0',
      'replica1.tabDemo': 'Product Demo',
      'replica1.tabHud': 'Desktop HUD',
      'replica1.tabLan': 'LAN Phone Mirror',
      'hud.status': 'Captions: On',
      'hud.scheme': 'Local Offline',
      'hud.swTrans': 'Sub',
      'hud.swVoice': 'Voice',
      'hud.swMin': 'Notes',
      'hud.collapse': 'Collapse',
      'hud.displayMode': 'Display',
      'hud.modeBoth': 'Both',
      'hud.modeTrans': 'Trans',
      'hud.modeOrig': 'Source',
      'hud.fontSize': 'Font Size',
      'hud.sizeSm': 'S',
      'hud.sizeMd': 'M',
      'hud.sizeLg': 'L',
      'hud.opacity': 'Opacity',
      'hud.peer': 'Peer',
      'hud.peerMeta': 'EN → ZH',
      'hud.me': 'Me',
      'hud.meMeta': 'ZH → EN',
      'hud.hintLeft': 'Live bilingual captions',
      'hud.hintRight': 'Click Aa to customize · Collapse to pill',
      'hud.collapsedStatus': 'Listening · Captions collapsed',
      'hud.collapsedPtt': 'Hold Option to Speak',
      'hud.expand': 'Expand',
      'lan.qrNote': 'Same Wi-Fi · Scan to follow live · No app needed',
      'lan.liveSync': 'Live Sync',
      'speak.kicker': 'SPEAK & VIRTUAL MIC',
      'speak.title': 'Hold to speak, confirm before injecting',
      'speak.sub':
        'Hold your hotkey to capture, preview before injecting into the virtual mic, or switch to continuous Live mode.',
      'speak.p1Title': 'No Meeting Bot Needed',
      'speak.p1Desc': 'Works directly at the macOS audio & virtual mic layer with Zoom, Teams, Lark, and Tencent Meeting.',
      'speak.p2Title': 'No Echo or Accidental Broadcast',
      'speak.p2Desc': 'Listen and Speak channels stay isolated; review your translation before sending.',
      'speak.p3Title': 'Works Even When Collapsed',
      'speak.p3Desc': 'Collapse captions into a compact bar while sharing a window and keep speaking controls at hand.',
      'ptt.title': 'Push-to-Talk Hotkey',
      'ptt.replay': 'Replay',
      'ptt.spaceKey': 'Space',
      'ptt.idleOrig': '“Tuesday’s launch plan stays on track; we’ll sync with the Europe team this afternoon.”',
      'ptt.idleTrans': '“Tuesday’s launch plan stays on track; we’ll sync with the Europe team this afternoon.”',
      'ptt.micTag': 'Mic',
      'ptt.speakingTag': 'Speaking',
      'ptt.feishu': 'Lark / Feishu',
      'ptt.footnote': 'Only your translated speech is sent—meeting audio from others never loops back.',
      'media.heroTitle': 'Live Demo · Listen / Speak / Confirm / Switch',
      'media.overlayTitle': 'Real App · Live Desktop Captions',
      'media.panelTitle': 'Real App · Quick Control Panel',
      'media.pause': 'Pause',
      'media.play': 'Play',
      'engines.kicker': 'PRIVACY & ROUTING',
      'engines.title': 'Three independent channels with explicit audio boundaries',
      'engines.sub':
        'Meeting audio stays on your Mac by default; switch between Local Offline, Cloud Text, and Cloud Live Voice anytime.',
      'eng.local.name': 'Local Offline',
      'eng.local.tag': 'Free · Offline',
      'eng.text.name': 'Cloud Text',
      'eng.text.tag': 'Audio Stays Local',
      'eng.s2s.name': 'Cloud Live Voice',
      'eng.s2s.tag': 'Gemini / Doubao',
      'eng.cmpLocalTitle': 'Local Offline · $0 / Audio Never Leaves Mac',
      'eng.cmpLocalDesc': 'Speech recognition, translation, and voice output all run locally—works offline.',
      'eng.cmpCloudTitle': 'Cloud Models · Maximum Quality',
      'eng.cmpCloudDesc': 'Send text-only for top translation accuracy, or opt in to live voice-to-voice.',
      'eng.mPrivacy': 'Audio Privacy',
      'eng.mCost': 'API Cost',
      'eng.mLatency': 'Latency',
      'dl.kicker': 'RELEASES & VERIFICATION',
      'dl.title': 'Download macOS & Verify Attestation',
      'dl.loading': 'Syncing live data from GitHub Releases…',
      'dl.recName': 'Recommended · Ready Out of the Box',
      'dl.recDesc': 'Includes bundled offline speech recognition & voice models. System translation uses macOS language packs.',
      'dl.recBtn': 'Download Recommended DMG',
      'dl.minName': 'Minimal · Bring Your Own Cloud Key',
      'dl.minDesc': 'Smaller installer without bundled offline models. Ideal for cloud APIs or on-demand downloads.',
      'dl.minBtn': 'Download Minimal DMG',
      'dl.notes': 'Release Notes ↗',
      'dl.verifyDrawer': 'Checksums & Build Verification (SHA256 / SBOM, optional)',
      'dl.verifyTitle': 'Build Provenance & Integrity',
      'dl.packRec': 'Recommended',
      'dl.packMin': 'Minimal',
      'dl.copy': 'Copy',
      'dl.copied': 'Copied',
      'dl.history': 'Show all releases',
      'footer.licensePrefix': 'Interpreter · License: ',
      'footer.licenseTerms': 'License Terms ↗',
      'footer.security': 'Security ↗',
    },
  };

  let currentLang = safeStorageGet(LANG_KEY) === 'en' ? 'en' : 'zh-CN';
  let currentEngine = 'local';
  let pttState = 'idle';
  let pttTimer = null;
  let pttStartMs = 0;
  let selectedVerifyPack = 'recommended';
  let lastRepoData = null;
  let lastLatestRelease = null;
  let lastLatestStale = false;
  let lastValidReleases = [];

  const ENGINE_DATA = {
    local: {
      'zh-CN': {
        badges: [
          { text: '音频 100% 留在本机', cls: 'is-safe' },
          { text: '断网可用', cls: 'is-safe' },
          { text: '零外部 API 调用', cls: '' },
        ],
        summary: '系统音频与麦克风录音全程在本机 Apple Silicon / CPU 完成语音识别、翻译与合成，不产生任何网络上传。',
        nodes: ['本机系统音频', 'AEC + VAD', '本地 ASR + 翻译', '音频零上传', '本地浮窗 / 虚拟麦', '无外网依赖'],
        stroke2: '#3ecfb2',
        privacy: '零外发（完全离线）',
        cost: '¥0 / 分钟',
        latency: '本地实时流式',
      },
      en: {
        badges: [
          { text: '100% On-Device Audio', cls: 'is-safe' },
          { text: 'Works Offline', cls: 'is-safe' },
          { text: 'Zero Network Calls', cls: '' },
        ],
        summary: 'System audio and mic input are transcribed, translated, and synthesized locally on your Mac with zero external network traffic.',
        nodes: ['System Audio', 'AEC + VAD', 'Local ASR + MT', 'Zero Upload', 'HUD / Virtual Mic', 'Offline Ready'],
        stroke2: '#3ecfb2',
        privacy: 'On-device only',
        cost: '$0 / min',
        latency: 'Local streaming',
      },
    },
    'cloud-text': {
      'zh-CN': {
        badges: [
          { text: '音频仍留在本机', cls: 'is-safe' },
          { text: '仅发送转写文本', cls: '' },
          { text: '支持自定义密钥', cls: '' },
        ],
        summary: '语音识别依然在本机完成，音频字节绝不出机；仅将识别后的短句文本送入 DeepSeek / OpenAI / Anthropic 做高质量翻译与纪要。',
        nodes: ['本机系统音频', '本地 ASR 转写', '云端 LLM 翻译', '仅传纯文本', '本地浮窗 / 虚拟麦', '低 Token 消耗'],
        stroke2: '#3ecfb2',
        privacy: '音频不出本机',
        cost: '极低（纯文本）',
        latency: '约 0.6 – 1.2s',
      },
      en: {
        badges: [
          { text: 'Audio Stays Local', cls: 'is-safe' },
          { text: 'Text-Only to LLM', cls: '' },
          { text: 'BYO API Key', cls: '' },
        ],
        summary: 'ASR runs locally on your Mac so raw audio never leaves the device; only recognized text lines are sent to DeepSeek / OpenAI / Anthropic.',
        nodes: ['System Audio', 'Local ASR', 'Cloud LLM Text', 'Text Only', 'HUD / Virtual Mic', 'Low Token Cost'],
        stroke2: '#3ecfb2',
        privacy: 'Audio stays local',
        cost: 'Very low (text)',
        latency: '~0.6 – 1.2s',
      },
    },
    'cloud-s2s': {
      'zh-CN': {
        badges: [
          { text: '需显式勾选与首次告知', cls: 'is-optin' },
          { text: 'Gemini Live / 豆包同传 2.0', cls: '' },
          { text: '端到端音到音', cls: '' },
        ],
        summary: '仅当你在配置中显式开启「云端实时同传」并确认首次隐私告知后，才会建立端到端实时音频流，获得接近人类同传的低延迟与自然语调。',
        nodes: ['本机系统音频', '显式授权外发', 'Gemini / 豆包 2.0', '实时音到音流', '本地浮窗 / 虚拟麦', '低延迟译音'],
        stroke2: '#e8a33d',
        privacy: '显式授权后外发',
        cost: '按实时流计费',
        latency: '端到端超低延迟',
      },
      en: {
        badges: [
          { text: 'Explicit Opt-In & Disclosure', cls: 'is-optin' },
          { text: 'Gemini Live / Doubao 2.0', cls: '' },
          { text: 'End-to-End Voice', cls: '' },
        ],
        summary: 'Only streams audio externally after you explicitly enable Cloud S2S and acknowledge first-use disclosure, delivering natural voice-to-voice interpretation.',
        nodes: ['System Audio', 'Explicit Opt-In', 'Gemini / Doubao 2.0', 'Live S2S Stream', 'HUD / Virtual Mic', 'Natural Prosody'],
        stroke2: '#e8a33d',
        privacy: 'Explicit opt-in',
        cost: 'Streaming API rate',
        latency: 'Ultra-low E2E',
      },
    },
  };

  function t(key) {
    return (I18N[currentLang] && I18N[currentLang][key]) || I18N['zh-CN'][key] || key;
  }

  function formatDate(iso) {
    if (!iso) return '';
    return new Intl.DateTimeFormat(currentLang === 'en' ? 'en-US' : 'zh-CN', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(new Date(iso));
  }

  function formatNumber(n) {
    return new Intl.NumberFormat(currentLang === 'en' ? 'en-US' : 'zh-CN').format(n);
  }

  function formatSize(bytes) {
    if (!bytes) return 'Universal DMG';
    const mb = bytes / (1024 * 1024);
    return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(0)} MB`;
  }

  function applyLanguage() {
    document.documentElement.lang = currentLang;
    document.title = t('pageTitle');
    document.getElementById('lang-label').textContent = currentLang === 'en' ? '中文' : 'EN';

    for (const el of document.querySelectorAll('[data-i18n]')) {
      el.textContent = t(el.dataset.i18n);
    }
    for (const el of document.querySelectorAll('[data-i18n-html]')) {
      el.innerHTML = t(el.dataset.i18nHtml);
    }

    renderEngine();
    renderPttState();
    syncVideoLabels();
    if (lastRepoData) renderRepoStats(lastRepoData, lastValidReleases);
    if (lastLatestRelease) renderLatestRelease(lastLatestRelease);
    if (lastValidReleases.length) renderHistory(lastValidReleases);
  }

  document.getElementById('lang-toggle').addEventListener('click', () => {
    currentLang = currentLang === 'en' ? 'zh-CN' : 'en';
    safeStorageSet(LANG_KEY, currentLang);
    applyLanguage();
  });

  // Replica 1: Hero Demo / HUD / LAN Mirror tabs & HUD controls
  const tabDemo = document.getElementById('tab-demo');
  const tabHud = document.getElementById('tab-hud');
  const tabLan = document.getElementById('tab-lan');
  const panelDemo = document.getElementById('panel-demo');
  const panelHud = document.getElementById('panel-hud');
  const panelLan = document.getElementById('panel-lan');

  function setHeroTab(mode) {
    const isDemo = mode === 'demo';
    const isHud = mode === 'hud';
    const isLan = mode === 'lan';
    tabDemo.setAttribute('aria-selected', String(isDemo));
    tabHud.setAttribute('aria-selected', String(isHud));
    tabLan.setAttribute('aria-selected', String(isLan));
    panelDemo.hidden = !isDemo;
    panelHud.hidden = !isHud;
    panelLan.hidden = !isLan;
  }

  tabDemo.addEventListener('click', () => setHeroTab('demo'));
  tabHud.addEventListener('click', () => setHeroTab('hud'));
  tabLan.addEventListener('click', () => setHeroTab('lan'));

  for (const id of ['sw-trans', 'sw-voice', 'sw-min']) {
    const btn = document.getElementById(id);
    btn.addEventListener('click', () => {
      const next = btn.getAttribute('aria-pressed') !== 'true';
      btn.setAttribute('aria-pressed', String(next));
    });
  }

  const aaToggle = document.getElementById('aa-toggle');
  const aaPopover = document.getElementById('aa-popover');
  const hudWindow = document.getElementById('hud-window');
  const hudExpanded = document.getElementById('hud-expanded');
  const hudCollapsed = document.getElementById('hud-collapsed');

  aaToggle.addEventListener('click', () => {
    const open = aaPopover.hidden;
    aaPopover.hidden = !open;
    aaToggle.setAttribute('aria-expanded', String(open));
  });

  for (const btn of document.querySelectorAll('[data-hud-show]')) {
    btn.addEventListener('click', () => {
      hudWindow.dataset.show = btn.dataset.hudShow;
      for (const b of document.querySelectorAll('[data-hud-show]')) {
        b.setAttribute('aria-pressed', String(b === btn));
      }
    });
  }

  for (const btn of document.querySelectorAll('[data-hud-size]')) {
    btn.addEventListener('click', () => {
      hudWindow.dataset.size = btn.dataset.hudSize;
      for (const b of document.querySelectorAll('[data-hud-size]')) {
        b.setAttribute('aria-pressed', String(b === btn));
      }
    });
  }

  const opacityRange = document.getElementById('hud-opacity-range');
  const opacityVal = document.getElementById('hud-opacity-val');
  opacityRange.addEventListener('input', () => {
    const pct = Number(opacityRange.value);
    opacityVal.textContent = `${pct}%`;
    hudWindow.style.backgroundColor = `rgba(12, 18, 20, ${(pct / 100).toFixed(2)})`;
  });

  document.getElementById('collapse-btn').addEventListener('click', () => {
    aaPopover.hidden = true;
    aaToggle.setAttribute('aria-expanded', 'false');
    hudExpanded.hidden = true;
    hudCollapsed.hidden = false;
  });

  document.getElementById('expand-btn').addEventListener('click', () => {
    hudCollapsed.hidden = true;
    hudExpanded.hidden = false;
  });

  // Replica 2: Auto-playing 3-beat causal loop + click-to-replay
  const pttCapsule = document.getElementById('ptt-capsule');
  const pttStateLabel = document.getElementById('ptt-state-label');
  const pttMeterFill = document.getElementById('ptt-meter-fill');
  const pttOrig = document.getElementById('ptt-orig');
  const pttTrans = document.getElementById('ptt-trans');
  const pttHoldBtn = document.getElementById('ptt-hold-btn');
  const pttReplayBtn = document.getElementById('ptt-replay-btn');
  const vmicBadges = document.querySelectorAll('.vmic-badge');

  function renderPttState() {
    pttCapsule.dataset.state = pttState;
    const isEn = currentLang === 'en';
    const speaking = pttState === 'outputting';
    for (const badge of vmicBadges) {
      badge.textContent = speaking ? t('ptt.speakingTag') : t('ptt.micTag');
    }
    if (pttState === 'capturing') {
      pttStateLabel.textContent = isEn ? '1 · Hold & Speak' : '1 · 按住说话';
      pttMeterFill.style.width = '38%';
      pttOrig.textContent = '“下周二的上线计划不变，我们今天下午同步给欧洲团队。”';
      pttTrans.textContent = isEn ? 'Listening to your voice…' : '正在识别中文发言…';
    } else if (pttState === 'translating') {
      pttStateLabel.textContent = isEn ? '2 · Live Translation' : '2 · 译文预览';
      pttMeterFill.style.width = '74%';
      pttOrig.textContent = '“下周二的上线计划不变，我们今天下午同步给欧洲团队。”';
      pttTrans.textContent = '“Tuesday’s launch plan stays on track; we’ll sync with the Europe team this afternoon.”';
    } else {
      pttStateLabel.textContent = isEn ? '3 · Sent to Meeting' : '3 · 注入会场';
      pttMeterFill.style.width = '100%';
      pttOrig.textContent = '“下周二的上线计划不变，我们今天下午同步给欧洲团队。”';
      pttTrans.textContent = '“Tuesday’s launch plan stays on track; we’ll sync with the Europe team this afternoon.”';
    }
  }

  function startPttLoop() {
    clearTimeout(pttTimer);
    pttState = 'capturing';
    renderPttState();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      pttState = 'outputting';
      renderPttState();
      return;
    }
    pttTimer = setTimeout(() => {
      pttState = 'translating';
      renderPttState();
      pttTimer = setTimeout(() => {
        pttState = 'outputting';
        renderPttState();
      }, 2200);
    }, 2200);
  }

  pttHoldBtn.addEventListener('click', startPttLoop);
  pttReplayBtn.addEventListener('click', startPttLoop);
  startPttLoop();

  // Replica 3: 3-Way Engine Switcher + 2-Card Comparison
  function renderEngine() {
    const langKey = currentLang === 'en' ? 'en' : 'zh-CN';
    const data = ENGINE_DATA[currentEngine][langKey];
    for (const tab of document.querySelectorAll('.engine-tab')) {
      tab.setAttribute('aria-selected', String(tab.dataset.engine === currentEngine));
    }

    const badgesEl = document.getElementById('engine-badges');
    badgesEl.innerHTML = '';
    for (const b of data.badges) {
      const span = document.createElement('span');
      span.className = `b-badge ${b.cls}`.trim();
      span.textContent = b.text;
      badgesEl.appendChild(span);
    }

    document.getElementById('engine-summary').textContent = data.summary;
    const isLocal = currentEngine === 'local';
    for (const card of document.querySelectorAll('#engine-compare .compare-card')) {
      card.dataset.active = String((card.dataset.compare === 'local') === isLocal);
    }
    document.getElementById('engine-privacy').textContent = data.privacy;
    document.getElementById('engine-cost').textContent = data.cost;
    document.getElementById('engine-latency').textContent = data.latency;
  }

  for (const tab of document.querySelectorAll('.engine-tab')) {
    tab.addEventListener('click', () => {
      currentEngine = tab.dataset.engine;
      renderEngine();
    });
  }

  // Video & GIF play/pause + prefers-reduced-motion
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function syncVideoLabels() {
    for (const btn of document.querySelectorAll('[data-video-toggle]')) {
      const vid = document.getElementById(btn.dataset.videoToggle);
      if (!vid) continue;
      btn.textContent = vid.paused ? t('media.play') : t('media.pause');
    }
    for (const btn of document.querySelectorAll('[data-gif-toggle]')) {
      const img = document.getElementById(btn.dataset.gifToggle);
      if (!img) continue;
      const paused = img.dataset.paused === 'true';
      btn.textContent = paused ? t('media.play') : t('media.pause');
      btn.setAttribute('aria-pressed', String(paused));
    }
  }

  for (const btn of document.querySelectorAll('[data-gif-toggle]')) {
    const img = document.getElementById(btn.dataset.gifToggle);
    if (!img) continue;
    const setGifPaused = (paused) => {
      img.dataset.paused = String(paused);
      img.src = paused ? img.dataset.staticSrc : img.dataset.gifSrc;
      syncVideoLabels();
    };
    if (reducedMotion) setGifPaused(true);
    btn.addEventListener('click', () => setGifPaused(img.dataset.paused !== 'true'));
  }

  for (const btn of document.querySelectorAll('[data-video-toggle]')) {
    const vid = document.getElementById(btn.dataset.videoToggle);
    if (!vid) continue;
    if (reducedMotion) {
      vid.pause();
      vid.removeAttribute('autoplay');
    }
    vid.addEventListener('play', syncVideoLabels);
    vid.addEventListener('pause', syncVideoLabels);
    btn.addEventListener('click', () => {
      if (vid.paused) {
        vid.play().catch(() => {});
      } else {
        vid.pause();
      }
      syncVideoLabels();
    });
  }

  // Mobile sticky download bar
  const heroEl = document.querySelector('.hero');
  const mobileBar = document.getElementById('mobile-bar');
  if (heroEl && mobileBar && 'IntersectionObserver' in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          mobileBar.classList.toggle('is-visible', !entry.isIntersecting);
        }
      },
      { threshold: 0.08 },
    );
    observer.observe(heroEl);
  }

  // Copy attestation command
  const copyBtn = document.getElementById('copy-attest-btn');
  copyBtn.addEventListener('click', () => {
    const cmd = document.getElementById('attest-cmd').textContent;
    navigator.clipboard?.writeText(cmd).then(() => {
      copyBtn.textContent = t('dl.copied');
      setTimeout(() => {
        copyBtn.textContent = t('dl.copy');
      }, 1500);
    }).catch(() => {});
  });

  // History toggle
  document.getElementById('history-toggle').addEventListener('click', (e) => {
    const list = document.getElementById('history-list');
    const open = list.classList.toggle('open');
    e.currentTarget.setAttribute('aria-expanded', String(open));
  });

  // Live GitHub REST API with ETag If-None-Match localStorage cache & Link rel="next" pagination
  async function fetchJsonWithEtag(url) {
    const cacheKey = CACHE_PREFIX + url;
    let cached = null;
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) cached = JSON.parse(raw);
    } catch {
      cached = null;
    }

    const headers = { Accept: 'application/vnd.github+json' };
    if (cached && cached.etag) {
      headers['If-None-Match'] = cached.etag;
    }

    const res = await fetch(url, { headers });
    if (res.status === 304 && cached) {
      return { data: cached.data, link: cached.link || '', stale: false };
    }
    if (!res.ok) {
      if (cached && cached.data) {
        return { data: cached.data, link: cached.link || '', stale: true };
      }
      throw new Error(`GitHub API ${res.status}`);
    }

    const data = await res.json();
    const etag = res.headers.get('ETag') || '';
    const link = res.headers.get('Link') || '';
    try {
      localStorage.setItem(cacheKey, JSON.stringify({ etag, link, data, ts: Date.now() }));
    } catch {
      // Ignore quota errors
    }
    return { data, link, stale: false };
  }

  function parseNextLink(linkHeader) {
    if (!linkHeader) return null;
    const parts = linkHeader.split(',');
    for (const part of parts) {
      const match = part.match(/<([^>]+)>;\s*rel="next"/);
      if (match) return match[1];
    }
    return null;
  }

  async function fetchAllReleases() {
    const all = [];
    let anyStale = false;
    let url = RELEASES_API;
    let guard = 0;
    while (url && guard < 10) {
      guard += 1;
      const { data, link, stale } = await fetchJsonWithEtag(url);
      if (stale) anyStale = true;
      if (!Array.isArray(data)) break;
      all.push(...data);
      url = parseNextLink(link);
    }
    return { releases: all, stale: anyStale };
  }

  const validRelease = (r) =>
    Boolean(r && !r.draft && SEMVER_TAG.test(r.tag_name) && (r.assets || []).some((a) => a.name.endsWith('.dmg')));

  const pickDmg = (assets, pack) =>
    (assets || []).find((a) => a.name.endsWith('.dmg') && a.name.includes(`-${pack}-`));

  function renderRepoStats(repo, releases) {
    const statsEl = document.getElementById('repo-stats');
    const stars = repo?.stargazers_count;
    const totalDl = releases.reduce(
      (sum, rel) =>
        sum +
        (rel.assets || [])
          .filter((a) => a.name.endsWith('.dmg'))
          .reduce((s, a) => s + (a.download_count || 0), 0),
      0,
    );

    if (typeof stars === 'number') {
      const heroStars = document.getElementById('hero-stars');
      heroStars.hidden = false;
      heroStars.textContent = `★ ${formatNumber(stars)} Stars`;
      document.getElementById('stat-stars').textContent = `★ ${formatNumber(stars)} Stars`;
    }
    document.getElementById('stat-downloads').textContent =
      currentLang === 'en' ? `${formatNumber(totalDl)} DMG Downloads` : `累计下载 ${formatNumber(totalDl)} 次`;
    const tagEl = document.getElementById('stat-release-tag');
    if (lastLatestRelease) {
      tagEl.hidden = false;
      tagEl.textContent = `${lastLatestRelease.tag_name}${lastLatestRelease.prerelease ? ' (Pre-release)' : ''}`;
    } else {
      tagEl.hidden = true;
    }
    statsEl.hidden = false;
  }

  function renderVerifyPanel(rel) {
    const assets = (rel && rel.assets) || [];
    const rec = pickDmg(assets, 'recommended');
    const min = pickDmg(assets, 'minimal');
    const chosenDmg =
      (selectedVerifyPack === 'minimal' ? min || rec : rec || min) || assets.find((a) => a.name.endsWith('.dmg'));

    for (const btn of document.querySelectorAll('[data-verify-pack]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.verifyPack === selectedVerifyPack));
    }

    const shaSums = assets.find((a) => a.name === 'SHA256SUMS' || a.name === 'SHA256SUMS.txt');
    const matchingSha =
      (chosenDmg && assets.find((a) => a.name === `${chosenDmg.name}.sha256`)) ||
      assets.find((a) => a.name.endsWith('.sha256') && a.name.includes(`-${selectedVerifyPack}-`)) ||
      assets.find((a) => a.name.endsWith('.sha256'));
    const sbom = assets.find((a) => a.name.includes('sbom') && a.name.endsWith('.json'));

    const linkShaSums = document.getElementById('link-sha256sums');
    const linkRecSha = document.getElementById('link-rec-sha');
    const linkSbom = document.getElementById('link-sbom');

    linkShaSums.hidden = !shaSums;
    if (shaSums) {
      linkShaSums.href = shaSums.browser_download_url;
      linkShaSums.textContent = `${shaSums.name} ↗`;
    }

    linkRecSha.hidden = !matchingSha;
    if (matchingSha) {
      linkRecSha.href = matchingSha.browser_download_url;
      linkRecSha.textContent = `${matchingSha.name} ↗`;
    }

    linkSbom.hidden = !sbom;
    if (sbom) {
      linkSbom.href = sbom.browser_download_url;
      linkSbom.textContent = `${sbom.name} ↗`;
    }

    if (chosenDmg) {
      document.getElementById('attest-cmd').textContent = `gh attestation verify ${chosenDmg.name} --repo ${REPO}`;
    } else {
      document.getElementById('attest-cmd').textContent = `gh attestation verify <${selectedVerifyPack}-dmg> --repo ${REPO}`;
    }
  }

  for (const btn of document.querySelectorAll('[data-verify-pack]')) {
    btn.addEventListener('click', () => {
      selectedVerifyPack = btn.dataset.verifyPack;
      renderVerifyPanel(lastLatestRelease);
    });
  }

  function renderLatestRelease(rel) {
    const assets = rel.assets || [];
    const rec = pickDmg(assets, 'recommended');
    const min = pickDmg(assets, 'minimal');
    const anyDmg = assets.find((a) => a.name.endsWith('.dmg'));
    const primary = rec || min || anyDmg;

    const staleTag = lastLatestStale ? (currentLang === 'en' ? ' (cached)' : '（缓存）') : '';
    document.getElementById('hero-version').textContent = `macOS 15.0+ · Universal · ${rel.tag_name}`;
    document.getElementById('mobile-bar-ver').textContent = `${rel.tag_name} · macOS 15.0+`;
    document.getElementById('dl-subtitle').textContent =
      currentLang === 'en'
        ? `Latest release: ${rel.tag_name} (published ${formatDate(rel.published_at)})${staleTag}`
        : `当前最新：${rel.tag_name}（发布于 ${formatDate(rel.published_at)}）${staleTag}`;

    if (primary) {
      const heroBtn = document.getElementById('hero-dl-btn');
      heroBtn.href = primary.browser_download_url;
      heroBtn.textContent =
        currentLang === 'en' ? `Download macOS (${rel.tag_name})` : `下载 macOS 版 (${rel.tag_name})`;
      document.getElementById('hero-meta').textContent = `${primary.name} · ${formatSize(primary.size)}`;
      document.getElementById('nav-dl-btn').href = primary.browser_download_url;
      document.getElementById('mobile-dl-btn').href = primary.browser_download_url;
    }

    if (rec) {
      document.getElementById('rec-btn').href = rec.browser_download_url;
      document.getElementById('rec-size').textContent = formatSize(rec.size);
    }
    if (min) {
      document.getElementById('min-btn').href = min.browser_download_url;
      document.getElementById('min-size').textContent = formatSize(min.size);
    }

    document.getElementById('rec-notes').href = rel.html_url;
    document.getElementById('min-notes').href = rel.html_url;

    renderVerifyPanel(rel);

    const highlightsEl = document.getElementById('release-highlights');
    const lines = (rel.body || '')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('- ') || l.startsWith('* '))
      .slice(0, 4);
    if (lines.length) {
      highlightsEl.innerHTML = '';
      const title = document.createElement('strong');
      title.textContent = currentLang === 'en' ? `Release Highlights (${rel.tag_name})` : `版本亮点（${rel.tag_name}）`;
      const ul = document.createElement('ul');
      ul.style.margin = '8px 0 0';
      ul.style.paddingLeft = '18px';
      for (const line of lines) {
        const li = document.createElement('li');
        li.textContent = line.replace(/^[-*]\s+/, '');
        ul.appendChild(li);
      }
      highlightsEl.appendChild(title);
      highlightsEl.appendChild(ul);
      highlightsEl.hidden = false;
    }
  }

  function renderHistory(releases) {
    if (!releases.length) return;
    document.getElementById('history-wrap').hidden = false;
    document.getElementById('history-label').textContent =
      currentLang === 'en' ? `Show all releases (${releases.length})` : `查看全部历史版本（${releases.length}）`;

    const list = document.getElementById('history-list');
    list.innerHTML = '';
    for (const rel of releases) {
      const rec = pickDmg(rel.assets, 'recommended');
      const min = pickDmg(rel.assets, 'minimal');
      const row = document.createElement('div');
      row.className = 'h-row';

      const left = document.createElement('div');
      const ver = document.createElement('span');
      ver.className = 'h-ver';
      ver.textContent = rel.tag_name;
      const date = document.createElement('span');
      date.className = 'h-date';
      const preLabel = rel.prerelease ? (currentLang === 'en' ? ' · Pre-release' : ' · 预发布') : '';
      date.textContent = `${formatDate(rel.published_at)}${preLabel}`;
      left.appendChild(ver);
      left.appendChild(date);

      const links = document.createElement('div');
      links.className = 'h-links';
      if (rec) {
        const a = document.createElement('a');
        a.href = rec.browser_download_url;
        a.textContent =
          currentLang === 'en' ? `Recommended (${formatSize(rec.size)})` : `标准版 (${formatSize(rec.size)})`;
        links.appendChild(a);
      }
      if (min) {
        const a = document.createElement('a');
        a.href = min.browser_download_url;
        a.textContent =
          currentLang === 'en' ? `Minimal (${formatSize(min.size)})` : `轻量版 (${formatSize(min.size)})`;
        links.appendChild(a);
      }
      const notes = document.createElement('a');
      notes.href = rel.html_url;
      notes.target = '_blank';
      notes.rel = 'noreferrer';
      notes.textContent = t('dl.notes');
      links.appendChild(notes);

      row.appendChild(left);
      row.appendChild(links);
      list.appendChild(row);
    }
  }

  async function hydrateGitHub() {
    try {
      const [repoRes, releasesRes] = await Promise.all([
        fetchJsonWithEtag(REPO_API).then((r) => r.data).catch(() => null),
        fetchAllReleases().catch(() => null),
      ]);

      lastRepoData = repoRes;
      const allReleases = releasesRes ? releasesRes.releases : null;
      const listStale = releasesRes ? releasesRes.stale : true;
      lastValidReleases = Array.isArray(allReleases) ? allReleases.filter(validRelease) : [];

      let latestRes = null;
      if (allReleases === null || lastValidReleases.length > 0) {
        latestRes = await fetchJsonWithEtag(LATEST_API).catch(() => null);
      }

      const freshMarkedLatest = latestRes && !latestRes.stale ? latestRes.data : null;
      const staleMarkedLatest = latestRes && latestRes.stale ? latestRes.data : null;

      let latest = null;
      let latestStale = false;

      if (validRelease(freshMarkedLatest)) {
        latest = lastValidReleases.find((r) => r.tag_name === freshMarkedLatest.tag_name) || freshMarkedLatest;
        latestStale = false;
      } else if (lastValidReleases.length > 0) {
        latest = lastValidReleases.find((r) => !r.prerelease) || lastValidReleases[0];
        latestStale = listStale;
      } else if (validRelease(staleMarkedLatest)) {
        latest = staleMarkedLatest;
        latestStale = true;
      }

      lastLatestRelease = latest;
      lastLatestStale = latestStale;

      if (repoRes || lastValidReleases.length) {
        renderRepoStats(repoRes, lastValidReleases);
      }

      if (latest) {
        renderLatestRelease(latest);
        if (lastValidReleases.length) renderHistory(lastValidReleases);
      } else {
        renderVerifyPanel(null);
        document.getElementById('dl-subtitle').textContent =
          currentLang === 'en'
            ? 'No public DMG release found yet. Visit GitHub Releases for builds.'
            : '当前尚未发布公开 DMG 安装包，可前往 GitHub Releases 查看。';
      }
    } catch {
      renderVerifyPanel(null);
      document.getElementById('dl-subtitle').textContent =
        currentLang === 'en'
          ? 'Visit GitHub Releases directly to download the latest build.'
          : '直接前往 GitHub Releases 下载最新版本。';
    }
  }

  applyLanguage();
  hydrateGitHub();
})();
