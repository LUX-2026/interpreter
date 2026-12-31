//! 语言注册表：从 `spec/languages.json` 加载（ADR-0011 §1）。
//!
//! `Lang` 为字符串型；业务代码不得 `match lang { "zh" => … }`，语言能力一律查本注册表。
//! 注册表编译期内嵌，亦可从文本加载（测试/将来用户扩展）。

use crate::types::Lang;
use serde::Deserialize;
use std::sync::OnceLock;

const LANGUAGES_SRC: &str = include_str!("../../../spec/languages.json");
const SUPPORTED_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum LangError {
    #[error("语言注册表解析失败：{0}")]
    Parse(String),
    #[error("语言注册表版本不支持：{0}")]
    UnsupportedVersion(u32),
    #[error("语言注册表无效：{0}")]
    Invalid(String),
    #[error("未知语言：{0}")]
    Unknown(String),
    #[error("语言未启用：{0}")]
    Disabled(String),
    #[error("该语言仅支持云端翻译，请先切换为云端方案：{0}")]
    CloudOnly(String),
}

/// 映射到统一错误（spec/errors.md 注“语言注册表错误”，B163）：
/// 调用方传了未知/未启用的语言 → `E_INTERNAL`，`detail=invalid:lang_unknown|invalid:lang_disabled`（按调用方参数不合法处理）；
/// 内置注册表本身坏了（解析失败/版本/内容无效，发布版不会出现）→ `E_INTERNAL`，`detail=unavailable:lang_registry`。
/// detail 只含原因代号，不含语言码以外的任何内容。
impl From<LangError> for crate::AppError {
    fn from(e: LangError) -> Self {
        let tag = match e {
            LangError::Unknown(_) => "invalid:lang_unknown",
            LangError::Disabled(_) => "invalid:lang_disabled",
            LangError::CloudOnly(_) => "invalid:lang_cloud_only",
            LangError::Parse(_) | LangError::UnsupportedVersion(_) | LangError::Invalid(_) => {
                "unavailable:lang_registry"
            }
        };
        Self::with_detail(crate::ErrorCode::Internal, tag)
    }
}

/// 一条语言登记（字段同 languages.json）。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct LangEntry {
    pub code: String,
    pub name_native: String,
    pub enabled: bool,
    #[serde(default)]
    pub asr: Vec<String>,
    #[serde(default)]
    pub tts: Vec<String>,
    pub number_style: String,
    #[serde(default)]
    pub verified: bool,
    #[serde(default)]
    pub local_verified: bool,
    #[serde(default)]
    pub cloud_supported: bool,
}

impl LangEntry {
    pub fn lang(&self) -> Lang {
        Lang::new(&self.code)
    }
}

#[derive(Debug, Deserialize)]
struct RawRegistry {
    schema_version: u32,
    languages: Vec<LangEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LangRegistry {
    entries: Vec<LangEntry>,
}

impl LangRegistry {
    /// 从 languages.json 文本加载并校验（版本、code 非空且唯一）。
    pub fn from_json(text: &str) -> Result<Self, LangError> {
        let raw: RawRegistry =
            serde_json::from_str(text).map_err(|e| LangError::Parse(e.to_string()))?;
        if raw.schema_version != SUPPORTED_SCHEMA_VERSION {
            return Err(LangError::UnsupportedVersion(raw.schema_version));
        }
        let mut seen = std::collections::HashSet::new();
        for e in &raw.languages {
            if e.code.trim().is_empty() {
                return Err(LangError::Invalid("code 为空".into()));
            }
            if !seen.insert(e.code.as_str()) {
                return Err(LangError::Invalid(format!("code 重复：{}", e.code)));
            }
        }
        Ok(Self {
            entries: raw.languages,
        })
    }

    /// 内嵌的 spec/languages.json。
    pub fn builtin() -> Result<&'static LangRegistry, LangError> {
        static R: OnceLock<Result<LangRegistry, LangError>> = OnceLock::new();
        R.get_or_init(|| LangRegistry::from_json(LANGUAGES_SRC))
            .as_ref()
            .map_err(Clone::clone)
    }

    pub fn all(&self) -> &[LangEntry] {
        &self.entries
    }

    pub fn enabled(&self) -> impl Iterator<Item = &LangEntry> {
        self.entries.iter().filter(|e| e.enabled)
    }

    /// 按 code 查询（含未启用）；未知返回 [`LangError::Unknown`]。
    pub fn get(&self, code: &str) -> Result<&LangEntry, LangError> {
        self.entries
            .iter()
            .find(|e| e.code == code)
            .ok_or_else(|| LangError::Unknown(code.to_string()))
    }

    /// 要求语言存在且已启用，返回 [`Lang`]（未启用的语言在界面中禁选）。
    pub fn require_enabled(&self, code: &str) -> Result<Lang, LangError> {
        let e = self.get(code)?;
        if e.enabled {
            Ok(e.lang())
        } else {
            Err(LangError::Disabled(code.to_string()))
        }
    }

    /// Validate a language code against whether a cloud translation scheme (`text` or `cloud`) is active.
    pub fn require_for_scheme(&self, code: &str, cloud_active: bool) -> Result<Lang, LangError> {
        let e = self.get(code)?;
        if e.local_verified || (e.enabled && e.verified) {
            Ok(e.lang())
        } else if e.cloud_supported {
            if cloud_active {
                Ok(e.lang())
            } else {
                Err(LangError::CloudOnly(code.to_string()))
            }
        } else {
            Err(LangError::Disabled(code.to_string()))
        }
    }

    /// Iterator over languages supported in cloud mode.
    pub fn cloud_supported(&self) -> impl Iterator<Item = &LangEntry> {
        self.entries.iter().filter(|e| e.cloud_supported)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lang_registry_builtin_loads_and_has_zh_en_enabled() {
        let r = LangRegistry::builtin().unwrap();
        assert!(r.all().len() >= 2);
        assert_eq!(r.require_enabled("zh").unwrap(), Lang::new("zh"));
        assert_eq!(r.require_enabled("en").unwrap(), Lang::new("en"));
        let zh = r.get("zh").unwrap();
        assert_eq!(zh.name_native, "中文");
        assert!(zh.verified && !zh.asr.is_empty());
    }

    #[test]
    fn lang_registry_unknown_and_disabled_are_distinct_errors() {
        let r = LangRegistry::builtin().unwrap();
        assert_eq!(r.get("xx"), Err(LangError::Unknown("xx".into())));
        assert_eq!(
            r.require_enabled("xx"),
            Err(LangError::Unknown("xx".into()))
        );
        // ja 登记但 enabled=false
        assert!(!r.get("ja").unwrap().enabled);
        assert_eq!(
            r.require_enabled("ja"),
            Err(LangError::Disabled("ja".into()))
        );
        assert!(r.enabled().all(|e| e.enabled));
    }

    #[test]
    fn lang_registry_adding_language_needs_only_data() {
        let t = r#"{"schema_version":1,"languages":[
            {"code":"de","name_native":"Deutsch","enabled":true,"number_style":"western"}]}"#;
        let r = LangRegistry::from_json(t).unwrap();
        assert_eq!(r.require_enabled("de").unwrap(), Lang::new("de"));
        assert!(r.get("de").unwrap().asr.is_empty());
    }

    #[test]
    fn lang_registry_rejects_bad_input() {
        assert!(matches!(
            LangRegistry::from_json("not json"),
            Err(LangError::Parse(_))
        ));
        assert_eq!(
            LangRegistry::from_json(r#"{"schema_version":2,"languages":[]}"#),
            Err(LangError::UnsupportedVersion(2))
        );
        assert!(matches!(
            LangRegistry::from_json(r#"{"languages":[]}"#),
            Err(LangError::Parse(_))
        ));
        let dup = r#"{"schema_version":1,"languages":[
            {"code":"zh","name_native":"a","enabled":true,"number_style":"cjk"},
            {"code":"zh","name_native":"b","enabled":true,"number_style":"cjk"}]}"#;
        assert!(matches!(
            LangRegistry::from_json(dup),
            Err(LangError::Invalid(_))
        ));
        let empty = r#"{"schema_version":1,"languages":[
            {"code":" ","name_native":"a","enabled":true,"number_style":"cjk"}]}"#;
        assert!(matches!(
            LangRegistry::from_json(empty),
            Err(LangError::Invalid(_))
        ));
    }

    #[test]
    fn lang_errors_map_to_internal_with_reason_tags() {
        use crate::{AppError, ErrorCode};
        let a: AppError = LangError::Unknown("xx".into()).into();
        assert_eq!(a.code, ErrorCode::Internal);
        assert_eq!(a.detail.as_deref(), Some("invalid:lang_unknown"));
        let d: AppError = LangError::Disabled("xx".into()).into();
        assert_eq!(d.detail.as_deref(), Some("invalid:lang_disabled"));
        let c: AppError = LangError::CloudOnly("ja".into()).into();
        assert_eq!(c.detail.as_deref(), Some("invalid:lang_cloud_only"));
        let r: AppError = LangError::UnsupportedVersion(9).into();
        assert_eq!(r.detail.as_deref(), Some("unavailable:lang_registry"));
    }

    #[test]
    fn lang_registry_two_tier_cloud_and_local_validation() {
        let r = LangRegistry::builtin().unwrap();
        assert_eq!(r.require_for_scheme("zh", false).unwrap(), Lang::new("zh"));
        assert_eq!(r.require_for_scheme("en", false).unwrap(), Lang::new("en"));
        for code in ["ja", "ko", "yue", "es", "fr", "de"] {
            assert_eq!(
                r.require_for_scheme(code, false),
                Err(LangError::CloudOnly(code.into()))
            );
            assert_eq!(r.require_for_scheme(code, true).unwrap(), Lang::new(code));
        }
        assert!(r.cloud_supported().count() >= 8);
    }
}
