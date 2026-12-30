//! Manual usage checks have a separate quota from MCP traffic. Persist the
//! reservation before sending so cancellation or closing the UI cannot lose it.
use crate::{
    storage::{now, seal, unseal, Result, Store, INVALID},
    vault::Token,
};
use reqwest::{header::RETRY_AFTER, redirect::Policy, Client};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashMap, time::Duration};
use zeroize::Zeroizing;

const CACHE: &str = "manager-usage.dpapi";
const LIMIT: usize = 256 * 1024;
const ENDPOINT: &str = "https://api.tavily.com/usage";
pub const STOPPED: &str = "检测已停止。";

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct Meter {
    pub time: i64,
    pub status: String,
    pub used: Option<f64>,
    pub cap: Option<f64>,
    pub plan_used: Option<f64>,
    pub plan_cap: Option<f64>,
    pub extra_used: Option<f64>,
    pub extra_cap: Option<f64>,
    pub plan: Option<String>,
}

fn number(section: &Value, field: &str) -> Option<f64> {
    let value = &section[field];
    value
        .as_f64()
        .or_else(|| value.as_str()?.parse().ok())
        .filter(|v| (0.0..=1e15).contains(v))
}

impl Meter {
    fn error(label: &str) -> Self {
        Self {
            status: label.into(),
            time: now(),
            ..Self::default()
        }
    }

    fn parse(body: &[u8]) -> Option<Self> {
        let json: Value = serde_json::from_slice(body).ok()?;
        let (key, account) = (&json["key"], &json["account"]);
        if !(key.is_object() && account.is_object()) {
            return None;
        }
        let used = number(key, "usage");
        let plan_used = number(account, "plan_usage");
        if used.is_none() && plan_used.is_none() {
            return None;
        }
        Some(Self {
            time: now(),
            status: "有效".into(),
            used,
            cap: number(key, "limit"),
            plan_used,
            plan_cap: number(account, "plan_limit"),
            extra_used: number(account, "paygo_usage"),
            extra_cap: number(account, "paygo_limit"),
            plan: account["current_plan"]
                .as_str()
                .filter(|s| plan_name(s))
                .map(str::to_owned),
        })
    }

    pub fn from_http(status: u16, body: &[u8]) -> Self {
        Self::error(match status {
            200 => return Self::parse(body).unwrap_or_else(|| Self::error("响应异常")),
            401 => "无效",
            403 => "无权限",
            429 => "请求受限",
            432..=434 => "额度受限",
            _ => "服务异常",
        })
    }
}

fn plan_name(name: &str) -> bool {
    name.chars().count() < 40
        && !name.to_ascii_lowercase().contains("tvly-")
        && !name.chars().any(char::is_control)
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct Cache {
    pub items: HashMap<String, Meter>,
    pub sent: Vec<i64>,
    pub hold_until: i64,
    #[serde(skip)]
    original: Option<Vec<u8>>,
}

impl Cache {
    pub fn open(store: &Store) -> Result<Self> {
        let Some(bytes) = store.get(CACHE)? else {
            return Ok(Self::default());
        };
        let mut cache: Self = unseal(&bytes)?;
        for meter in cache.items.values_mut() {
            if !matches!(
                meter.status.as_str(),
                "有效"
                    | "无效"
                    | "无权限"
                    | "额度受限"
                    | "请求受限"
                    | "服务异常"
                    | "超时"
                    | "网络异常"
                    | "响应异常"
            ) {
                return Err(INVALID.into());
            }
            meter.plan = meter.plan.take().filter(|s| plan_name(s));
        }
        cache.original = Some(bytes);
        Ok(cache)
    }

    pub fn save(&mut self, store: &Store) -> Result<()> {
        let encrypted = seal(&self)?;
        store.replace(CACHE, self.original.as_deref(), &encrypted)?;
        self.original = Some(encrypted);
        Ok(())
    }

    pub fn wait_until(&mut self) -> i64 {
        let instant = now();
        self.sent.retain(|v| v.saturating_add(601) > instant);
        self.sent.sort_unstable();
        let window = if self.sent.len() >= 10 {
            self.sent[self.sent.len() - 10].saturating_add(601)
        } else {
            0
        };
        window.max(self.hold_until).max(0)
    }

    pub fn reserve(&mut self, store: &Store) -> Result<bool> {
        if self.wait_until() > now() {
            return Ok(false);
        }
        self.sent.push(now());
        self.save(store)?;
        Ok(true)
    }
}

pub fn retry_seconds(raw: Option<&str>) -> i64 {
    raw.and_then(|value| {
        value.parse::<i64>().ok().or_else(|| {
            httpdate::parse_http_date(value)
                .ok()?
                .duration_since(std::time::UNIX_EPOCH)
                .ok()
                .map(|d| (d.as_secs() as i64).saturating_sub(now()))
        })
    })
    .unwrap_or(60)
    .max(1)
}

fn request(token: &Token) -> Result<reqwest::RequestBuilder> {
    let client = Client::builder()
        .user_agent("codex-tavily-pool")
        .redirect(Policy::none())
        .https_only(true)
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| "无法初始化系统网络组件。")?;
    Ok(client
        .get(ENDPOINT)
        .bearer_auth(&token.0)
        .header("Accept", "application/json"))
}

pub async fn query(token: &Token) -> Result<(Meter, i64)> {
    let mut response = match request(token)?.send().await {
        Ok(resp) => resp,
        Err(e) => {
            return Ok((
                Meter::error(if e.is_timeout() {
                    "超时"
                } else {
                    "网络异常"
                }),
                0,
            ))
        }
    };
    let code = response.status().as_u16();
    if code != 200 {
        let wait = if code == 429 {
            retry_seconds(
                response
                    .headers()
                    .get(RETRY_AFTER)
                    .and_then(|v| v.to_str().ok()),
            )
        } else {
            0
        };
        return Ok((Meter::from_http(code, &[]), wait));
    }
    let mut data = Zeroizing::new(Vec::new());
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) if data.len() + chunk.len() <= LIMIT => data.extend_from_slice(&chunk),
            Ok(None) => break,
            _ => return Ok((Meter::error("响应异常"), 0)),
        }
    }
    Ok((Meter::from_http(200, &data), 0))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn transport_and_statuses() {
        let key = Token("tvly-local-test-fixture-only".into());
        let req = request(&key).unwrap().build().unwrap();
        assert_eq!(req.method(), "GET");
        assert_eq!(req.url().as_str(), ENDPOINT);
        assert!(req.body().is_none());
        assert!(req.headers()["authorization"].is_sensitive());
        assert_eq!(Meter::from_http(302, b"").status, "服务异常");
        assert_eq!(Meter::from_http(429, b"").status, "请求受限");
        assert_eq!(Meter::from_http(432, b"").status, "额度受限");
        assert_eq!(Meter::from_http(401, b"").status, "无效");
        assert_eq!(Meter::from_http(403, b"").status, "无权限");
        assert_eq!(Meter::from_http(200, b"broken").status, "响应异常");
        assert_eq!(retry_seconds(Some("75")), 75);
        assert_eq!(retry_seconds(None), 60);
        let meter=Meter::from_http(200,br#"{"key":{"usage":135,"limit":null},"account":{"plan_usage":"302","plan_limit":1000,"current_plan":"tvly-forbidden"}}"#);
        assert_eq!(meter.plan_used, Some(302.));
        assert!(meter.plan.is_none() && meter.cap.is_none());
    }
}
