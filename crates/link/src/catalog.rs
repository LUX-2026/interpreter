//! Gemini Live 模型与音色目录的实时拉取与解析（内置推荐兜底，失败不阻塞配置）。

use serde_json::Value;
use std::time::Duration;

const MODELS_URL: &str = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200";
const VOICES_URL: &str = "https://generativelanguage.googleapis.com/v1beta/voices?type=prebuilt";
const CATALOG_TIMEOUT: Duration = Duration::from_secs(5);

/// 构造 Vertex AI 模型目录 URL；`global`（或空、非法区域名）走全球端点，合法区域走 `{location}-aiplatform.googleapis.com`。
pub fn vertex_models_url(location: &str) -> String {
    let loc = location.trim();
    if loc.is_empty() || loc == "global" || !crate::protocol::is_valid_location(loc) {
        "https://aiplatform.googleapis.com/v1beta1/publishers/google/models?pageSize=200".to_owned()
    } else {
        format!(
            "https://{loc}-aiplatform.googleapis.com/v1beta1/publishers/google/models?pageSize=200"
        )
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct GeminiCatalog {
    pub models: Vec<String>,
    pub voices: Vec<String>,
    pub error: Option<String>,
}

/// 从 `v1beta/models` 响应中筛选支持 `bidiGenerateContent` 的 Live 模型，去掉 `models/` 前缀并去重。
pub fn parse_live_models(val: &Value) -> Vec<String> {
    let Some(arr) = val.get("models").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in arr {
        let supports_bidi = item
            .get("supportedGenerationMethods")
            .and_then(Value::as_array)
            .is_some_and(|methods| {
                methods
                    .iter()
                    .any(|m| m.as_str() == Some("bidiGenerateContent"))
            });
        if !supports_bidi {
            continue;
        }
        if let Some(raw_name) = item.get("name").and_then(Value::as_str) {
            let name = raw_name.strip_prefix("models/").unwrap_or(raw_name).trim();
            if !name.is_empty() && !out.iter().any(|s| s == name) {
                out.push(name.to_owned());
            }
        }
    }
    out
}

/// 从 `v1beta/voices?type=prebuilt` 响应中提取预置音色名称并去重。
pub fn parse_prebuilt_voices(val: &Value) -> Vec<String> {
    let Some(arr) = val.get("voices").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in arr {
        let raw = item
            .get("voiceId")
            .and_then(Value::as_str)
            .or_else(|| item.get("name").and_then(Value::as_str));
        if let Some(raw_name) = raw {
            let name = raw_name.strip_prefix("voices/").unwrap_or(raw_name).trim();
            if !name.is_empty() && !out.iter().any(|s| s == name) {
                out.push(name.to_owned());
            }
        }
    }
    out
}

/// 从 Vertex AI `publishers/google/models` 响应中筛选含 `live` / `translate` 的 Gemini 模型。
pub fn parse_vertex_live_models(val: &Value) -> Vec<String> {
    let Some(arr) = val.get("publisherModels").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in arr {
        if let Some(raw_name) = item.get("name").and_then(Value::as_str) {
            let name = raw_name
                .strip_prefix("publishers/google/models/")
                .unwrap_or(raw_name)
                .trim();
            if name.contains("gemini")
                && (name.contains("live") || name.contains("translate"))
                && !out.iter().any(|s| s == name)
            {
                out.push(name.to_owned());
            }
        }
    }
    out
}

async fn fetch_json(
    client: &reqwest::Client,
    url: &str,
    credential: &str,
    is_api_key: bool,
    user_project: Option<&str>,
) -> Result<Value, String> {
    let mut req = client.get(url);
    if !credential.trim().is_empty() {
        req = if is_api_key {
            req.header("x-goog-api-key", credential.trim())
        } else {
            req = req.bearer_auth(credential.trim());
            if let Some(proj) = user_project.map(str::trim).filter(|s| !s.is_empty()) {
                req = req.header("x-goog-user-project", proj);
            }
            req
        };
    }
    let resp = req
        .send()
        .await
        .map_err(|_| "请求失败（请检查网络或代理）".to_owned())?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("接口返回状态 {status}"));
    }
    resp.json::<Value>()
        .await
        .map_err(|_| "响应解析失败".to_owned())
}

/// 并发拉取 Gemini Live 支持的模型与预置音色；ADC 模式查 Vertex AI，API Key 模式查 Gemini API。
pub async fn fetch_gemini_catalog(
    credential: &str,
    is_api_key: bool,
    user_project: Option<&str>,
) -> GeminiCatalog {
    fetch_gemini_catalog_in_location(credential, is_api_key, user_project, "global").await
}

/// 同 [`fetch_gemini_catalog`]，但按 `location` 构造 Vertex AI 区域端点。
pub async fn fetch_gemini_catalog_in_location(
    credential: &str,
    is_api_key: bool,
    user_project: Option<&str>,
    location: &str,
) -> GeminiCatalog {
    let client = match reqwest::Client::builder().timeout(CATALOG_TIMEOUT).build() {
        Ok(c) => c,
        Err(_) => {
            return GeminiCatalog {
                error: Some("无法创建 HTTP 客户端".to_owned()),
                ..Default::default()
            }
        }
    };
    let models_url = if is_api_key {
        MODELS_URL.to_owned()
    } else {
        vertex_models_url(location)
    };
    let (models_res, voices_res) = tokio::join!(
        fetch_json(&client, &models_url, credential, is_api_key, user_project),
        fetch_json(&client, VOICES_URL, credential, is_api_key, user_project)
    );
    let mut errors = Vec::new();
    let models = match models_res {
        Ok(v) => {
            if is_api_key {
                parse_live_models(&v)
            } else {
                parse_vertex_live_models(&v)
            }
        }
        Err(e) => {
            errors.push(format!("模型列表: {e}"));
            Vec::new()
        }
    };
    let voices = match voices_res {
        Ok(v) => parse_prebuilt_voices(&v),
        Err(e) => {
            if is_api_key {
                errors.push(format!("音色列表: {e}"));
            }
            Vec::new()
        }
    };
    GeminiCatalog {
        models,
        voices,
        error: if errors.is_empty() {
            None
        } else {
            Some(errors.join("；"))
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_bidi_models_and_prebuilt_voices() {
        let models_json = json!({
            "models": [
                {
                    "name": "models/gemini-2.5-flash",
                    "supportedGenerationMethods": ["generateContent"]
                },
                {
                    "name": "models/gemini-live-2.5-flash",
                    "supportedGenerationMethods": ["generateContent", "bidiGenerateContent"]
                },
                {
                    "name": "models/gemini-live-2.5-flash",
                    "supportedGenerationMethods": ["bidiGenerateContent"]
                }
            ]
        });
        assert_eq!(
            parse_live_models(&models_json),
            vec!["gemini-live-2.5-flash"]
        );

        let voices_json = json!({
            "voices": [
                { "name": "voices/Puck" },
                { "voiceId": "Kore", "name": "voices/Kore" },
                { "name": "Puck" }
            ]
        });
        assert_eq!(parse_prebuilt_voices(&voices_json), vec!["Puck", "Kore"]);
    }

    #[test]
    fn vertex_models_url_uses_regional_host_when_non_global() {
        assert_eq!(
            vertex_models_url("global"),
            "https://aiplatform.googleapis.com/v1beta1/publishers/google/models?pageSize=200"
        );
        assert_eq!(
            vertex_models_url("us-central1"),
            "https://us-central1-aiplatform.googleapis.com/v1beta1/publishers/google/models?pageSize=200"
        );
    }
}
