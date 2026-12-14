//! Gemini Live 模型与音色目录的实时拉取与解析（内置推荐兜底，失败不阻塞配置）。

use serde_json::Value;
use std::time::Duration;

const MODELS_URL: &str = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200";
const VOICES_URL: &str = "https://generativelanguage.googleapis.com/v1beta/voices?type=prebuilt";
const CATALOG_TIMEOUT: Duration = Duration::from_secs(5);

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

async fn fetch_json(
    client: &reqwest::Client,
    url: &str,
    credential: &str,
    is_api_key: bool,
) -> Result<Value, String> {
    let mut req = client.get(url);
    if !credential.trim().is_empty() {
        req = if is_api_key {
            req.header("x-goog-api-key", credential.trim())
        } else {
            req.bearer_auth(credential.trim())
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

/// 并发拉取 Gemini Live 支持的模型与预置音色；单侧失败不阻断另一侧。
pub async fn fetch_gemini_catalog(credential: &str, is_api_key: bool) -> GeminiCatalog {
    let client = match reqwest::Client::builder().timeout(CATALOG_TIMEOUT).build() {
        Ok(c) => c,
        Err(_) => {
            return GeminiCatalog {
                error: Some("无法创建 HTTP 客户端".to_owned()),
                ..Default::default()
            }
        }
    };
    let (models_res, voices_res) = tokio::join!(
        fetch_json(&client, MODELS_URL, credential, is_api_key),
        fetch_json(&client, VOICES_URL, credential, is_api_key)
    );
    let mut errors = Vec::new();
    let models = match models_res {
        Ok(v) => parse_live_models(&v),
        Err(e) => {
            errors.push(format!("模型列表: {e}"));
            Vec::new()
        }
    };
    let voices = match voices_res {
        Ok(v) => parse_prebuilt_voices(&v),
        Err(e) => {
            errors.push(format!("音色列表: {e}"));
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
}
