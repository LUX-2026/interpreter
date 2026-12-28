//! 声明式思考模式关闭策略（实时翻译低延迟，防思考型模型吃光 `max_tokens` 导致 `content` 为空）。
//!
//! 仅按官方 `(kind, host, model)` 精准命中，绝不向未知第三方中转站盲塞非标字段。
//! 未来新增服务商或思考模型家族时，只需在 [`ThinkingDisable::for_backend`] 增补一行规则。

use url::Url;

/// 实时翻译关闭模型默认思考的方式。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ThinkingDisable {
    /// 走 `genai` 原生 `ReasoningEffort::Zero`（DeepSeek 适配器转 `thinking:{type:disabled}`，
    /// Gemini 适配器转 `thinkingBudget:0`）。
    ReasoningZero,
    /// 通过 `ChatOptions::with_extra_body` 合并一段固定 JSON 字段（适用于经 `openai_compat`
    /// 连官方域名，或阿里云/智谱等非标思考开关）。
    ExtraBody(&'static str),
    /// 不注入思考关闭字段（未知中转站、本地模型或用户显式指定的纯推理模型）。
    None,
}

pub(crate) fn host_of_url(base_url: &str) -> String {
    let trimmed = base_url.trim();
    Url::parse(trimmed)
        .ok()
        .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
        .unwrap_or_default()
}

pub(crate) fn is_deepseek_backend(kind: &str, host: &str) -> bool {
    kind == "deepseek" || host == "api.deepseek.com"
}

pub(crate) fn is_aliyun_backend(kind: &str, host: &str) -> bool {
    kind == "aliyun" || host == "dashscope.aliyuncs.com" || host.ends_with(".aliyuncs.com")
}

pub(crate) fn is_bigmodel_backend(kind: &str, host: &str) -> bool {
    kind == "bigmodel" || host == "open.bigmodel.cn" || host == "api.z.ai"
}

pub(crate) fn is_gemini_backend(kind: &str, host: &str) -> bool {
    kind == "gemini" || host == "generativelanguage.googleapis.com"
}

pub(crate) fn is_openai_official_host(host: &str) -> bool {
    host == "api.openai.com"
}

pub(crate) fn is_groq_host(host: &str) -> bool {
    host == "api.groq.com"
}

pub(crate) fn is_siliconflow_host(host: &str) -> bool {
    host == "api.siliconflow.cn" || host == "api.siliconflow.com"
}

pub(crate) fn is_openrouter_host(host: &str) -> bool {
    host == "openrouter.ai"
}

pub(crate) fn is_gemini_openai_compat(kind: &str, base_url: &str, host: &str) -> bool {
    kind == "openai_compat"
        && (host == "generativelanguage.googleapis.com"
            && base_url.to_ascii_lowercase().contains("/openai"))
}

impl ThinkingDisable {
    /// 根据后端协议种类、规范化 `base_url` 与模型名决定实时翻译是否关闭默认思考。
    pub fn for_backend(kind: &str, base_url: &str, model: &str) -> Self {
        let host = host_of_url(base_url);
        let m = model.trim().to_ascii_lowercase();

        // 1. DeepSeek（含 deepseek-flash / DeepSeek-V4.1-Flash，默认开高强度思考）
        if is_deepseek_backend(kind, &host) {
            if m.contains("reasoner") || m.contains("r1") {
                return Self::None;
            }
            return if kind == "deepseek" {
                Self::ReasoningZero
            } else {
                Self::ExtraBody(r#"{"thinking":{"type":"disabled"}}"#)
            };
        }

        // 2. 阿里云百炼 / 通义千问（qwen-plus / qwen3* 混合思考模型）
        if is_aliyun_backend(kind, &host) {
            if m.contains("qwq") {
                return Self::None;
            }
            return Self::ExtraBody(r#"{"enable_thinking":false}"#);
        }

        // 3. 智谱 BigModel（glm-4.5+ / glm-5+ / glm-z* 默认开思考；老版 glm-4-flash 不注入防 400）
        if is_bigmodel_backend(kind, &host) {
            if m.starts_with("glm-4.5")
                || m.starts_with("glm-4.6")
                || m.starts_with("glm-4.7")
                || m.starts_with("glm-5")
                || m.starts_with("glm-z")
            {
                return Self::ExtraBody(r#"{"thinking":{"type":"disabled"}}"#);
            }
            return Self::None;
        }

        // 4. Google Gemini（2.5-flash / 2.5-flash-lite 支持 thinkingBudget=0；2.5-pro 拒绝 0）
        if is_gemini_backend(kind, &host) {
            if m.contains("2.5-flash") && !m.contains("pro") {
                return Self::ReasoningZero;
            }
            return Self::None;
        }

        Self::None
    }

    /// 若为 `ExtraBody`，解析为 JSON 对象。
    pub fn extra_body_json(self) -> Option<serde_json::Value> {
        match self {
            Self::ExtraBody(raw) => serde_json::from_str(raw).ok(),
            Self::ReasoningZero | Self::None => None,
        }
    }

    /// 应用到 `genai::chat::ChatOptions`。
    #[cfg(feature = "genai")]
    pub fn apply(self, opts: genai::chat::ChatOptions) -> genai::chat::ChatOptions {
        match self {
            Self::ReasoningZero => opts.with_reasoning_effort(genai::chat::ReasoningEffort::Zero),
            Self::ExtraBody(raw) => match serde_json::from_str::<serde_json::Value>(raw) {
                Ok(v) => opts.with_extra_body(v),
                Err(_) => opts,
            },
            Self::None => opts,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deepseek_disables_thinking_for_native_and_openai_compat_preset() {
        assert_eq!(
            ThinkingDisable::for_backend(
                "deepseek",
                "https://api.deepseek.com/v1/",
                "deepseek-flash"
            ),
            ThinkingDisable::ReasoningZero
        );
        assert_eq!(
            ThinkingDisable::for_backend(
                "openai_compat",
                "https://api.deepseek.com/v1/",
                "deepseek-flash"
            ),
            ThinkingDisable::ExtraBody(r#"{"thinking":{"type":"disabled"}}"#)
        );
        assert_eq!(
            ThinkingDisable::for_backend(
                "deepseek",
                "https://api.deepseek.com/v1/",
                "deepseek-reasoner"
            ),
            ThinkingDisable::None
        );
    }

    #[test]
    fn aliyun_bigmodel_gemini_and_unknown_proxy_rules() {
        assert_eq!(
            ThinkingDisable::for_backend(
                "openai_compat",
                "https://dashscope.aliyuncs.com/compatible-mode/v1/",
                "qwen-plus"
            ),
            ThinkingDisable::ExtraBody(r#"{"enable_thinking":false}"#)
        );
        assert_eq!(
            ThinkingDisable::for_backend(
                "openai_compat",
                "https://open.bigmodel.cn/api/paas/v4/",
                "glm-4.5-flash"
            ),
            ThinkingDisable::ExtraBody(r#"{"thinking":{"type":"disabled"}}"#)
        );
        assert_eq!(
            ThinkingDisable::for_backend(
                "openai_compat",
                "https://open.bigmodel.cn/api/paas/v4/",
                "glm-4-flash"
            ),
            ThinkingDisable::None
        );
        assert_eq!(
            ThinkingDisable::for_backend(
                "gemini",
                "https://generativelanguage.googleapis.com/v1beta/",
                "gemini-2.5-flash"
            ),
            ThinkingDisable::ReasoningZero
        );
        assert_eq!(
            ThinkingDisable::for_backend(
                "gemini",
                "https://generativelanguage.googleapis.com/v1beta/",
                "gemini-2.5-pro"
            ),
            ThinkingDisable::None
        );
        assert_eq!(
            ThinkingDisable::for_backend(
                "openai_compat",
                "https://relay.example.com/v1/",
                "deepseek-flash"
            ),
            ThinkingDisable::None,
            "未知第三方中转站绝不盲塞非标字段"
        );
    }
}
