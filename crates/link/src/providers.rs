//! Live 服务商静态注册表（编译期单一真源）。
//!
//! 新增 Live 服务商时只需在此注册 `LiveProviderSpec`，并同步 `spec/config.schema.json`
//! 中的 `link.cloud.provider` 枚举（单测强制双向一致）。

use crate::glossary::LIVE_GLOSSARY_MAX;

/// 服务商认证形态。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuthKind {
    /// 支持 Google ADC 登录或单 API Key。
    AdcOrApiKey,
    /// 支持单 API Key 或成对密钥（App Key + Access Key）。
    ApiKeyOrPair,
}

/// 服务商能力声明（与前端能力矩阵 / 设置页能力胶囊对齐）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProviderCaps {
    pub max_glossary_entries: usize,
    pub supports_misheard: bool,
    pub supports_background: bool,
    pub supports_diarization: bool,
    pub supports_voice_clone: bool,
    pub supports_location: bool,
}

/// 单个 Live 服务商的静态规格。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LiveProviderSpec {
    pub id: &'static str,
    pub display_name: &'static str,
    pub auth_kind: AuthKind,
    pub modes: &'static [&'static str],
    pub caps: ProviderCaps,
    pub secret_paths: &'static [&'static str],
}

/// 编译期 Live 服务商注册表。
pub const LIVE_PROVIDERS: &[LiveProviderSpec] = &[
    LiveProviderSpec {
        id: "gemini",
        display_name: "Google Gemini",
        auth_kind: AuthKind::AdcOrApiKey,
        modes: &["translate", "live"],
        caps: ProviderCaps {
            max_glossary_entries: LIVE_GLOSSARY_MAX,
            supports_misheard: true,
            supports_background: true,
            supports_diarization: false,
            supports_voice_clone: false,
            supports_location: true,
        },
        secret_paths: &["link.cloud.gemini.api_key"],
    },
    LiveProviderSpec {
        id: "doubao",
        display_name: "豆包同传",
        auth_kind: AuthKind::ApiKeyOrPair,
        modes: &["s2s", "s2t"],
        caps: ProviderCaps {
            max_glossary_entries: LIVE_GLOSSARY_MAX,
            supports_misheard: true,
            supports_background: false,
            supports_diarization: true,
            supports_voice_clone: true,
            supports_location: false,
        },
        secret_paths: &[
            "link.cloud.doubao.api_key",
            "link.cloud.doubao.app_key",
            "link.cloud.doubao.access_key",
        ],
    },
];

/// 按 `id` 查找已注册的 Live 服务商。
pub fn live_provider(id: &str) -> Option<&'static LiveProviderSpec> {
    LIVE_PROVIDERS.iter().find(|p| p.id == id)
}

/// 返回全部已注册 Live 服务商的 `id`。
pub fn live_provider_ids() -> impl Iterator<Item = &'static str> {
    LIVE_PROVIDERS.iter().map(|p| p.id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;
    use std::collections::BTreeSet;
    use std::path::Path;

    fn enum_set(val: &Value, ptr: &str) -> BTreeSet<String> {
        let node = val
            .pointer(ptr)
            .unwrap_or_else(|| panic!("missing JSON pointer {ptr}"));
        node.as_array()
            .unwrap_or_else(|| panic!("{ptr} is not an array"))
            .iter()
            .map(|v| {
                v.as_str()
                    .unwrap_or_else(|| panic!("{ptr} element is not string"))
                    .to_owned()
            })
            .collect()
    }

    #[test]
    fn live_providers_match_config_schema_enums() {
        let schema_path =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../spec/config.schema.json");
        let raw = std::fs::read_to_string(&schema_path)
            .unwrap_or_else(|e| panic!("failed to read {}: {e}", schema_path.display()));
        let schema: Value = serde_json::from_str(&raw)
            .unwrap_or_else(|e| panic!("invalid JSON in {}: {e}", schema_path.display()));

        let registry_ids: BTreeSet<String> =
            LIVE_PROVIDERS.iter().map(|p| p.id.to_owned()).collect();
        assert_eq!(
            registry_ids.len(),
            LIVE_PROVIDERS.len(),
            "duplicate id in LIVE_PROVIDERS"
        );

        let top_enum = enum_set(
            &schema,
            "/properties/link/properties/cloud/properties/provider/enum",
        );
        assert_eq!(
            registry_ids, top_enum,
            "LIVE_PROVIDERS ids must match link.cloud.provider enum"
        );

        let scene_enum = enum_set(
            &schema,
            "/properties/scenes/items/properties/values/properties/link/properties/cloud/properties/provider/enum",
        );
        assert_eq!(
            registry_ids, scene_enum,
            "LIVE_PROVIDERS ids must match scenes[].values.link.cloud.provider enum"
        );
    }

    #[test]
    fn live_provider_lookup_and_secrets_are_consistent() {
        for spec in LIVE_PROVIDERS {
            assert_eq!(live_provider(spec.id), Some(spec));
            assert!(!spec.display_name.is_empty());
            assert!(!spec.modes.is_empty());
            assert!(!spec.secret_paths.is_empty());
        }
        assert!(live_provider("unknown").is_none());
    }
}
