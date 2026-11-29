//! API requests and updates use the desktop proxy mode: system, direct, or custom HTTP.
//! Keep proxy settings in the meta table and out of backups because they are machine-specific.
//! Load proxy settings before the window opens. Changes apply to future requests, and in-flight requests retain their route.
use std::sync::RwLock;

use reqwest::{ClientBuilder, NoProxy, Url};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::storage::{Storage, StorageState};

const META_KEY: &str = "proxy";
const SOCKS: &str = "Use the proxy app’s HTTP port. SOCKS is unsupported";
const EXAMPLE: &str = "for example http://127.0.0.1:7890";
/// Connect directly to local addresses, which usually cannot be reached from the proxy server.
const LOOPBACK: &str = "localhost,127.0.0.1,::1";

#[derive(Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    #[default]
    System,
    None,
    Custom,
}

/// Keep the configured address when switching away from custom mode.
#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Setting {
    mode: Mode,
    url: String,
}

/// Effective connection mode.
#[derive(Clone)]
pub enum Route {
    System,
    Direct,
    Via(Url),
}

impl Route {
    fn from_setting(setting: &Setting) -> Route {
        match setting.mode {
            Mode::System => Route::System,
            Mode::None => Route::Direct,
            Mode::Custom => match parse(&setting.url) {
                Ok((_, url)) => Route::Via(url),
                // Use system mode for invalid values that can only come from an edited database.
                Err(err) => {
                    log::warn!("Invalid proxy settings. Using the system proxy: {err}");
                    Route::System
                }
            },
        }
    }

    /// Configure reqwest for the route. If no proxy is specified, its system-proxy feature follows the system settings.
    pub fn apply(&self, builder: ClientBuilder) -> reqwest::Result<ClientBuilder> {
        Ok(match self {
            Route::System => builder,
            Route::Direct => builder.no_proxy(),
            Route::Via(url) => builder
                .proxy(reqwest::Proxy::all(url.clone())?.no_proxy(NoProxy::from_string(LOOPBACK))),
        })
    }

    /// Identify custom-proxied requests so connection failures can point to the proxy server.
    pub fn proxies(&self, url: &Url) -> bool {
        matches!(self, Route::Via(_))
            && !matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
    }
}

/// Store the effective proxy route in managed state.
pub struct Proxy(RwLock<Route>);

impl Proxy {
    /// Load the proxy at startup. Use the system route if storage is unavailable or has no saved setting.
    pub fn load(state: &StorageState) -> Proxy {
        let setting = state.0.as_deref().ok().map(read).unwrap_or_default();
        Proxy(RwLock::new(Route::from_setting(&setting)))
    }

    pub fn route(&self) -> Route {
        self.0.read().unwrap_or_else(|err| err.into_inner()).clone()
    }
}

fn read(storage: &Storage) -> Setting {
    match storage.meta_get(META_KEY) {
        Ok(Some(raw)) => serde_json::from_str(&raw).unwrap_or_else(|err| {
            log::warn!("Could not parse proxy settings. Using the system proxy: {err}");
            Setting::default()
        }),
        Ok(None) => Setting::default(),
        Err(err) => {
            log::warn!("Could not read proxy settings: {err}");
            Setting::default()
        }
    }
}

/// Validate the custom proxy and return both the normalized string and parsed address.
/// Accept HTTP with or without the scheme. Require a host and port, allow credentials, and reject paths.
pub fn parse(input: &str) -> Result<(String, Url), String> {
    let text = input.trim().trim_end_matches('/');
    if text.is_empty() {
        return Err("Enter a proxy address".into());
    }
    let text = match text.split_once("://") {
        None => format!("http://{text}"),
        Some((scheme, _)) if scheme.eq_ignore_ascii_case("http") => text.to_string(),
        Some((scheme, _)) if scheme.to_ascii_lowercase().starts_with("socks") => {
            return Err(SOCKS.into())
        }
        Some(_) => {
            return Err(format!(
                "Only HTTP proxies are supported. Start the address with http://, {EXAMPLE}"
            ))
        }
    };
    let url = Url::parse(&text).map_err(|_| {
        let hint = if text.contains('@') {
            ". Percent-encode special characters in the username or password"
        } else {
            ""
        };
        format!("Invalid proxy address, {EXAMPLE}{hint}")
    })?;
    if url.path() != "/" || url.query().is_some() || url.fragment().is_some() {
        return Err(format!("Enter only a host and port, {EXAMPLE}"));
    }
    // Url normalizes away the default port 80, so check the input for an explicit port. IPv6 uses bracket notation such as [::1]:7890.
    let authority = text["http://".len()..]
        .split(['/', '?', '#'])
        .next()
        .unwrap_or_default();
    let host = authority
        .rsplit_once('@')
        .map_or(authority, |(_, host)| host);
    let has_port = host
        .rsplit_once(':')
        .is_some_and(|(_, port)| !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()))
        && url.port() != Some(0);
    if !has_port {
        return Err(format!("Include a port in the proxy address, {EXAMPLE}"));
    }
    Ok((text, url))
}

#[tauri::command]
pub async fn proxy_get(state: State<'_, StorageState>) -> Result<Setting, String> {
    let storage = state.0.as_deref().map_err(|err| err.message.clone())?;
    Ok(tokio::task::block_in_place(|| read(storage)))
}

/// Validate and persist before applying the route to future requests. Return normalized settings.
#[tauri::command]
pub async fn proxy_set(
    mode: Mode,
    url: String,
    state: State<'_, StorageState>,
    proxy: State<'_, Proxy>,
) -> Result<Setting, String> {
    let storage = state.0.as_deref().map_err(|err| err.message.clone())?;
    let url = match mode {
        Mode::Custom => parse(&url)?.0,
        // Keep the address as text in other modes and validate it when switching to Custom.
        _ => url.trim().to_string(),
    };
    let setting = Setting { mode, url };
    let raw = serde_json::to_string(&setting).map_err(|err| err.to_string())?;
    // Write persistent storage and replace the current route under one lock so concurrent saves cannot diverge.
    let mut route = proxy.0.write().unwrap_or_else(|err| err.into_inner());
    tokio::task::block_in_place(|| storage.meta_set(META_KEY, &raw))
        .map_err(|err| format!("Could not save proxy settings: {}", err.message))?;
    *route = Route::from_setting(&setting);
    Ok(setting)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_http_proxy() {
        let ok = |input: &str| parse(input).unwrap().0;
        assert_eq!(ok("http://127.0.0.1:7890"), "http://127.0.0.1:7890");
        assert_eq!(ok("  127.0.0.1:7890/ "), "http://127.0.0.1:7890");
        assert_eq!(ok("HTTP://Proxy.local:8080"), "HTTP://Proxy.local:8080");
        assert_eq!(ok("localhost:80"), "http://localhost:80");
        assert_eq!(ok("[::1]:7890"), "http://[::1]:7890");
        let (_, url) = parse("http://user:p%40ss@host:3128").unwrap();
        assert_eq!(url.username(), "user");
        assert_eq!(url.password(), Some("p%40ss"));
        assert_eq!(url.port(), Some(3128));
    }

    #[test]
    fn rejects_invalid_proxy() {
        let err = |input: &str| parse(input).unwrap_err();
        assert_eq!(err(" "), "Enter a proxy address");
        assert_eq!(err("socks5://127.0.0.1:7891"), SOCKS);
        assert_eq!(err("SOCKS5H://127.0.0.1:7891"), SOCKS);
        assert!(err("https://127.0.0.1:7890").contains("Only HTTP proxies are supported"));
        assert!(err("127.0.0.1").contains("port"));
        assert!(err("http://127.0.0.1:").contains("port"));
        assert!(err("http://[::1]").contains("port"));
        assert!(err("http://user:pass@host").contains("port"));
        assert!(err("http://127.0.0.1:0").contains("port"));
        assert!(err("http://127.0.0.1:99999").ends_with("for example http://127.0.0.1:7890"));
        assert!(err("http://u:p@ss:w@rd@h:99999").ends_with("Percent-encode special characters in the username or password"));
        assert!(err("http://:7890").contains("Invalid proxy address"));
        assert!(err("http://127.0.0.1:7890/path").contains("Enter only a host and port"));
        assert!(err("http://127.0.0.1:7890?a=1").contains("Enter only a host and port"));
    }

    #[test]
    fn invalid_saved_setting_follows_system() {
        let setting = Setting {
            mode: Mode::Custom,
            url: "socks5://127.0.0.1:1080".into(),
        };
        assert!(matches!(Route::from_setting(&setting), Route::System));
    }

    #[test]
    fn loopback_bypasses_custom_proxy() {
        let route = Route::Via(parse("127.0.0.1:7890").unwrap().1);
        assert!(route.proxies(&Url::parse("https://api.github.com/").unwrap()));
        assert!(!route.proxies(&Url::parse("http://localhost:8080/v1").unwrap()));
        assert!(!route.proxies(&Url::parse("http://[::1]:8080/").unwrap()));
        assert!(!Route::System.proxies(&Url::parse("https://api.github.com/").unwrap()));
    }
}
