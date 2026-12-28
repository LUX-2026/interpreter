//! 云端语音直传统一抽象（2-Hop 音频转写 + 1-Hop 音频直译）与可扩展厂商 Profile 注册表。
//!
//! 设计目标：
//! - 上层（`SpeakActor`）只感知统一的 [`CloudSpeech`] trait 与 [`CloudSpeechOutcome`]（`Transcribed` / `Translated`），
//!   不耦合任何厂商特判或 HTTP 协议细节。
//! - 所有主流厂商按三种正交协议统一收敛（新增服务商只需在 [`resolve_speech_profile`] 增补一条声明式规则）：
//!   1. [`SpeechProtocol::MultipartAsr`]：REST `multipart/form-data`（DeepSeek `/v1/tools/asr`、OpenAI、智谱 GLM、自定义兼容站）
//!   2. [`SpeechProtocol::ChatAsr`]：多模态 Chat Completions 转写（阿里云百炼 `qwen3-asr-flash`，`DataUri` + `asr_options`）
//!   3. [`SpeechProtocol::DirectAudioTranslate`]：1-Hop 多模态音频直译并流式输出原文与译文（Gemini、OpenAI Audio、Qwen-Omni）
//! - 严格隐私约束：`Debug` 不打印用户语音原文、译文、PCM 样本或 API Key；网络错误只输出结构化 [`TranslateError`]。

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use ptt_core::{Lang, UtteranceId};

use crate::clean::clean_output;
use crate::http::{join, raw_from_reqwest, raw_from_status};
use crate::local::is_loopback;
use crate::prompt::{sanitize_src, Hotword};
use crate::resilience::{body_signals_quota, classify, RawFailure};
use crate::router::BackendSpec;
use crate::thinking::{
    host_of_url, is_aliyun_backend, is_bigmodel_backend, is_deepseek_backend, is_gemini_backend,
    is_gemini_openai_compat, is_groq_host, is_openai_official_host, is_openrouter_host,
    is_siliconflow_host, ThinkingDisable,
};
use crate::{BoxFuture, ContextTurn, TrKind, TranslateError};

/// 上行标准采样率（16 kHz 单声道 16-bit PCM WAV）。
pub const CLOUD_ASR_SAMPLE_RATE: u32 = 16_000;

/// 1-Hop 音频直译分段边界标记：原文块与译文块。
pub const DIRECT_SRC_DELIM: &str = "<<<SRC>>>";
pub const DIRECT_TRANS_DELIM: &str = "<<<TRANS>>>";

/// 最多允许的自动分段数量（防极端长录音扇出过多请求；超出立即退回本地 ASR）。
const MAX_AUDIO_CHUNKS: usize = 8;

/// 云端听音工作模式（供 UI 状态与健康指标展示）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloudSpeechMode {
    /// 2-Hop：云端听音（转写）→ 走现有译中纠错翻译链路。
    TwoHopAsr,
    /// 1-Hop：云端直接听音并流式返回原文 + 译文。
    OneHopAudioTranslate,
}

impl CloudSpeechMode {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::TwoHopAsr => "two_hop_asr",
            Self::OneHopAudioTranslate => "one_hop_audio_translate",
        }
    }
}

/// 用户可覆盖的云端听音协议模式（对应配置 `llm.backends.<id>.asr_mode`）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum AsrModeOverride {
    /// 根据厂商/主机与模型自动选择最佳协议（默认）。
    #[default]
    Auto,
    /// 强制走 REST `POST {base_url}audio/transcriptions`（或 DeepSeek `/tools/asr`）。
    Transcriptions,
    /// 强制走多模态 Chat Completions `input_audio` 转写。
    ChatAudio,
    /// 用户显式关闭该后端的云端听音，发言仅使用本机识别。
    Off,
}

impl AsrModeOverride {
    pub fn parse(raw: Option<&str>) -> Self {
        match raw.map(str::trim).map(str::to_ascii_lowercase).as_deref() {
            Some("transcriptions") => Self::Transcriptions,
            Some("chat_audio") => Self::ChatAudio,
            Some("off") => Self::Off,
            _ => Self::Auto,
        }
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Transcriptions => "transcriptions",
            Self::ChatAudio => "chat_audio",
            Self::Off => "off",
        }
    }
}

/// 当前配置下的云端听音静态能力描述（不含密钥与网址）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CloudSpeechCapability {
    /// 静态不支持云端听音（`intentional_off = true` 表示用户主动设为 `off`；否则为无云端后端 / 缺 Key / 纯文本厂商等）。
    StaticUnsupported { intentional_off: bool },
    /// 就绪并绑定了具体厂商 Profile。
    Ready {
        mode: CloudSpeechMode,
        provider_tag: &'static str,
        asr_model: String,
    },
}

impl CloudSpeechCapability {
    pub fn is_ready(&self) -> bool {
        matches!(self, Self::Ready { .. })
    }

    pub fn is_intentional_off(&self) -> bool {
        matches!(
            self,
            Self::StaticUnsupported {
                intentional_off: true
            }
        )
    }
}

/// 请求里的音频 Base64 编码方式（消除“裸 Base64 vs Data URI”厂商差异）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AudioEncoding {
    /// OpenAI / Gemini：`input_audio.data = "<RAW_B64>"` / `inline_data.data = "<RAW_B64>"`。
    RawBase64,
    /// 阿里云百炼 DashScope：`input_audio.data = "data:audio/wav;base64,<RAW_B64>"`。
    DataUri,
}

/// REST `multipart/form-data` 协议字段布局。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MultipartLayout {
    /// DeepSeek `POST {base_url}tools/asr`：仅允许 `file`（16-bit PCM WAV，≤120s / 8MiB），无 `model`/`prompt`。
    DeepSeekTools,
    /// OpenAI / 标准兼容 `POST {base_url}audio/transcriptions`：`file`、`model`、`response_format=json`、可选 `language`/`prompt`。
    OpenAiWhisper,
    /// 智谱 BigModel `POST {base_url}audio/transcriptions`：`file`、`model`、`stream=false`、可选 `prompt`/`hotwords`（≤30s）。
    BigModelAsr,
}

/// Chat Completions 多模态听音协议方言。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChatAsrDialect {
    /// 阿里云百炼 DashScope (`qwen3-asr-flash`)：`input_audio.data = data:audio/wav;base64,...` + `asr_options`。
    DashScope,
    /// 标准类 OpenAI 协议（OpenAI / OpenRouter / Gemini OpenAI 兼容 / OneAPI）：`input_audio: { data: <raw_b64>, format: "wav" }`，不发 `asr_options`。
    OpenAiInputAudio,
}

/// 三类正交上行语音协议。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SpeechProtocol {
    MultipartAsr(MultipartLayout),
    ChatAsr {
        encoding: AudioEncoding,
        dialect: ChatAsrDialect,
    },
    DirectAudioTranslate {
        encoding: AudioEncoding,
    },
}

impl SpeechProtocol {
    pub const fn mode(self) -> CloudSpeechMode {
        match self {
            Self::MultipartAsr(_) | Self::ChatAsr { .. } => CloudSpeechMode::TwoHopAsr,
            Self::DirectAudioTranslate { .. } => CloudSpeechMode::OneHopAudioTranslate,
        }
    }

    pub const fn kind_tag(self) -> &'static str {
        match self {
            Self::MultipartAsr(_) => "transcriptions",
            Self::ChatAsr { .. } => "chat_audio",
            Self::DirectAudioTranslate { .. } => "direct_audio",
        }
    }
}

/// 解析后的厂商听音规格快照（纯数据）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpeechProfile {
    pub provider_tag: &'static str,
    pub protocol: SpeechProtocol,
    pub base_url: String,
    pub chat_model: String,
    pub asr_model: String,
    pub max_segment_s: u32,
    pub thinking: ThinkingDisable,
}

/// 根据后端配置、可选 `asr_model` 覆盖解析云端语音 Profile；返回 `None` 代表静态不支持。
///
/// 等价于 [`resolve_speech_profile_with_mode`] 传入 [`AsrModeOverride::Auto`]。
pub fn resolve_speech_profile(
    spec: &BackendSpec,
    asr_model_override: Option<&str>,
) -> Option<SpeechProfile> {
    resolve_speech_profile_with_mode(spec, asr_model_override, AsrModeOverride::Auto)
}

/// 根据后端配置、可选 `asr_model` 与 `asr_mode` 覆盖解析云端语音 Profile；返回 `None` 代表静态不支持或已关闭。
///
/// 因为设置页「快速预设」会将 `kind` 统一存为 `"openai_compat"`，此处同时匹配 `spec.kind` 与规范化 `base_url` 主机名。
pub fn resolve_speech_profile_with_mode(
    spec: &BackendSpec,
    asr_model_override: Option<&str>,
    asr_mode: AsrModeOverride,
) -> Option<SpeechProfile> {
    if asr_mode == AsrModeOverride::Off {
        return None;
    }
    if !spec.is_cloud() || spec.base_url.trim().is_empty() {
        return None;
    }
    if matches!(spec.kind.as_str(), "anthropic" | "cohere") {
        return None;
    }
    if !matches!(
        spec.kind.as_str(),
        "openai_compat" | "deepseek" | "gemini" | "bigmodel" | "aliyun"
    ) {
        return None;
    }

    let base_url = crate::providers::normalize_base_url(&spec.kind, &spec.base_url);
    let host = host_of_url(&base_url);
    let chat_model_lower = spec.model.trim().to_ascii_lowercase();
    let override_model = asr_model_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    // 1. DeepSeek：仅走 standalone /v1/tools/asr（聊天接口无音频输入）
    if is_deepseek_backend(&spec.kind, &host) {
        if asr_mode == AsrModeOverride::ChatAudio {
            return None;
        }
        return Some(SpeechProfile {
            provider_tag: "deepseek",
            protocol: SpeechProtocol::MultipartAsr(MultipartLayout::DeepSeekTools),
            base_url,
            chat_model: spec.model.clone(),
            asr_model: String::new(),
            max_segment_s: 115,
            thinking: ThinkingDisable::None,
        });
    }

    // 2a. Google Gemini OpenAI 兼容端点 (/v1beta/openai/)：kind="openai_compat" 走 OpenAI input_audio 方言，非原生 Gemini inline_data
    if is_gemini_openai_compat(&spec.kind, &base_url, &host) {
        if asr_mode == AsrModeOverride::Transcriptions {
            return Some(SpeechProfile {
                provider_tag: "gemini_openai",
                protocol: SpeechProtocol::MultipartAsr(MultipartLayout::OpenAiWhisper),
                base_url,
                chat_model: spec.model.clone(),
                asr_model: override_model.unwrap_or_else(|| "whisper-1".into()),
                max_segment_s: 30,
                thinking: ThinkingDisable::None,
            });
        }
        return Some(SpeechProfile {
            provider_tag: "gemini_openai",
            protocol: SpeechProtocol::ChatAsr {
                encoding: AudioEncoding::RawBase64,
                dialect: ChatAsrDialect::OpenAiInputAudio,
            },
            base_url,
            chat_model: spec.model.clone(),
            asr_model: override_model.unwrap_or_else(|| spec.model.clone()),
            max_segment_s: 45,
            thinking: ThinkingDisable::None,
        });
    }

    // 2b. Google Gemini 原生：全系支持 1-Hop DirectAudioTranslate（RawBase64 inline_data）
    if is_gemini_backend(&spec.kind, &host) {
        if asr_mode == AsrModeOverride::Transcriptions {
            return None;
        }
        let target_model = override_model.unwrap_or_else(|| spec.model.clone());
        let thinking = ThinkingDisable::for_backend(&spec.kind, &base_url, &target_model);
        return Some(SpeechProfile {
            provider_tag: "gemini",
            protocol: SpeechProtocol::DirectAudioTranslate {
                encoding: AudioEncoding::RawBase64,
            },
            base_url,
            chat_model: spec.model.clone(),
            asr_model: target_model,
            max_segment_s: 45,
            thinking,
        });
    }

    // 3. 阿里云百炼 / 通义千问：Omni 走 1-Hop（DataUri），其余走 qwen3-asr-flash ChatAsr（DataUri）
    if is_aliyun_backend(&spec.kind, &host) {
        if asr_mode == AsrModeOverride::Transcriptions {
            return None;
        }
        if asr_mode == AsrModeOverride::Auto
            && override_model.is_none()
            && chat_model_lower.contains("omni")
        {
            let thinking = ThinkingDisable::for_backend(&spec.kind, &base_url, &spec.model);
            return Some(SpeechProfile {
                provider_tag: "aliyun",
                protocol: SpeechProtocol::DirectAudioTranslate {
                    encoding: AudioEncoding::DataUri,
                },
                base_url,
                chat_model: spec.model.clone(),
                asr_model: spec.model.clone(),
                max_segment_s: 30,
                thinking,
            });
        }
        return Some(SpeechProfile {
            provider_tag: "aliyun",
            protocol: SpeechProtocol::ChatAsr {
                encoding: AudioEncoding::DataUri,
                dialect: ChatAsrDialect::DashScope,
            },
            base_url,
            chat_model: spec.model.clone(),
            asr_model: override_model.unwrap_or_else(|| "qwen3-asr-flash".into()),
            max_segment_s: 30,
            thinking: ThinkingDisable::None,
        });
    }

    // 4. OpenAI 官方：*-audio* 且未指定独立 asr_model 时走 1-Hop，ChatAudio 走 input_audio，其余走 gpt-4o-mini-transcribe
    if is_openai_official_host(&host) {
        if asr_mode == AsrModeOverride::ChatAudio {
            let model = override_model.unwrap_or_else(|| {
                if chat_model_lower.contains("audio") && !chat_model_lower.contains("transcribe") {
                    spec.model.clone()
                } else {
                    "gpt-4o-mini-audio-preview".into()
                }
            });
            return Some(SpeechProfile {
                provider_tag: "openai",
                protocol: SpeechProtocol::ChatAsr {
                    encoding: AudioEncoding::RawBase64,
                    dialect: ChatAsrDialect::OpenAiInputAudio,
                },
                base_url,
                chat_model: spec.model.clone(),
                asr_model: model,
                max_segment_s: 45,
                thinking: ThinkingDisable::None,
            });
        }
        if asr_mode == AsrModeOverride::Auto
            && override_model.is_none()
            && chat_model_lower.contains("audio")
            && !chat_model_lower.contains("transcribe")
        {
            return Some(SpeechProfile {
                provider_tag: "openai",
                protocol: SpeechProtocol::DirectAudioTranslate {
                    encoding: AudioEncoding::RawBase64,
                },
                base_url,
                chat_model: spec.model.clone(),
                asr_model: spec.model.clone(),
                max_segment_s: 45,
                thinking: ThinkingDisable::None,
            });
        }
        return Some(SpeechProfile {
            provider_tag: "openai",
            protocol: SpeechProtocol::MultipartAsr(MultipartLayout::OpenAiWhisper),
            base_url,
            chat_model: spec.model.clone(),
            asr_model: override_model.unwrap_or_else(|| "gpt-4o-mini-transcribe".into()),
            max_segment_s: 30,
            thinking: ThinkingDisable::None,
        });
    }

    // 5. 智谱 BigModel：glm-asr-2512 MultipartAsr（硬限 30s，按 28s 自动切片）
    if is_bigmodel_backend(&spec.kind, &host) {
        if asr_mode == AsrModeOverride::ChatAudio {
            return Some(SpeechProfile {
                provider_tag: "bigmodel",
                protocol: SpeechProtocol::ChatAsr {
                    encoding: AudioEncoding::RawBase64,
                    dialect: ChatAsrDialect::OpenAiInputAudio,
                },
                base_url,
                chat_model: spec.model.clone(),
                asr_model: override_model.unwrap_or_else(|| spec.model.clone()),
                max_segment_s: 30,
                thinking: ThinkingDisable::None,
            });
        }
        return Some(SpeechProfile {
            provider_tag: "bigmodel",
            protocol: SpeechProtocol::MultipartAsr(MultipartLayout::BigModelAsr),
            base_url,
            chat_model: spec.model.clone(),
            asr_model: override_model.unwrap_or_else(|| "glm-asr-2512".into()),
            max_segment_s: 28,
            thinking: ThinkingDisable::None,
        });
    }

    // 6. 知名 OpenAI 兼容平台（Groq / 硅基流动 / OpenRouter）
    if is_groq_host(&host) {
        if asr_mode == AsrModeOverride::ChatAudio {
            return Some(SpeechProfile {
                provider_tag: "groq",
                protocol: SpeechProtocol::ChatAsr {
                    encoding: AudioEncoding::RawBase64,
                    dialect: ChatAsrDialect::OpenAiInputAudio,
                },
                base_url,
                chat_model: spec.model.clone(),
                asr_model: override_model.unwrap_or_else(|| spec.model.clone()),
                max_segment_s: 30,
                thinking: ThinkingDisable::None,
            });
        }
        return Some(SpeechProfile {
            provider_tag: "groq",
            protocol: SpeechProtocol::MultipartAsr(MultipartLayout::OpenAiWhisper),
            base_url,
            chat_model: spec.model.clone(),
            asr_model: override_model.unwrap_or_else(|| "whisper-large-v3-turbo".into()),
            max_segment_s: 30,
            thinking: ThinkingDisable::None,
        });
    }

    if is_siliconflow_host(&host) {
        if asr_mode == AsrModeOverride::ChatAudio {
            return Some(SpeechProfile {
                provider_tag: "siliconflow",
                protocol: SpeechProtocol::ChatAsr {
                    encoding: AudioEncoding::RawBase64,
                    dialect: ChatAsrDialect::OpenAiInputAudio,
                },
                base_url,
                chat_model: spec.model.clone(),
                asr_model: override_model.unwrap_or_else(|| spec.model.clone()),
                max_segment_s: 30,
                thinking: ThinkingDisable::None,
            });
        }
        return Some(SpeechProfile {
            provider_tag: "siliconflow",
            protocol: SpeechProtocol::MultipartAsr(MultipartLayout::OpenAiWhisper),
            base_url,
            chat_model: spec.model.clone(),
            asr_model: override_model.unwrap_or_else(|| "FunAudioLLM/SenseVoiceSmall".into()),
            max_segment_s: 30,
            thinking: ThinkingDisable::None,
        });
    }

    if is_openrouter_host(&host) {
        if asr_mode == AsrModeOverride::Transcriptions {
            return Some(SpeechProfile {
                provider_tag: "openrouter",
                protocol: SpeechProtocol::MultipartAsr(MultipartLayout::OpenAiWhisper),
                base_url,
                chat_model: spec.model.clone(),
                asr_model: override_model.unwrap_or_else(|| "whisper-1".into()),
                max_segment_s: 30,
                thinking: ThinkingDisable::None,
            });
        }
        return Some(SpeechProfile {
            provider_tag: "openrouter",
            protocol: SpeechProtocol::ChatAsr {
                encoding: AudioEncoding::RawBase64,
                dialect: ChatAsrDialect::OpenAiInputAudio,
            },
            base_url,
            chat_model: spec.model.clone(),
            asr_model: override_model.unwrap_or_else(|| spec.model.clone()),
            max_segment_s: 45,
            thinking: ThinkingDisable::None,
        });
    }

    // 7. 自定义 OpenAI 兼容站 / 中转（OneAPI / NewAPI / LiteLLM 等）
    if spec.kind == "openai_compat" {
        if asr_mode == AsrModeOverride::ChatAudio {
            return Some(SpeechProfile {
                provider_tag: "custom_openai_compat",
                protocol: SpeechProtocol::ChatAsr {
                    encoding: AudioEncoding::RawBase64,
                    dialect: ChatAsrDialect::OpenAiInputAudio,
                },
                base_url,
                chat_model: spec.model.clone(),
                asr_model: override_model.unwrap_or_else(|| spec.model.clone()),
                max_segment_s: 45,
                thinking: ThinkingDisable::None,
            });
        }
        return Some(SpeechProfile {
            provider_tag: "custom_openai_compat",
            protocol: SpeechProtocol::MultipartAsr(MultipartLayout::OpenAiWhisper),
            base_url,
            chat_model: spec.model.clone(),
            asr_model: override_model.unwrap_or_else(|| "whisper-1".into()),
            max_segment_s: 30,
            thinking: ThinkingDisable::None,
        });
    }

    None
}

/// 云端听音请求（`Debug` 仅打印计数，不含用户文本/音频样本）。
#[derive(Clone)]
pub struct CloudSpeechRequest {
    pub id: UtteranceId,
    pub pcm: Vec<f32>,
    pub src_lang: Lang,
    pub dst_lang: Lang,
    pub hotwords: Vec<Hotword>,
    pub context: Vec<ContextTurn>,
    pub background: Option<String>,
    pub today: Option<String>,
    pub max_tokens: u32,
}

impl std::fmt::Debug for CloudSpeechRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CloudSpeechRequest")
            .field("id", &self.id)
            .field("pcm_samples", &self.pcm.len())
            .field("hotwords", &self.hotwords.len())
            .field("context_turns", &self.context.len())
            .finish()
    }
}

/// 云端听音输出（不含敏感日志；上层按类型继续译中纠错翻译或直接上屏/确认）。
#[derive(Clone, PartialEq, Eq)]
pub enum CloudSpeechOutcome {
    /// 2-Hop：转写结果，随后走原有 `StartTranslate`（带 `fixes: true` + `history` + 译中纠错）。
    Transcribed {
        src: String,
        lang: Option<String>,
        backend: String,
        model: String,
    },
    /// 1-Hop：原文与译文一次返回（流式阶段已通过 [`CloudSpeechSink`] 推送）。
    Translated {
        src: String,
        dst: String,
        backend: String,
        model: String,
    },
}

impl std::fmt::Debug for CloudSpeechOutcome {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Transcribed {
                src,
                backend,
                model,
                ..
            } => f
                .debug_struct("Transcribed")
                .field("src_chars", &src.chars().count())
                .field("backend", backend)
                .field("model", model)
                .finish(),
            Self::Translated {
                src,
                dst,
                backend,
                model,
            } => f
                .debug_struct("Translated")
                .field("src_chars", &src.chars().count())
                .field("dst_chars", &dst.chars().count())
                .field("backend", backend)
                .field("model", model)
                .finish(),
        }
    }
}

/// 云端听音失败分类（驱动熔断与粘性不支持缓存；绝不含用户文本或密钥）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CloudSpeechError {
    /// 当前服务商/中转站不支持该音频接口或模型不支持音频输入：本配置周期内粘性回退本地 ASR。
    Unsupported,
    /// 鉴权或额度问题（401/402/403/余额耗尽）：立即停止尝试，回退本地 ASR 并提示。
    AuthOrQuota(TranslateError),
    /// 瞬时故障（超时、网络抖动、5xx、限流、畸形/空响应）：本次直接回退本地 ASR 并计入熔断。
    Transient(TranslateError),
}

/// 1-Hop 流式回调。2-Hop 实现无需调用它。
pub trait CloudSpeechSink: Send + Sync {
    /// 原文正在流式到来（仅作内部或可选扩展；定稿原文走 `src_final`）。
    fn src_delta(&self, _text: &str) {}
    /// 检测到 `<<<TRANS>>>`，原文部分已完整确定。
    fn src_final(&self, _src: &str) {}
    /// 译文增量，可直接流式推送至发言字幕草稿。
    fn dst_delta(&self, _text: &str) {}
}

#[derive(Default, Debug, Clone, Copy)]
pub struct NoCloudSpeechSink;

impl CloudSpeechSink for NoCloudSpeechSink {}

/// 上层依赖的唯一云端听音抽象。
pub trait CloudSpeech: Send + Sync {
    /// 当前配置的静态能力；变更配置后会更新 `config_fingerprint`。
    fn capability(&self) -> CloudSpeechCapability;

    /// 配置指纹（kind/url/model/asr_model/key 变更即变），用于复位上层健康缓存。
    fn config_fingerprint(&self) -> u64;

    /// 执行一次云端听音（2-Hop 转写或 1-Hop 音直译）。
    fn process<'a>(
        &'a self,
        req: &'a CloudSpeechRequest,
        sink: &'a dyn CloudSpeechSink,
    ) -> BoxFuture<'a, Result<CloudSpeechOutcome, CloudSpeechError>>;
}

/// 静态不支持占位实现（本地模式 / 无云端后端 / 缺 Key）。
#[derive(Debug, Clone, Copy, Default)]
pub struct NoopCloudSpeech;

impl CloudSpeech for NoopCloudSpeech {
    fn capability(&self) -> CloudSpeechCapability {
        CloudSpeechCapability::StaticUnsupported {
            intentional_off: false,
        }
    }

    fn config_fingerprint(&self) -> u64 {
        0
    }

    fn process<'a>(
        &'a self,
        _req: &'a CloudSpeechRequest,
        _sink: &'a dyn CloudSpeechSink,
    ) -> BoxFuture<'a, Result<CloudSpeechOutcome, CloudSpeechError>> {
        Box::pin(async { Err(CloudSpeechError::Unsupported) })
    }
}

/// 用户主动将后端 `asr_mode` 设为 `off` 时的占位实现：静音回本地且不弹“不支持”告警。
#[derive(Debug, Clone, Copy, Default)]
pub struct OffCloudSpeech;

impl CloudSpeech for OffCloudSpeech {
    fn capability(&self) -> CloudSpeechCapability {
        CloudSpeechCapability::StaticUnsupported {
            intentional_off: true,
        }
    }

    fn config_fingerprint(&self) -> u64 {
        1
    }

    fn process<'a>(
        &'a self,
        _req: &'a CloudSpeechRequest,
        _sink: &'a dyn CloudSpeechSink,
    ) -> BoxFuture<'a, Result<CloudSpeechOutcome, CloudSpeechError>> {
        Box::pin(async { Err(CloudSpeechError::Unsupported) })
    }
}

/// 生成约 0.9s 16kHz 合成探测音样本（用于设置页用户手动点击“测试听音”时探活权限与接口，绝不自动调用）。
pub fn probe_speech_sample() -> Vec<f32> {
    let n = (CLOUD_ASR_SAMPLE_RATE as usize * 9) / 10;
    let rate = CLOUD_ASR_SAMPLE_RATE as f32;
    let mut pcm = Vec::with_capacity(n);
    for i in 0..n {
        let t = i as f32 / rate;
        let env = (i.min(400) as f32 / 400.0).min((n - i).min(400) as f32 / 400.0);
        let s = (2.0 * std::f32::consts::PI * 440.0 * t).sin() * 0.12
            + (2.0 * std::f32::consts::PI * 880.0 * t).sin() * 0.05;
        pcm.push(s * env);
    }
    pcm
}

/// 将 16kHz 单声道 `f32` PCM 编码为标准 44 字节头部 + 16-bit LE WAV。
pub fn encode_wav_16k_mono(pcm: &[f32]) -> Vec<u8> {
    let data_bytes = (pcm.len() * 2) as u32;
    let riff_size = 36u32.saturating_add(data_bytes);
    let mut out = Vec::with_capacity(44 + pcm.len() * 2);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_size.to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes()); // PCM chunk size
    out.extend_from_slice(&1u16.to_le_bytes()); // format = PCM (1)
    out.extend_from_slice(&1u16.to_le_bytes()); // channels = 1
    out.extend_from_slice(&CLOUD_ASR_SAMPLE_RATE.to_le_bytes()); // sample rate
    out.extend_from_slice(&(CLOUD_ASR_SAMPLE_RATE * 2).to_le_bytes()); // byte rate
    out.extend_from_slice(&2u16.to_le_bytes()); // block align
    out.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());
    for &s in pcm {
        let clamped = s.clamp(-1.0, 1.0);
        let q = (clamped * 32767.0).round() as i16;
        out.extend_from_slice(&q.to_le_bytes());
    }
    out
}

fn next_boundary() -> String {
    static SEQ: AtomicU64 = AtomicU64::new(1);
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    format!("----ptt-speech-boundary-{n}")
}

fn sanitize_disp_token(s: &str) -> String {
    s.chars()
        .filter(|c| !matches!(c, '"' | '\r' | '\n'))
        .collect()
}

/// 极简纯 Rust RFC 7578 `multipart/form-data` 构造器（零额外 reqwest feature）。
/// 返回 `(Content-Type header 值, body bytes)`。
pub fn build_multipart_form(
    text_fields: &[(&str, &str)],
    file_field: (&str, &str, &str, &[u8]),
) -> (String, Vec<u8>) {
    let boundary = next_boundary();
    let total_est = 256 + file_field.3.len() + text_fields.len() * 96;
    let mut body = Vec::with_capacity(total_est);

    for (name, val) in text_fields {
        let name = sanitize_disp_token(name);
        body.extend_from_slice(b"--");
        body.extend_from_slice(boundary.as_bytes());
        body.extend_from_slice(b"\r\nContent-Disposition: form-data; name=\"");
        body.extend_from_slice(name.as_bytes());
        body.extend_from_slice(b"\"\r\n\r\n");
        body.extend_from_slice(val.as_bytes());
        body.extend_from_slice(b"\r\n");
    }

    let (fname_field, filename, mime, bytes) = file_field;
    body.extend_from_slice(b"--");
    body.extend_from_slice(boundary.as_bytes());
    body.extend_from_slice(b"\r\nContent-Disposition: form-data; name=\"");
    body.extend_from_slice(sanitize_disp_token(fname_field).as_bytes());
    body.extend_from_slice(b"\"; filename=\"");
    body.extend_from_slice(sanitize_disp_token(filename).as_bytes());
    body.extend_from_slice(b"\"\r\nContent-Type: ");
    body.extend_from_slice(sanitize_disp_token(mime).as_bytes());
    body.extend_from_slice(b"\r\n\r\n");
    body.extend_from_slice(bytes);
    body.extend_from_slice(b"\r\n--");
    body.extend_from_slice(boundary.as_bytes());
    body.extend_from_slice(b"--\r\n");

    (format!("multipart/form-data; boundary={boundary}"), body)
}

/// 在超过厂商单段时长限制时，尽量在低能量静音点将 PCM 切为多段，避免截断单词。
pub fn split_pcm_segments(pcm: &[f32], sample_rate: u32, max_secs: u32) -> Vec<&[f32]> {
    let max_samples = (sample_rate as usize).saturating_mul(max_secs.max(1) as usize);
    if pcm.len() <= max_samples || max_samples == 0 {
        return vec![pcm];
    }
    let search_back = (sample_rate as usize)
        .saturating_mul(2)
        .min(max_samples / 3);
    let win = (sample_rate as usize / 50).max(160); // ~20ms
    let min_chunk = (sample_rate as usize).min(max_samples / 2);

    let mut out = Vec::new();
    let mut start = 0usize;
    while start < pcm.len() {
        let remaining = pcm.len() - start;
        if remaining <= max_samples {
            out.push(&pcm[start..]);
            break;
        }
        let hard_end = start + max_samples;
        let scan_from = hard_end.saturating_sub(search_back).max(start + min_chunk);
        let mut best_cut = hard_end;
        if scan_from + win <= hard_end {
            let mut best_energy = f64::INFINITY;
            let mut pos = scan_from;
            while pos + win <= hard_end {
                let e: f64 = pcm[pos..pos + win]
                    .iter()
                    .map(|&s| f64::from(s) * f64::from(s))
                    .sum();
                if e < best_energy {
                    best_energy = e;
                    best_cut = pos + win / 2;
                }
                pos += win;
            }
        }
        out.push(&pcm[start..best_cut]);
        start = best_cut;
        if out.len() >= MAX_AUDIO_CHUNKS {
            if start < pcm.len() {
                out.push(&pcm[start..]);
            }
            break;
        }
    }
    out
}

/// 抽取短热词提示文本（给 Whisper `prompt` 或 DashScope `system` 消息，避免超长）。
fn format_asr_prompt(hotwords: &[Hotword], max_terms: usize) -> Option<String> {
    let mut terms = Vec::new();
    for h in hotwords {
        let t = h.term.trim();
        if t.is_empty() {
            continue;
        }
        if !terms
            .iter()
            .any(|existing: &String| existing.eq_ignore_ascii_case(t))
        {
            terms.push(t.to_string());
        }
        if terms.len() >= max_terms {
            break;
        }
    }
    (!terms.is_empty()).then(|| terms.join(", "))
}

/// 将 `zh-CN` / `en-US` 等归一化为 Whisper 喜欢的 ISO-639-1 前缀（`zh`/`en`/`ja`…）。
fn iso639_hint(lang: &Lang) -> Option<&str> {
    let raw = lang.0.trim();
    if raw.is_empty() || raw.eq_ignore_ascii_case("auto") {
        return None;
    }
    let code = raw.split(['-', '_']).next().unwrap_or(raw).trim();
    (!code.is_empty() && code.len() <= 8).then_some(code)
}

/// 清洗 1-Hop 原文（去多余引号与外围控制空白）。
fn clean_direct_src(raw: &str) -> String {
    raw.replace("\r\n", "\n")
        .replace('\r', "\n")
        .trim()
        .trim_matches('"')
        .trim_matches('“')
        .trim_matches('”')
        .trim()
        .to_string()
}

/// 解析 1-Hop 音频直译响应：`<<<SRC>>>\n...\n<<<TRANS>>>\n...` -> `(src, dst)`。
pub fn parse_direct_audio_reply(raw: &str) -> Result<(String, String), TranslateError> {
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    let mut t = normalized.trim();
    if let Some(rest) = t.strip_prefix("```") {
        let rest = rest.split_once('\n').map_or(rest, |x| x.1);
        t = rest.trim_end().trim_end_matches("```").trim();
    }
    let Some(src_start) = t.find(DIRECT_SRC_DELIM) else {
        return Err(TranslateError::new(TrKind::Bad).with_detail("reason=missing_src_delim"));
    };
    let after_src = &t[src_start + DIRECT_SRC_DELIM.len()..];
    let Some((raw_src, raw_trans)) = after_src.split_once(DIRECT_TRANS_DELIM) else {
        return Err(TranslateError::new(TrKind::Bad).with_detail("reason=missing_trans_delim"));
    };
    let src = clean_direct_src(raw_src);
    if src.is_empty() {
        return Err(TranslateError::new(TrKind::Bad).with_detail("reason=empty_src"));
    }
    let dst = clean_output(raw_trans.trim(), &src)?;
    Ok((src, dst))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DirectPhase {
    WaitSrc,
    InSrc,
    InDst,
    Aborted,
}

/// 1-Hop 流式定界符状态机：在识别到 `<<<SRC>>>` 与 `<<<TRANS>>>` 期间截留半截定界符，绝不把标记泄露到 UI。
pub struct DirectAudioStreamFilter<'a> {
    sink: &'a dyn CloudSpeechSink,
    phase: DirectPhase,
    pending: String,
    src_acc: String,
    dst_started: bool,
}

impl<'a> DirectAudioStreamFilter<'a> {
    pub fn new(sink: &'a dyn CloudSpeechSink) -> Self {
        Self {
            sink,
            phase: DirectPhase::WaitSrc,
            pending: String::new(),
            src_acc: String::new(),
            dst_started: false,
        }
    }

    pub fn push(&mut self, chunk: &str) {
        if self.phase == DirectPhase::Aborted || chunk.is_empty() {
            return;
        }
        self.pending.push_str(chunk);
        loop {
            match self.phase {
                DirectPhase::Aborted => break,
                DirectPhase::WaitSrc => {
                    if let Some(pos) = self.pending.find(DIRECT_SRC_DELIM) {
                        let skip = pos + DIRECT_SRC_DELIM.len();
                        self.pending.drain(..skip);
                        // 去掉紧邻定界符后的单个换行
                        while self.pending.starts_with('\r') || self.pending.starts_with('\n') {
                            self.pending.remove(0);
                        }
                        self.phase = DirectPhase::InSrc;
                        continue;
                    }
                    // 若模型完全没遵循定界符协议（且不含围栏），停止流式以免错把译文/解析泄露成原文
                    let trimmed = self.pending.trim_start();
                    if trimmed.len() > 48
                        && !trimmed.starts_with('<')
                        && !trimmed.starts_with("```")
                    {
                        self.phase = DirectPhase::Aborted;
                    }
                    break;
                }
                DirectPhase::InSrc => {
                    if let Some(pos) = self.pending.find(DIRECT_TRANS_DELIM) {
                        let tail = self.pending[..pos]
                            .trim_end_matches(['\r', '\n'])
                            .to_string();
                        if !tail.is_empty() {
                            self.src_acc.push_str(&tail);
                            self.sink.src_delta(&tail);
                        }
                        let final_src = clean_direct_src(&self.src_acc);
                        if !final_src.is_empty() {
                            self.sink.src_final(&final_src);
                        }
                        let skip = pos + DIRECT_TRANS_DELIM.len();
                        self.pending.drain(..skip);
                        self.phase = DirectPhase::InDst;
                        continue;
                    }
                    let max_hold = DIRECT_TRANS_DELIM.len() + 2;
                    let scan_start = self
                        .pending
                        .char_indices()
                        .rev()
                        .take_while(|(i, _)| self.pending.len() - *i <= max_hold)
                        .last()
                        .map_or(self.pending.len(), |(i, _)| i);
                    let mut hold_from = self.pending.len();
                    for (i, _) in self.pending[scan_start..].char_indices() {
                        let idx = scan_start + i;
                        let tail = &self.pending[idx..];
                        if "\r\n<<<TRANS>>>".starts_with(tail)
                            || "\n<<<TRANS>>>".starts_with(tail)
                            || DIRECT_TRANS_DELIM.starts_with(tail)
                        {
                            hold_from = idx;
                            break;
                        }
                    }
                    if hold_from > 0 {
                        let safe = self.pending[..hold_from].to_string();
                        self.src_acc.push_str(&safe);
                        self.sink.src_delta(&safe);
                        self.pending.drain(..hold_from);
                    }
                    break;
                }
                DirectPhase::InDst => {
                    if !self.dst_started {
                        let rest = self.pending.trim_start_matches(['\r', '\n', ' ']);
                        if rest.is_empty() {
                            self.pending.clear();
                            break;
                        }
                        if matches!(rest, "`" | "``") {
                            break;
                        }
                        if rest.starts_with("```") {
                            if let Some(nl) = rest.find('\n') {
                                let offset = self.pending.len() - rest.len() + nl + 1;
                                self.pending.drain(..offset);
                                continue;
                            }
                            if rest.len() < 16 {
                                break;
                            }
                        }
                        let stripped = rest.trim_start_matches(['"', '“', '\r', '\n']);
                        let drop_n = self.pending.len() - stripped.len();
                        self.pending.drain(..drop_n);
                        if self.pending.is_empty() {
                            break;
                        }
                        self.dst_started = true;
                    }
                    let mut hold_from = self.pending.len();
                    for (idx, ch) in self.pending.char_indices().rev() {
                        if matches!(ch, '`' | '"' | '”' | '\r' | '\n' | ' ') {
                            hold_from = idx;
                        } else {
                            break;
                        }
                    }
                    if hold_from > 0 {
                        let out = self.pending[..hold_from].to_string();
                        self.sink.dst_delta(&out);
                        self.pending.drain(..hold_from);
                    }
                    break;
                }
            }
        }
    }

    /// 流正常结束时冲洗末尾截留的安全译文字符（剥离尾随围栏/引号）。
    pub fn finish(&mut self) {
        if self.phase != DirectPhase::InDst {
            self.pending.clear();
            return;
        }
        let mut tail = self.pending.trim_end_matches(['\r', '\n', ' ']);
        while let Some(stripped) = tail.strip_suffix("```") {
            tail = stripped.trim_end_matches(['\r', '\n', ' ']);
        }
        tail = tail.trim_end_matches(['"', '”', '\r', '\n']);
        if !tail.is_empty() {
            self.sink.dst_delta(tail);
        }
        self.pending.clear();
    }
}

fn classify_http_failure(
    status: u16,
    headers: Option<&reqwest::header::HeaderMap>,
    body: &str,
) -> CloudSpeechError {
    if matches!(status, 404 | 405 | 415 | 501) {
        return CloudSpeechError::Unsupported;
    }
    let body_low = body.to_ascii_lowercase();
    if matches!(status, 400 | 422) {
        let too_short = body_low.contains("too short")
            || body_low.contains("audio_too_short")
            || body_low.contains("min_duration");
        if !too_short
            && [
                "not support",
                "unsupported",
                "does not support",
                "unknown endpoint",
                "unknown path",
                "unknown_url",
                "unrecognized request",
                "no route",
                "invalid url",
                "invalid_url",
                "model_not_found",
                "does not exist",
                "input_audio",
                "modalities",
                "multimodal",
                "audio_not_supported",
                "cannot process audio",
            ]
            .iter()
            .any(|k| body_low.contains(k))
        {
            return CloudSpeechError::Unsupported;
        }
    }
    let tr_err = classify(false, &raw_from_status(status, headers, body));
    if matches!(tr_err.kind, TrKind::Auth | TrKind::Quota)
        || (status == 429 && body_signals_quota(body))
    {
        return CloudSpeechError::AuthOrQuota(tr_err);
    }
    CloudSpeechError::Transient(tr_err)
}

#[cfg(feature = "genai")]
fn classify_genai_speech(e: &genai::Error) -> CloudSpeechError {
    use genai::Error as E;
    match e {
        E::HttpError {
            status,
            headers,
            body,
            ..
        } => classify_http_failure(status.as_u16(), Some(headers), body),
        E::WebModelCall { webc_error, .. } | E::WebAdapterCall { webc_error, .. } => {
            match webc_error {
                genai::webc::Error::ResponseFailedStatus {
                    status,
                    headers,
                    body,
                } => classify_http_failure(status.as_u16(), Some(headers), body),
                _ => {
                    let tr_err = crate::genai_backend::classify_genai(e, false);
                    CloudSpeechError::Transient(tr_err)
                }
            }
        }
        _ => {
            let tr_err = crate::genai_backend::classify_genai(e, false);
            if matches!(
                tr_err.kind,
                TrKind::Auth | TrKind::Quota | TrKind::Unconfigured
            ) {
                CloudSpeechError::AuthOrQuota(tr_err)
            } else {
                CloudSpeechError::Transient(tr_err)
            }
        }
    }
}

/// 基于真实 HTTP (`reqwest`) + `genai` 的 [`CloudSpeech`] 实现。
#[cfg(feature = "genai")]
pub struct GenaiCloudSpeech {
    backend: String,
    profile: SpeechProfile,
    http: reqwest::Client,
    genai_client: Option<genai::Client>,
    api_key: crate::secret::Secret,
    timeout: Duration,
    fingerprint: u64,
}

#[cfg(feature = "genai")]
impl GenaiCloudSpeech {
    pub fn new(
        spec: &BackendSpec,
        key: Option<&crate::secret::Secret>,
        asr_model_override: Option<&str>,
        timeout: Duration,
    ) -> Result<Self, TranslateError> {
        Self::with_mode(
            spec,
            key,
            asr_model_override,
            AsrModeOverride::Auto,
            timeout,
        )
    }

    pub fn with_mode(
        spec: &BackendSpec,
        key: Option<&crate::secret::Secret>,
        asr_model_override: Option<&str>,
        asr_mode: AsrModeOverride,
        timeout: Duration,
    ) -> Result<Self, TranslateError> {
        let Some(profile) = resolve_speech_profile_with_mode(spec, asr_model_override, asr_mode)
        else {
            return Err(
                TranslateError::new(TrKind::Unconfigured).with_detail("reason=speech_unsupported")
            );
        };
        let Some(key_ref) = key.filter(|k| !k.is_empty()) else {
            return Err(TranslateError::new(TrKind::Unconfigured).with_detail("reason=key_missing"));
        };
        let api_key = crate::secret::Secret::new(key_ref.expose());
        let is_lb = is_loopback(&profile.base_url);
        if !profile.base_url.starts_with("https://") && !is_lb {
            return Err(
                TranslateError::new(TrKind::Unconfigured).with_detail("reason=insecure_cloud")
            );
        }

        let http = crate::genai_backend::http_client(is_lb)?;
        let genai_client = if matches!(
            profile.protocol,
            SpeechProtocol::DirectAudioTranslate { .. }
        ) {
            Some(crate::genai_backend::build_client_with(
                spec,
                Some(&api_key),
                http.clone(),
            )?)
        } else {
            None
        };

        let mut h = DefaultHasher::new();
        spec.name.hash(&mut h);
        spec.kind.hash(&mut h);
        profile.base_url.hash(&mut h);
        profile.chat_model.hash(&mut h);
        profile.asr_model.hash(&mut h);
        profile.provider_tag.hash(&mut h);
        profile.protocol.kind_tag().hash(&mut h);
        asr_mode.as_str().hash(&mut h);
        api_key.expose().hash(&mut h);
        let fingerprint = h.finish().max(2);

        Ok(Self {
            backend: spec.name.clone(),
            profile,
            http,
            genai_client,
            api_key,
            timeout,
            fingerprint,
        })
    }

    async fn send_multipart(
        &self,
        url: &str,
        field_refs: &[(&str, &str)],
        wav: &[u8],
    ) -> Result<(u16, reqwest::header::HeaderMap, String), CloudSpeechError> {
        let (ct, body) = build_multipart_form(field_refs, ("file", "speech.wav", "audio/wav", wav));
        let send_fut = self
            .http
            .post(url)
            .bearer_auth(self.api_key.expose())
            .header(reqwest::header::CONTENT_TYPE, ct)
            .body(body)
            .send();

        let resp = tokio::time::timeout(self.timeout, send_fut)
            .await
            .map_err(|_| CloudSpeechError::Transient(TranslateError::new(TrKind::Timeout)))?
            .map_err(|e| CloudSpeechError::Transient(classify(false, &raw_from_reqwest(&e))))?;

        let status = resp.status().as_u16();
        let headers = resp.headers().clone();
        let text_body = tokio::time::timeout(self.timeout, resp.text())
            .await
            .map_err(|_| CloudSpeechError::Transient(TranslateError::new(TrKind::Timeout)))?
            .map_err(|e| CloudSpeechError::Transient(classify(false, &raw_from_reqwest(&e))))?;
        Ok((status, headers, text_body))
    }

    async fn call_multipart_chunk(
        &self,
        layout: MultipartLayout,
        pcm: &[f32],
        req: &CloudSpeechRequest,
    ) -> Result<String, CloudSpeechError> {
        let wav = encode_wav_16k_mono(pcm);
        let (rel_path, fields, hotwords_json): (&str, Vec<(&str, String)>, Option<String>) =
            match layout {
                MultipartLayout::DeepSeekTools => ("tools/asr", Vec::new(), None),
                MultipartLayout::OpenAiWhisper => {
                    let mut f = vec![
                        ("model", self.profile.asr_model.clone()),
                        ("response_format", "json".to_string()),
                    ];
                    if let Some(lang) = iso639_hint(&req.src_lang) {
                        f.push(("language", lang.to_string()));
                    }
                    if let Some(prompt) = format_asr_prompt(&req.hotwords, 25) {
                        f.push(("prompt", prompt));
                    }
                    ("audio/transcriptions", f, None)
                }
                MultipartLayout::BigModelAsr => {
                    let mut f = vec![
                        ("model", self.profile.asr_model.clone()),
                        ("stream", "false".to_string()),
                    ];
                    let hw: Vec<String> = req
                        .hotwords
                        .iter()
                        .map(|h| h.term.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .take(100)
                        .collect();
                    let hw_json = (!hw.is_empty())
                        .then(|| serde_json::to_string(&hw).ok())
                        .flatten();
                    if let Some(prompt) = format_asr_prompt(&req.hotwords, 20) {
                        f.push(("prompt", prompt));
                    }
                    ("audio/transcriptions", f, hw_json)
                }
            };

        let mut field_refs: Vec<(&str, &str)> =
            fields.iter().map(|(k, v)| (*k, v.as_str())).collect();
        if let Some(ref hw) = hotwords_json {
            field_refs.push(("hotwords", hw.as_str()));
        }
        let url = join(&self.profile.base_url, rel_path).ok_or(CloudSpeechError::Unsupported)?;

        let (mut status, mut headers, mut text_body) =
            self.send_multipart(&url, &field_refs, &wav).await?;

        // 部分第三方中转站或模型（如 SenseVoiceSmall）会以 400/422 拒绝 response_format / prompt / language：退化为极简 (file, model) 重试一次
        if layout == MultipartLayout::OpenAiWhisper
            && matches!(status, 400 | 422)
            && fields.len() > 1
        {
            let low = text_body.to_ascii_lowercase();
            let fatal = low.contains("too short")
                || low.contains("audio_too_short")
                || low.contains("min_duration")
                || low.contains("model_not_found")
                || low.contains("does not exist");
            if !fatal {
                let minimal = [("model", self.profile.asr_model.as_str())];
                (status, headers, text_body) = self.send_multipart(&url, &minimal, &wav).await?;
            }
        }

        if !(200..300).contains(&status) {
            return Err(classify_http_failure(status, Some(&headers), &text_body));
        }
        let parsed: serde_json::Value = serde_json::from_str(&text_body)
            .map_err(|_| CloudSpeechError::Transient(classify(false, &RawFailure::BadBody)))?;
        let transcript = parsed
            .get("text")
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .unwrap_or_default()
            .to_string();
        Ok(transcript)
    }

    async fn call_chat_asr_chunk(
        &self,
        encoding: AudioEncoding,
        dialect: ChatAsrDialect,
        pcm: &[f32],
        req: &CloudSpeechRequest,
    ) -> Result<String, CloudSpeechError> {
        use base64::Engine as _;
        let wav = encode_wav_16k_mono(pcm);
        let b64 = base64::engine::general_purpose::STANDARD.encode(&wav);
        let payload_data = match encoding {
            AudioEncoding::RawBase64 => b64,
            AudioEncoding::DataUri => format!("data:audio/wav;base64,{b64}"),
        };

        let mut messages = Vec::new();
        let body_json = match dialect {
            ChatAsrDialect::DashScope => {
                if let Some(prompt) = format_asr_prompt(&req.hotwords, 30) {
                    messages.push(serde_json::json!({
                        "role": "system",
                        "content": format!("Custom vocabulary (prefer these spellings): {prompt}")
                    }));
                }
                messages.push(serde_json::json!({
                    "role": "user",
                    "content": [{
                        "type": "input_audio",
                        "input_audio": { "data": payload_data }
                    }]
                }));
                let mut body = serde_json::json!({
                    "model": self.profile.asr_model,
                    "messages": messages,
                    "stream": false,
                    "asr_options": {
                        "enable_itn": true
                    }
                });
                if let Some(lang) = iso639_hint(&req.src_lang) {
                    body["asr_options"]["language"] = serde_json::json!(lang);
                }
                body
            }
            ChatAsrDialect::OpenAiInputAudio => {
                let mut sys = String::from(
                    "You are a precise speech-to-text transcriber. Listen to the audio and output ONLY the exact verbatim transcript with punctuation in the original spoken language. Do not translate, summarize, answer, or explain.",
                );
                if let Some(lang) = iso639_hint(&req.src_lang) {
                    sys.push_str(&format!("\nExpected spoken language: {lang}."));
                }
                if let Some(prompt) = format_asr_prompt(&req.hotwords, 30) {
                    sys.push_str(&format!("\nPreferred spellings/terms: {prompt}"));
                }
                messages.push(serde_json::json!({
                    "role": "system",
                    "content": sys
                }));
                messages.push(serde_json::json!({
                    "role": "user",
                    "content": [
                        {
                            "type": "input_audio",
                            "input_audio": { "data": payload_data, "format": "wav" }
                        },
                        {
                            "type": "text",
                            "text": "Transcribe the audio verbatim."
                        }
                    ]
                }));
                serde_json::json!({
                    "model": self.profile.asr_model,
                    "messages": messages,
                    "stream": false,
                    "temperature": 0.0
                })
            }
        };

        let url = join(&self.profile.base_url, "chat/completions")
            .ok_or(CloudSpeechError::Unsupported)?;
        let send_fut = self
            .http
            .post(&url)
            .bearer_auth(self.api_key.expose())
            .json(&body_json)
            .send();

        let resp = tokio::time::timeout(self.timeout, send_fut)
            .await
            .map_err(|_| CloudSpeechError::Transient(TranslateError::new(TrKind::Timeout)))?
            .map_err(|e| CloudSpeechError::Transient(classify(false, &raw_from_reqwest(&e))))?;

        let status = resp.status().as_u16();
        let headers = resp.headers().clone();
        let text_body = tokio::time::timeout(self.timeout, resp.text())
            .await
            .map_err(|_| CloudSpeechError::Transient(TranslateError::new(TrKind::Timeout)))?
            .map_err(|e| CloudSpeechError::Transient(classify(false, &raw_from_reqwest(&e))))?;

        if !(200..300).contains(&status) {
            return Err(classify_http_failure(status, Some(&headers), &text_body));
        }
        let parsed: serde_json::Value = serde_json::from_str(&text_body)
            .map_err(|_| CloudSpeechError::Transient(classify(false, &RawFailure::BadBody)))?;
        let content_val = parsed.pointer("/choices/0/message/content");
        let transcript = match content_val {
            Some(serde_json::Value::String(s)) => s.trim().to_string(),
            Some(serde_json::Value::Array(parts)) => parts
                .iter()
                .filter_map(|p| p.get("text").and_then(serde_json::Value::as_str))
                .collect::<Vec<_>>()
                .join("")
                .trim()
                .to_string(),
            _ => String::new(),
        };
        Ok(transcript)
    }

    async fn call_direct_translate_chunk(
        &self,
        encoding: AudioEncoding,
        pcm: &[f32],
        req: &CloudSpeechRequest,
        sink: &dyn CloudSpeechSink,
        deadline: tokio::time::Instant,
    ) -> Result<(String, String), CloudSpeechError> {
        use base64::Engine as _;
        use futures_util::StreamExt;
        use genai::chat::{
            ChatMessage as GMsg, ChatOptions, ChatRequest, ChatStreamEvent, ContentPart,
            MessageContent,
        };

        let Some(client) = self.genai_client.as_ref() else {
            return Err(CloudSpeechError::Unsupported);
        };
        let rem = deadline
            .checked_duration_since(tokio::time::Instant::now())
            .filter(|d| !d.is_zero())
            .ok_or_else(|| CloudSpeechError::Transient(TranslateError::new(TrKind::Timeout)))?;

        let wav = encode_wav_16k_mono(pcm);
        let b64 = base64::engine::general_purpose::STANDARD.encode(&wav);
        let audio_data = match encoding {
            AudioEncoding::RawBase64 => b64,
            AudioEncoding::DataUri => format!("data:audio/wav;base64,{b64}"),
        };

        let mut sys = format!(
            "You are a live meeting speech interpreter. Listen to the user audio (primarily {}, possibly mixed with technical terms in {}).\n\
            Output EXACTLY two sections using these exact markers on their own lines, with no markdown fences, quotes, or explanations:\n\
            {}\n\
            <exact verbatim transcript of what the speaker said>\n\
            {}\n\
            <concise, natural spoken translation into {}>\n\
            If the speech is completely unintelligible or pure noise/silence, output empty text after both markers.",
            req.src_lang.0, req.dst_lang.0, DIRECT_SRC_DELIM, DIRECT_TRANS_DELIM, req.dst_lang.0
        );
        if let Some(bg) = req.background.as_deref().filter(|s| !s.trim().is_empty()) {
            sys.push_str(&format!("\n<background>{}</background>", sanitize_src(bg)));
        }
        if !req.hotwords.is_empty() {
            let hw: Vec<String> = req
                .hotwords
                .iter()
                .filter_map(|h| {
                    let t = sanitize_src(h.term.trim());
                    if t.is_empty() {
                        return None;
                    }
                    let tgt = sanitize_src(h.target.trim());
                    Some(if tgt.is_empty() {
                        t
                    } else {
                        format!("{t} -> {tgt}")
                    })
                })
                .take(30)
                .collect();
            if !hw.is_empty() {
                sys.push_str("\nVocabulary / Terms: ");
                sys.push_str(&hw.join("; "));
            }
        }
        if let Some(d) = req.today.as_deref().filter(|s| !s.trim().is_empty()) {
            sys.push_str(&format!("\nToday: {}", sanitize_src(d)));
        }

        let mut msgs = vec![GMsg::system(sys)];
        for turn in req.context.iter().rev().take(4).rev() {
            msgs.push(GMsg::user(format!(
                "<src>{}</src>",
                sanitize_src(&turn.src)
            )));
            msgs.push(GMsg::assistant(turn.dst.clone()));
        }
        msgs.push(GMsg::user(MessageContent::from_parts(vec![
            ContentPart::from_binary_base64("audio/wav", audio_data, None),
            ContentPart::Text(
                "Transcribe and translate the audio above using <<<SRC>>> and <<<TRANS>>>.".into(),
            ),
        ])));

        let opts = self.profile.thinking.apply(
            ChatOptions::default()
                .with_temperature(0.2)
                .with_max_tokens(req.max_tokens.clamp(128, 1536)),
        );

        let resp = tokio::time::timeout(
            rem,
            client.exec_chat_stream(&self.profile.asr_model, ChatRequest::new(msgs), Some(&opts)),
        )
        .await
        .map_err(|_| CloudSpeechError::Transient(TranslateError::new(TrKind::Timeout)))?
        .map_err(|e| classify_genai_speech(&e))?;

        let mut stream = resp.stream;
        let mut acc = String::new();
        let mut filter = DirectAudioStreamFilter::new(sink);
        loop {
            let Some(left) = deadline.checked_duration_since(tokio::time::Instant::now()) else {
                return Err(CloudSpeechError::Transient(TranslateError::new(
                    TrKind::Timeout,
                )));
            };
            if left.is_zero() {
                return Err(CloudSpeechError::Transient(TranslateError::new(
                    TrKind::Timeout,
                )));
            }
            let chunk_wait = left.min(Duration::from_secs(6));
            let next_ev = tokio::time::timeout(chunk_wait, stream.next())
                .await
                .map_err(|_| CloudSpeechError::Transient(TranslateError::new(TrKind::Timeout)))?;
            let Some(ev) = next_ev else {
                break;
            };
            match ev {
                Err(e) => return Err(classify_genai_speech(&e)),
                Ok(ChatStreamEvent::Chunk(c)) => {
                    if !c.content.is_empty() {
                        acc.push_str(&c.content);
                        filter.push(&c.content);
                    }
                }
                Ok(ChatStreamEvent::End(_)) => break,
                Ok(_) => {}
            }
        }
        filter.finish();

        parse_direct_audio_reply(&acc).map_err(CloudSpeechError::Transient)
    }

    async fn call_direct_translate(
        &self,
        encoding: AudioEncoding,
        req: &CloudSpeechRequest,
        sink: &dyn CloudSpeechSink,
    ) -> Result<(String, String), CloudSpeechError> {
        let segs = split_pcm_segments(&req.pcm, CLOUD_ASR_SAMPLE_RATE, self.profile.max_segment_s);
        if segs.len() > MAX_AUDIO_CHUNKS {
            return Err(CloudSpeechError::Transient(
                TranslateError::new(TrKind::Bad).with_detail("reason=too_many_chunks"),
            ));
        }
        let deadline = tokio::time::Instant::now() + self.timeout;
        if segs.len() == 1 {
            return self
                .call_direct_translate_chunk(encoding, segs[0], req, sink, deadline)
                .await;
        }
        let mut srcs = Vec::with_capacity(segs.len());
        let mut dsts = Vec::with_capacity(segs.len());
        for seg in segs {
            let (s, d) = self
                .call_direct_translate_chunk(encoding, seg, req, &NoCloudSpeechSink, deadline)
                .await?;
            if !s.is_empty() {
                srcs.push(s);
            }
            if !d.is_empty() {
                dsts.push(d);
            }
        }
        Ok((srcs.join(" "), dsts.join(" ")))
    }
}

#[cfg(feature = "genai")]
impl CloudSpeech for GenaiCloudSpeech {
    fn capability(&self) -> CloudSpeechCapability {
        CloudSpeechCapability::Ready {
            mode: self.profile.protocol.mode(),
            provider_tag: self.profile.provider_tag,
            asr_model: self.profile.asr_model.clone(),
        }
    }

    fn config_fingerprint(&self) -> u64 {
        self.fingerprint
    }

    fn process<'a>(
        &'a self,
        req: &'a CloudSpeechRequest,
        sink: &'a dyn CloudSpeechSink,
    ) -> BoxFuture<'a, Result<CloudSpeechOutcome, CloudSpeechError>> {
        Box::pin(async move {
            if req.pcm.is_empty() {
                return Err(CloudSpeechError::Transient(
                    TranslateError::new(TrKind::Bad).with_detail("reason=empty_pcm"),
                ));
            }
            match self.profile.protocol {
                SpeechProtocol::MultipartAsr(layout) => {
                    let segs = split_pcm_segments(
                        &req.pcm,
                        CLOUD_ASR_SAMPLE_RATE,
                        self.profile.max_segment_s,
                    );
                    if segs.len() > MAX_AUDIO_CHUNKS {
                        return Err(CloudSpeechError::Transient(
                            TranslateError::new(TrKind::Bad).with_detail("reason=too_many_chunks"),
                        ));
                    }
                    let deadline = tokio::time::Instant::now() + self.timeout;
                    let mut parts = Vec::with_capacity(segs.len());
                    for seg in segs {
                        let Some(left) =
                            deadline.checked_duration_since(tokio::time::Instant::now())
                        else {
                            return Err(CloudSpeechError::Transient(TranslateError::new(
                                TrKind::Timeout,
                            )));
                        };
                        if left.is_zero() {
                            return Err(CloudSpeechError::Transient(TranslateError::new(
                                TrKind::Timeout,
                            )));
                        }
                        let t =
                            tokio::time::timeout(left, self.call_multipart_chunk(layout, seg, req))
                                .await
                                .map_err(|_| {
                                    CloudSpeechError::Transient(TranslateError::new(
                                        TrKind::Timeout,
                                    ))
                                })??;
                        if !t.is_empty() {
                            parts.push(t);
                        }
                    }
                    let src = parts.join(" ").trim().to_string();
                    Ok(CloudSpeechOutcome::Transcribed {
                        src,
                        lang: None,
                        backend: self.backend.clone(),
                        model: self.profile.asr_model.clone(),
                    })
                }
                SpeechProtocol::ChatAsr { encoding, dialect } => {
                    let segs = split_pcm_segments(
                        &req.pcm,
                        CLOUD_ASR_SAMPLE_RATE,
                        self.profile.max_segment_s,
                    );
                    if segs.len() > MAX_AUDIO_CHUNKS {
                        return Err(CloudSpeechError::Transient(
                            TranslateError::new(TrKind::Bad).with_detail("reason=too_many_chunks"),
                        ));
                    }
                    let deadline = tokio::time::Instant::now() + self.timeout;
                    let mut parts = Vec::with_capacity(segs.len());
                    for seg in segs {
                        let Some(left) =
                            deadline.checked_duration_since(tokio::time::Instant::now())
                        else {
                            return Err(CloudSpeechError::Transient(TranslateError::new(
                                TrKind::Timeout,
                            )));
                        };
                        if left.is_zero() {
                            return Err(CloudSpeechError::Transient(TranslateError::new(
                                TrKind::Timeout,
                            )));
                        }
                        let t = tokio::time::timeout(
                            left,
                            self.call_chat_asr_chunk(encoding, dialect, seg, req),
                        )
                        .await
                        .map_err(|_| {
                            CloudSpeechError::Transient(TranslateError::new(TrKind::Timeout))
                        })??;
                        if !t.is_empty() {
                            parts.push(t);
                        }
                    }
                    let src = parts.join(" ").trim().to_string();
                    Ok(CloudSpeechOutcome::Transcribed {
                        src,
                        lang: None,
                        backend: self.backend.clone(),
                        model: self.profile.asr_model.clone(),
                    })
                }
                SpeechProtocol::DirectAudioTranslate { encoding } => {
                    let (src, dst) = self.call_direct_translate(encoding, req, sink).await?;
                    Ok(CloudSpeechOutcome::Translated {
                        src,
                        dst,
                        backend: self.backend.clone(),
                        model: self.profile.asr_model.clone(),
                    })
                }
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    fn spec(kind: &str, base_url: &str, model: &str) -> BackendSpec {
        BackendSpec {
            name: "cloud".into(),
            kind: kind.into(),
            base_url: base_url.into(),
            model: model.into(),
        }
    }

    #[test]
    fn resolves_all_four_presets_gemini_custom_and_unsupported() {
        // 1. DeepSeek (both native kind and openai_compat preset URL)
        for k in ["deepseek", "openai_compat"] {
            let p = resolve_speech_profile(
                &spec(k, "https://api.deepseek.com/v1/", "deepseek-flash"),
                None,
            )
            .unwrap();
            assert_eq!(p.provider_tag, "deepseek");
            assert_eq!(
                p.protocol,
                SpeechProtocol::MultipartAsr(MultipartLayout::DeepSeekTools)
            );
            assert_eq!(p.max_segment_s, 115);
        }

        // 2. OpenAI chat model -> 2-Hop gpt-4o-mini-transcribe; audio model -> 1-Hop DirectAudioTranslate
        let oai = resolve_speech_profile(
            &spec("openai_compat", "https://api.openai.com/v1/", "gpt-4o-mini"),
            None,
        )
        .unwrap();
        assert_eq!(oai.asr_model, "gpt-4o-mini-transcribe");
        assert_eq!(
            oai.protocol,
            SpeechProtocol::MultipartAsr(MultipartLayout::OpenAiWhisper)
        );
        let oai_audio = resolve_speech_profile(
            &spec(
                "openai_compat",
                "https://api.openai.com/v1/",
                "gpt-4o-mini-audio-preview",
            ),
            None,
        )
        .unwrap();
        assert_eq!(
            oai_audio.protocol,
            SpeechProtocol::DirectAudioTranslate {
                encoding: AudioEncoding::RawBase64
            }
        );

        // 3. Aliyun / DashScope (Data URI!)
        let qwen = resolve_speech_profile(
            &spec(
                "openai_compat",
                "https://dashscope.aliyuncs.com/compatible-mode/v1/",
                "qwen-plus",
            ),
            None,
        )
        .unwrap();
        assert_eq!(qwen.asr_model, "qwen3-asr-flash");
        assert_eq!(
            qwen.protocol,
            SpeechProtocol::ChatAsr {
                encoding: AudioEncoding::DataUri,
                dialect: ChatAsrDialect::DashScope,
            }
        );
        let omni = resolve_speech_profile(
            &spec(
                "aliyun",
                "https://dashscope.aliyuncs.com/compatible-mode/v1/",
                "qwen3.8-omni-flash",
            ),
            None,
        )
        .unwrap();
        assert_eq!(
            omni.protocol,
            SpeechProtocol::DirectAudioTranslate {
                encoding: AudioEncoding::DataUri
            }
        );

        // 4. BigModel GLM
        let glm = resolve_speech_profile(
            &spec(
                "openai_compat",
                "https://open.bigmodel.cn/api/paas/v4/",
                "glm-4-flash",
            ),
            None,
        )
        .unwrap();
        assert_eq!(glm.asr_model, "glm-asr-2512");
        assert_eq!(glm.max_segment_s, 28);

        // 5. Gemini 1-Hop
        let gem = resolve_speech_profile(
            &spec(
                "gemini",
                "https://generativelanguage.googleapis.com/v1beta/",
                "gemini-2.5-flash",
            ),
            None,
        )
        .unwrap();
        assert_eq!(gem.thinking, ThinkingDisable::ReasoningZero);
        assert_eq!(
            gem.protocol,
            SpeechProtocol::DirectAudioTranslate {
                encoding: AudioEncoding::RawBase64
            }
        );

        // 6. Groq / SiliconFlow / OpenRouter / Gemini OpenAI-compat / Custom / AsrModeOverride
        let groq = resolve_speech_profile(
            &spec(
                "openai_compat",
                "https://api.groq.com/openai/v1/",
                "llama-3.3-70b-versatile",
            ),
            None,
        )
        .unwrap();
        assert_eq!(groq.provider_tag, "groq");
        assert_eq!(groq.asr_model, "whisper-large-v3-turbo");
        assert_eq!(
            groq.protocol,
            SpeechProtocol::MultipartAsr(MultipartLayout::OpenAiWhisper)
        );

        let sf = resolve_speech_profile(
            &spec(
                "openai_compat",
                "https://api.siliconflow.cn/v1/",
                "Qwen/Qwen2.5-7B-Instruct",
            ),
            None,
        )
        .unwrap();
        assert_eq!(sf.provider_tag, "siliconflow");
        assert_eq!(sf.asr_model, "FunAudioLLM/SenseVoiceSmall");

        let or = resolve_speech_profile(
            &spec(
                "openai_compat",
                "https://openrouter.ai/api/v1/",
                "google/gemini-2.5-flash",
            ),
            None,
        )
        .unwrap();
        assert_eq!(or.provider_tag, "openrouter");
        assert_eq!(
            or.protocol,
            SpeechProtocol::ChatAsr {
                encoding: AudioEncoding::RawBase64,
                dialect: ChatAsrDialect::OpenAiInputAudio,
            }
        );

        let gem_oai = resolve_speech_profile(
            &spec(
                "openai_compat",
                "https://generativelanguage.googleapis.com/v1beta/openai/",
                "gemini-2.5-flash",
            ),
            None,
        )
        .unwrap();
        assert_eq!(gem_oai.provider_tag, "gemini_openai");
        assert_eq!(
            gem_oai.protocol,
            SpeechProtocol::ChatAsr {
                encoding: AudioEncoding::RawBase64,
                dialect: ChatAsrDialect::OpenAiInputAudio,
            }
        );

        // Custom OpenAI compat: explicit override + ChatAudio + Off
        let custom = resolve_speech_profile(
            &spec(
                "openai_compat",
                "https://my-relay.example.com/v1/",
                "gpt-4o-mini",
            ),
            Some("paraformer-custom"),
        )
        .unwrap();
        assert_eq!(custom.provider_tag, "custom_openai_compat");
        assert_eq!(custom.asr_model, "paraformer-custom");

        let custom_chat = resolve_speech_profile_with_mode(
            &spec(
                "openai_compat",
                "https://my-relay.example.com/v1/",
                "gpt-4o-audio-preview",
            ),
            None,
            AsrModeOverride::ChatAudio,
        )
        .unwrap();
        assert_eq!(
            custom_chat.protocol,
            SpeechProtocol::ChatAsr {
                encoding: AudioEncoding::RawBase64,
                dialect: ChatAsrDialect::OpenAiInputAudio,
            }
        );
        assert_eq!(custom_chat.asr_model, "gpt-4o-audio-preview");

        assert!(resolve_speech_profile_with_mode(
            &spec("openai_compat", "https://api.openai.com/v1/", "gpt-4o-mini"),
            None,
            AsrModeOverride::Off
        )
        .is_none());

        assert_eq!(probe_speech_sample().len(), 14_400);

        // 7. Static unsupported
        assert!(resolve_speech_profile(
            &spec(
                "anthropic",
                "https://api.anthropic.com/v1/",
                "claude-haiku-4-5"
            ),
            None
        )
        .is_none());
        assert!(
            resolve_speech_profile(&spec("ollama", "http://127.0.0.1:11434/", "qwen3"), None)
                .is_none()
        );
    }

    #[test]
    fn encodes_valid_16k_mono_wav_and_multipart() {
        let wav = encode_wav_16k_mono(&[0.0, 0.5, -1.0]);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(&wav[12..16], b"fmt ");
        assert_eq!(u32::from_le_bytes(wav[24..28].try_into().unwrap()), 16_000);
        assert_eq!(&wav[36..40], b"data");
        assert_eq!(u32::from_le_bytes(wav[40..44].try_into().unwrap()), 6);
        assert_eq!(wav.len(), 50);

        let (ct, body) = build_multipart_form(
            &[("model", "glm-asr-2512")],
            ("file", "speech.wav", "audio/wav", &wav),
        );
        assert!(ct.starts_with("multipart/form-data; boundary="));
        let s = String::from_utf8_lossy(&body);
        assert!(s.contains("name=\"model\""));
        assert!(s.contains("glm-asr-2512"));
        assert!(s.contains("filename=\"speech.wav\""));
    }

    #[test]
    fn splits_long_pcm_at_quiet_pause() {
        // 30s at 16k = 480_000 samples; put quiet gap at 27s (sample 432_000)
        let mut pcm = vec![0.4f32; 480_000];
        for s in &mut pcm[431_000..433_000] {
            *s = 0.0001;
        }
        let segs = split_pcm_segments(&pcm, 16_000, 28);
        assert_eq!(segs.len(), 2);
        assert!(
            segs[0].len() >= 430_000 && segs[0].len() <= 434_000,
            "应在静音谷附近切分：{}",
            segs[0].len()
        );
    }

    #[derive(Default)]
    struct TestSink(Mutex<Vec<(&'static str, String)>>);
    impl CloudSpeechSink for TestSink {
        fn src_delta(&self, t: &str) {
            self.0.lock().unwrap().push(("src_delta", t.to_string()));
        }
        fn src_final(&self, s: &str) {
            self.0.lock().unwrap().push(("src_final", s.to_string()));
        }
        fn dst_delta(&self, t: &str) {
            self.0.lock().unwrap().push(("dst_delta", t.to_string()));
        }
    }

    #[test]
    fn direct_audio_stream_filter_holds_partial_delimiters_and_streams_cleanly() {
        let sink = TestSink::default();
        let mut f = DirectAudioStreamFilter::new(&sink);
        for chunk in [
            "<<<SR",
            "C>>>\n我们今",
            "天讨论",
            "发布节奏\n<<<TR",
            "ANS>>>\nWe are discussing",
            " the release schedule.",
        ] {
            f.push(chunk);
        }
        f.finish();
        let evs = sink.0.lock().unwrap().clone();
        let src_deltas: String = evs
            .iter()
            .filter(|(k, _)| *k == "src_delta")
            .map(|(_, v)| v.as_str())
            .collect();
        let src_finals: Vec<String> = evs
            .iter()
            .filter(|(k, _)| *k == "src_final")
            .map(|(_, v)| v.clone())
            .collect();
        let dst_deltas: String = evs
            .iter()
            .filter(|(k, _)| *k == "dst_delta")
            .map(|(_, v)| v.as_str())
            .collect();
        assert_eq!(src_deltas, "我们今天讨论发布节奏");
        assert_eq!(src_finals, vec!["我们今天讨论发布节奏"]);
        assert_eq!(dst_deltas, "We are discussing the release schedule.");
        assert!(!src_deltas.contains("<<<") && !dst_deltas.contains("<<<"));

        let sink2 = TestSink::default();
        let mut f2 = DirectAudioStreamFilter::new(&sink2);
        for chunk in [
            "<<<SRC>>>\n测试\n<<<TRANS>>>\n```",
            "text\n\"Hello\"",
            "\n```\n",
        ] {
            f2.push(chunk);
        }
        f2.finish();
        let dst2: String = sink2
            .0
            .lock()
            .unwrap()
            .iter()
            .filter(|(k, _)| *k == "dst_delta")
            .map(|(_, v)| v.as_str())
            .collect();
        assert_eq!(dst2, "Hello");

        let (s, d) = parse_direct_audio_reply(
            "<<<SRC>>>\n我们今天讨论发布节奏\n<<<TRANS>>>\n\"We are discussing the release schedule.\"",
        )
        .unwrap();
        assert_eq!(s, "我们今天讨论发布节奏");
        assert_eq!(d, "We are discussing the release schedule.");
    }

    #[cfg(feature = "genai")]
    mod wire {
        use super::*;
        use crate::secret::Secret;
        use wiremock::matchers::{header, method, path};
        use wiremock::{Mock, MockServer, ResponseTemplate};

        fn speech_req() -> CloudSpeechRequest {
            CloudSpeechRequest {
                id: UtteranceId(7),
                pcm: vec![0.1f32; 4_000],
                src_lang: Lang::new("zh-CN"),
                dst_lang: Lang::new("en-US"),
                hotwords: vec![Hotword {
                    term: "pipeline".into(),
                    target: "pipeline".into(),
                }],
                context: Vec::new(),
                background: None,
                today: None,
                max_tokens: 512,
            }
        }

        #[tokio::test]
        async fn deepseek_tools_asr_sends_only_file_and_returns_transcribed() {
            let srv = MockServer::start().await;
            Mock::given(method("POST"))
                .and(path("/v1/tools/asr"))
                .and(header("authorization", "Bearer sk-ds"))
                .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                    "request_id": "req-1",
                    "text": "今天的 pipeline 非常快",
                    "duration_ms": 250
                })))
                .expect(1)
                .mount(&srv)
                .await;

            // 用 api.deepseek.com host 测试真实 profile 规则难以指向 wiremock，直接传 custom base_url 时走 DeepSeek kind
            let sp = GenaiCloudSpeech::new(
                &spec("deepseek", &format!("{}/v1/", srv.uri()), "deepseek-flash"),
                Some(&Secret::new("sk-ds")),
                None,
                Duration::from_secs(5),
            )
            .unwrap();
            let out = sp.process(&speech_req(), &NoCloudSpeechSink).await.unwrap();
            match out {
                CloudSpeechOutcome::Transcribed { src, .. } => {
                    assert_eq!(src, "今天的 pipeline 非常快");
                }
                other => panic!("unexpected {other:?}"),
            }
            let reqs = srv.received_requests().await.unwrap();
            let body_str = String::from_utf8_lossy(&reqs[0].body);
            assert!(body_str.contains("name=\"file\""));
            assert!(!body_str.contains("name=\"model\""));
            assert!(!body_str.contains("name=\"prompt\""));
        }

        #[tokio::test]
        async fn dashscope_chat_asr_uses_data_uri_and_asr_options() {
            let srv = MockServer::start().await;
            Mock::given(method("POST"))
                .and(path("/compatible-mode/v1/chat/completions"))
                .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                    "choices": [{"message": {"role": "assistant", "content": "明天看下日志"}}]
                })))
                .expect(1)
                .mount(&srv)
                .await;

            let sp = GenaiCloudSpeech::new(
                &spec(
                    "aliyun",
                    &format!("{}/compatible-mode/v1/", srv.uri()),
                    "qwen-plus",
                ),
                Some(&Secret::new("sk-qwen")),
                None,
                Duration::from_secs(5),
            )
            .unwrap();
            let out = sp.process(&speech_req(), &NoCloudSpeechSink).await.unwrap();
            assert!(matches!(
                out,
                CloudSpeechOutcome::Transcribed { ref src, ref model, .. }
                    if src == "明天看下日志" && model == "qwen3-asr-flash"
            ));
            let reqs = srv.received_requests().await.unwrap();
            let sent: serde_json::Value = serde_json::from_slice(&reqs[0].body).unwrap();
            let data = sent
                .pointer("/messages/1/content/0/input_audio/data")
                .and_then(|v| v.as_str())
                .unwrap();
            assert!(
                data.starts_with("data:audio/wav;base64,"),
                "DashScope 必须用 Data URI"
            );
            assert_eq!(
                sent.pointer("/asr_options/enable_itn"),
                Some(&serde_json::json!(true))
            );
        }

        #[tokio::test]
        async fn bigmodel_sends_hotwords_and_stream_false() {
            let srv = MockServer::start().await;
            Mock::given(method("POST"))
                .and(path("/api/paas/v4/audio/transcriptions"))
                .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                    "text": "智谱语音识别结果"
                })))
                .expect(1)
                .mount(&srv)
                .await;

            let sp = GenaiCloudSpeech::new(
                &spec(
                    "bigmodel",
                    &format!("{}/api/paas/v4/", srv.uri()),
                    "glm-4.5-flash",
                ),
                Some(&Secret::new("sk-glm")),
                None,
                Duration::from_secs(5),
            )
            .unwrap();
            let out = sp.process(&speech_req(), &NoCloudSpeechSink).await.unwrap();
            assert!(matches!(
                out,
                CloudSpeechOutcome::Transcribed { ref src, ref model, .. }
                    if src == "智谱语音识别结果" && model == "glm-asr-2512"
            ));
            let reqs = srv.received_requests().await.unwrap();
            let body_str = String::from_utf8_lossy(&reqs[0].body);
            assert!(body_str.contains("name=\"hotwords\""));
            assert!(body_str.contains("pipeline"));
            assert!(body_str.contains("name=\"stream\""));
        }

        #[tokio::test]
        async fn gemini_direct_audio_streams_src_and_dst() {
            let srv = MockServer::start().await;
            let sse = "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"<<<SRC>>>\\n明天见\"}]}}]}\n\n\
data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"\\n<<<TRANS>>>\\nSee you tomorrow.\"}]}}]}\n\n";
            Mock::given(method("POST"))
                .and(path(
                    "/v1beta/models/gemini-2.5-flash:streamGenerateContent",
                ))
                .respond_with(
                    ResponseTemplate::new(200).set_body_raw(sse.as_bytes(), "text/event-stream"),
                )
                .expect(1)
                .mount(&srv)
                .await;

            let sp = GenaiCloudSpeech::new(
                &spec(
                    "gemini",
                    &format!("{}/v1beta/", srv.uri()),
                    "gemini-2.5-flash",
                ),
                Some(&Secret::new("sk-gem")),
                None,
                Duration::from_secs(5),
            )
            .unwrap();
            let sink = TestSink::default();
            let out = sp.process(&speech_req(), &sink).await.unwrap();
            assert!(matches!(
                out,
                CloudSpeechOutcome::Translated { ref src, ref dst, .. }
                    if src == "明天见" && dst == "See you tomorrow."
            ));
            let evs = sink.0.lock().unwrap();
            assert!(evs.iter().any(|(k, v)| *k == "src_final" && v == "明天见"));
            assert!(evs
                .iter()
                .any(|(k, v)| *k == "dst_delta" && v == "See you tomorrow."));
        }

        #[tokio::test]
        async fn custom_proxy_404_classifies_as_unsupported() {
            let srv = MockServer::start().await;
            Mock::given(method("POST"))
                .and(path("/v1/audio/transcriptions"))
                .respond_with(ResponseTemplate::new(404))
                .expect(1)
                .mount(&srv)
                .await;

            let sp = GenaiCloudSpeech::new(
                &spec(
                    "openai_compat",
                    &format!("{}/v1/", srv.uri()),
                    "gpt-4o-mini",
                ),
                Some(&Secret::new("sk-relay")),
                None,
                Duration::from_secs(5),
            )
            .unwrap();
            let err = sp
                .process(&speech_req(), &NoCloudSpeechSink)
                .await
                .unwrap_err();
            assert_eq!(err, CloudSpeechError::Unsupported);
        }

        #[tokio::test]
        async fn openai_input_audio_chat_asr_sends_raw_b64_without_asr_options() {
            let srv = MockServer::start().await;
            Mock::given(method("POST"))
                .and(path("/v1/chat/completions"))
                .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                    "choices": [{"message": {"content": "OpenRouter transcript ok"}}]
                })))
                .expect(1)
                .mount(&srv)
                .await;

            let sp = GenaiCloudSpeech::with_mode(
                &spec(
                    "openai_compat",
                    &format!("{}/v1/", srv.uri()),
                    "google/gemini-2.5-flash",
                ),
                Some(&Secret::new("sk-or")),
                None,
                AsrModeOverride::ChatAudio,
                Duration::from_secs(5),
            )
            .unwrap();
            let out = sp.process(&speech_req(), &NoCloudSpeechSink).await.unwrap();
            assert!(matches!(
                out,
                CloudSpeechOutcome::Transcribed { ref src, .. } if src == "OpenRouter transcript ok"
            ));
            let reqs = srv.received_requests().await.unwrap();
            let sent: serde_json::Value = serde_json::from_slice(&reqs[0].body).unwrap();
            assert!(sent.get("asr_options").is_none());
            assert_eq!(
                sent.pointer("/messages/1/content/0/input_audio/format"),
                Some(&serde_json::json!("wav"))
            );
            let data = sent
                .pointer("/messages/1/content/0/input_audio/data")
                .and_then(|v| v.as_str())
                .unwrap();
            assert!(!data.starts_with("data:"));
        }

        #[tokio::test]
        async fn openai_whisper_retries_minimal_fields_on_400_rejection() {
            let srv = MockServer::start().await;
            Mock::given(method("POST"))
                .and(path("/v1/audio/transcriptions"))
                .respond_with(ResponseTemplate::new(400).set_body_string("unknown field: prompt"))
                .up_to_n_times(1)
                .mount(&srv)
                .await;
            Mock::given(method("POST"))
                .and(path("/v1/audio/transcriptions"))
                .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                    "text": "极简重传成功"
                })))
                .expect(1)
                .mount(&srv)
                .await;

            let sp = GenaiCloudSpeech::new(
                &spec(
                    "openai_compat",
                    &format!("{}/v1/", srv.uri()),
                    "gpt-4o-mini",
                ),
                Some(&Secret::new("sk-sf")),
                Some("FunAudioLLM/SenseVoiceSmall"),
                Duration::from_secs(5),
            )
            .unwrap();
            let out = sp.process(&speech_req(), &NoCloudSpeechSink).await.unwrap();
            assert!(matches!(
                out,
                CloudSpeechOutcome::Transcribed { ref src, .. } if src == "极简重传成功"
            ));
            let reqs = srv.received_requests().await.unwrap();
            assert_eq!(reqs.len(), 2);
            let retry_body = String::from_utf8_lossy(&reqs[1].body);
            assert!(retry_body.contains("name=\"model\""));
            assert!(!retry_body.contains("name=\"prompt\""));
            assert!(!retry_body.contains("name=\"response_format\""));
        }
    }
}
