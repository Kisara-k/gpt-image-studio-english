//! 客户端的网络代理：跟随系统、不使用代理或自定义 HTTP 代理，API 请求（http.rs）和应用内更新（update.rs）都按此连接。
//! 设置保存在 meta 表：代理地址与本机网络环境相关，和默认保存地址一样不进备份。
//! 启动时在创建主窗口之前读取，第一个请求发出前已生效；修改后对之后的请求立即生效，进行中的请求不受影响
use std::sync::RwLock;

use reqwest::{ClientBuilder, NoProxy, Url};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::storage::{Storage, StorageState};

const META_KEY: &str = "proxy";
const SOCKS: &str = "Use the proxy app’s HTTP port. SOCKS is unsupported";
const EXAMPLE: &str = "for example http://127.0.0.1:7890";
/// 自定义代理时本机地址仍直连，代理服务器通常访问不到本机上的服务
const LOOPBACK: &str = "localhost,127.0.0.1,::1";

#[derive(Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    #[default]
    System,
    None,
    Custom,
}

/// 保存的设置；切换到其他模式时仍保留自定义地址，切回时不必重填
#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Setting {
    mode: Mode,
    url: String,
}

/// 当前生效的连接方式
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
                // 只会来自手动改过的数据库，按默认的跟随系统处理
                Err(err) => {
                    log::warn!("Invalid proxy settings. Using the system proxy: {err}");
                    Route::System
                }
            },
        }
    }

    /// 按连接方式配置 reqwest 客户端。不调用 proxy 时 reqwest 会读取系统代理设置（system-proxy feature）
    pub fn apply(&self, builder: ClientBuilder) -> reqwest::Result<ClientBuilder> {
        Ok(match self {
            Route::System => builder,
            Route::Direct => builder.no_proxy(),
            Route::Via(url) => builder
                .proxy(reqwest::Proxy::all(url.clone())?.no_proxy(NoProxy::from_string(LOOPBACK))),
        })
    }

    /// 访问 url 时是否经过自定义代理，用于把连接失败归因到代理服务器
    pub fn proxies(&self, url: &Url) -> bool {
        matches!(self, Route::Via(_))
            && !matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
    }
}

/// 生效中的连接方式，托管为 State
pub struct Proxy(RwLock<Route>);

impl Proxy {
    /// 启动时调用：读取保存的设置，存储不可用或没有保存过时跟随系统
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

/// 校验自定义代理地址，返回规范化后保存的文本和解析结果。
/// 只接受 HTTP 代理，可以省略 http://；必须带主机和端口，可以带用户名和密码，不能带路径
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
    // Url 会省略默认端口 80，从原文判断是否写了端口；IPv6 地址形如 [::1]:7890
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

/// 校验并保存设置，随后对之后的请求生效；地址不合法时不保存也不应用。返回保存后的设置（地址已规范化）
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
        // 其他模式只记住地址文本，切回自定义时再校验
        _ => url.trim().to_string(),
    };
    let setting = Setting { mode, url };
    let raw = serde_json::to_string(&setting).map_err(|err| err.to_string())?;
    // 持写锁期间写库再替换，并发保存时数据库和内存中的设置保持一致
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
