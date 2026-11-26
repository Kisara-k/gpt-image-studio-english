//! Rust makes API and remote image requests. apiFetch wraps the result as a standard Response.
//! With tauri-plugin-http, canceling a read can leave the connection open until the next server chunk or close.
//! Race reads against cancellation so the response and connection close immediately and the provider can stop generating.
//! Use binary IPC for request bodies and convert network errors to readable messages here.
use std::collections::HashMap;
use std::io::ErrorKind;
use std::sync::Mutex;

use reqwest::header::{HeaderMap, HeaderName, HeaderValue, CONTENT_LENGTH};
use reqwest::{Method, Url};
use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::State;
use tokio::sync::watch;

use crate::files::header;
use crate::proxy::{Proxy, Route};

const CANCELED: &str = "Request canceled";
const USER_AGENT: &str = concat!("gpt-image-studio/", env!("CARGO_PKG_VERSION"));

struct Pending {
    cancel: watch::Sender<bool>,
    /// Hold the response after headers arrive and take it out temporarily while reading.
    res: Option<reqwest::Response>,
}

impl Pending {
    fn new(canceled: bool) -> Self {
        Self {
            cancel: watch::channel(canceled).0,
            res: None,
        }
    }
}

/// Track active requests by IDs assigned in the frontend.
#[derive(Default)]
pub struct Requests(Mutex<HashMap<String, Pending>>);

impl Requests {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Pending>> {
        self.0.lock().unwrap_or_else(|err| err.into_inner())
    }

    /// On reload, drop all records and responses to close connections and cancel pending commands.
    pub fn clear(&self) {
        self.lock().clear();
    }
}

#[derive(Deserialize)]
struct Meta {
    id: String,
    method: String,
    url: String,
    headers: Vec<(String, String)>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Head {
    status: u16,
    status_text: String,
    headers: Vec<(String, String)>,
    url: String,
}

/// Details used to classify and diagnose an error.
struct Detail {
    /// Flatten the source chain for classification. Keep it out of user-facing errors.
    chain: String,
    kind: Option<ErrorKind>,
    code: Option<i32>,
    /// Message from the innermost source.
    inner: String,
}

/// Inspect reqwest's source chain because Display omits the cause. Extract its IO kind and OS error code.
/// Remove the request URL before formatting errors so query secrets such as key do not appear in logs or messages.
fn describe(err: &reqwest::Error) -> Detail {
    let top = match err.url() {
        Some(url) => err.to_string().replace(&format!(" for url ({url})"), ""),
        None => err.to_string(),
    };
    let mut detail = Detail {
        chain: top.clone(),
        kind: None,
        code: None,
        inner: top,
    };
    let mut source = std::error::Error::source(err);
    while let Some(e) = source {
        detail.inner = e.to_string();
        detail.chain.push_str(": ");
        detail.chain.push_str(&detail.inner);
        if let Some(io) = e.downcast_ref::<std::io::Error>() {
            detail.kind = detail.kind.or(Some(io.kind()));
            detail.code = detail.code.or(io.raw_os_error());
        }
        source = e.source();
    }
    detail
}

impl Detail {
    /// If the OS error code exists, attach the code alone so localized system messages remain out of the reason.
    /// Otherwise attach the innermost error message where helpful.
    fn note(&self, with_inner: bool) -> String {
        match self.code {
            Some(code) => format!(" (error code {code})"),
            None if with_inner => format!(" ({})", self.inner),
            None => String::new(),
        }
    }
}

/// proxied indicates a configured custom proxy. In system mode, infer proxy failures from reqwest's tunnel errors.
/// The default reason includes the innermost error. The frontend appends the generic immediate-failure hint only to that reason.
fn send_error(err: &reqwest::Error, proxied: bool) -> String {
    let detail = describe(err);
    log::warn!("Request failed: {}", detail.chain);
    let kind = detail.kind;
    let lower = detail.chain.to_lowercase();
    let tls = ["certificate", "tls", "handshake", "corrupt message"]
        .iter()
        .any(|s| lower.contains(s));
    let reason = if lower.contains("proxy authorization required") {
        "The proxy requires authentication. Check the username and password in the proxy address"
    } else if lower.contains("tunnel error: unsuccessful") {
        "The proxy could not reach the destination"
    } else if lower.contains("tunnel error: failed to create underlying connection")
        || (proxied && err.is_connect() && !tls)
    {
        "Could not connect to the proxy. Check the address and port and make sure the proxy is running"
    } else if err.is_timeout() || kind == Some(ErrorKind::TimedOut) {
        "The connection timed out while waiting for the server"
    } else if lower.contains("dns error") {
        "Could not resolve the hostname. Check the API address"
    } else if kind == Some(ErrorKind::ConnectionRefused) {
        "Connection refused. Check the API address and port and make sure the service is running"
    } else if matches!(
        kind,
        Some(ErrorKind::ConnectionReset | ErrorKind::ConnectionAborted)
    ) {
        // Keep these two connection-close prefixes and the fallback aligned with getApiRequestNetworkErrorHint in store.ts.
        "The server reset the connection"
    } else if lower.contains("connection closed before message completed") {
        "The server closed the connection without responding"
    } else if tls {
        "TLS handshake failed. Check the server certificate"
    } else if err.is_redirect() {
        "Too many redirects"
    } else {
        // Keep this fallback prefix aligned with store.ts so generic troubleshooting appears only for unknown connection errors.
        return format!("Could not connect to the server.{}", detail.note(true));
    };
    format!("{reason}.{}", detail.note(false))
}

/// Subscribe to cancellation. Return a canceled error immediately if the cancellation arrived first.
fn subscribe(state: &Requests, id: &str) -> Result<watch::Receiver<bool>, String> {
    let mut map = state.lock();
    let pending = map
        .entry(id.to_string())
        .or_insert_with(|| Pending::new(false));
    if *pending.cancel.borrow() {
        map.remove(id);
        return Err(CANCELED.into());
    }
    Ok(pending.cancel.subscribe())
}

/// Validate request metadata, build the request, and report whether it uses the custom proxy.
fn build(
    meta: &Meta,
    body: Vec<u8>,
    route: &Route,
) -> Result<(reqwest::RequestBuilder, bool), String> {
    let url = Url::parse(&meta.url).map_err(|err| format!("Invalid request URL: {err}"))?;
    // Accept only HTTP and HTTPS. The user-provided URL determines the host and port.
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!("Unsupported request URL: {url}"));
    }
    let method = Method::from_bytes(meta.method.as_bytes())
        .map_err(|_| format!("Invalid request method: {}", meta.method))?;
    let mut headers = HeaderMap::new();
    for (name, value) in &meta.headers {
        let name = HeaderName::from_bytes(name.as_bytes())
            .map_err(|_| format!("Invalid request header name: {name}"))?;
        // Frontend headers use ByteString. Decode their Latin-1 code points as bytes, mirroring response headers.
        let value = value
            .chars()
            .map(u8::try_from)
            .collect::<Result<Vec<u8>, _>>()
            .ok()
            .and_then(|bytes| HeaderValue::from_bytes(&bytes).ok())
            .ok_or_else(|| format!("Invalid value for request header {name}"))?;
        headers.append(name, value);
    }
    // Add Content-Length: 0 to empty POST and PUT requests because reqwest omits it and browsers send it.
    if body.is_empty() && matches!(method, Method::POST | Method::PUT) {
        headers.insert(CONTENT_LENGTH, HeaderValue::from_static("0"));
    }
    // Build a fresh client so proxy changes apply to the next request and canceled connections leave no idle pool entry.
    let client = route
        .apply(reqwest::Client::builder().user_agent(USER_AGENT))
        .and_then(|builder| builder.build())
        .map_err(|err| format!("Could not create the HTTP client: {err}"))?;
    let proxied = route.proxies(&url);
    let req = client.request(method, url).headers(headers);
    Ok((if body.is_empty() { req } else { req.body(body) }, proxied))
}

/// Send the request and wait for headers. x-meta carries URI-encoded JSON metadata and the body is binary.
#[tauri::command]
pub async fn http_send(
    request: Request<'_>,
    state: State<'_, Requests>,
    proxy: State<'_, Proxy>,
) -> Result<Head, String> {
    let meta = percent_encoding::percent_decode_str(header(&request, "x-meta"))
        .decode_utf8()
        .map_err(|_| "Request parameters are not valid UTF-8".to_string())?;
    let meta: Meta =
        serde_json::from_str(&meta).map_err(|err| format!("Invalid request parameters: {err}"))?;
    // Register before validation to remove any early cancellation record even when validation fails.
    let mut cancel = subscribe(&state, &meta.id)?;
    let body = match request.body() {
        InvokeBody::Raw(bytes) => bytes.clone(),
        _ => Vec::new(),
    };
    let (req, proxied) = match build(&meta, body, &proxy.route()) {
        Ok(built) => built,
        Err(err) => {
            state.lock().remove(&meta.id);
            return Err(err);
        }
    };
    let result = tokio::select! {
        res = req.send() => res,
        _ = cancel.wait_for(|canceled| *canceled) => return Err(CANCELED.into()),
    };

    let mut map = state.lock();
    let res = match result {
        Ok(res) => res,
        Err(err) => {
            map.remove(&meta.id);
            return Err(send_error(&err, proxied));
        }
    };
    let status = res.status().as_u16();
    // Response accepts status codes 200–599. Reject others, such as an unhandled 101, without retaining the response.
    if !(200..=599).contains(&status) {
        map.remove(&meta.id);
        return Err(format!(
            "The server returned unsupported status code {status}"
        ));
    }
    let head = Head {
        status,
        status_text: res.status().canonical_reason().unwrap_or_default().into(),
        // Use Latin-1 for response headers as browsers do so non-UTF-8 values can be passed to Headers.
        headers: res
            .headers()
            .iter()
            .map(|(name, value)| {
                (
                    name.to_string(),
                    value.as_bytes().iter().map(|&b| b as char).collect(),
                )
            })
            .collect(),
        url: res.url().to_string(),
    };
    let Some(pending) = map.get_mut(&meta.id) else {
        return Err(CANCELED.into());
    };
    pending.res = Some(res);
    Ok(head)
}

/// Read the next chunk. An empty chunk ends the stream. Canceling drops the response and closes the connection.
#[tauri::command]
pub async fn http_read(id: String, state: State<'_, Requests>) -> Result<Response, String> {
    let (mut res, mut cancel) = {
        let mut map = state.lock();
        let pending = map.get_mut(&id).ok_or(CANCELED)?;
        let res = pending
            .res
            .take()
            .ok_or("The response body is already being read")?;
        (res, pending.cancel.subscribe())
    };
    loop {
        let chunk = tokio::select! {
            chunk = res.chunk() => chunk,
            _ = cancel.wait_for(|canceled| *canceled) => return Err(CANCELED.into()),
        };
        let mut map = state.lock();
        match chunk {
            Ok(Some(bytes)) if bytes.is_empty() => continue,
            Ok(Some(bytes)) => {
                let pending = map.get_mut(&id).ok_or(CANCELED)?;
                pending.res = Some(res);
                return Ok(Response::new(bytes.to_vec()));
            }
            Ok(None) => {
                map.remove(&id);
                return Ok(Response::new(Vec::new()));
            }
            Err(err) => {
                map.remove(&id);
                return Err(format!(
                    "Connection lost while reading the response.{}",
                    describe(&err).note(true)
                ));
            }
        }
    }
}

/// Record an early cancellation so http_send can return immediately if it arrives later.
#[tauri::command]
pub fn http_cancel(id: String, state: State<'_, Requests>) {
    let mut map = state.lock();
    match map.remove(&id) {
        // Dropping the record also drops the response and closes the connection.
        Some(pending) => {
            pending.cancel.send_replace(true);
        }
        None => {
            map.insert(id, Pending::new(true));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Force a DNS error so system redirects cannot turn the invalid name into a TLS error.
    struct FailingDns;

    impl reqwest::dns::Resolve for FailingDns {
        fn resolve(&self, _: reqwest::dns::Name) -> reqwest::dns::Resolving {
            Box::pin(async {
                Err(std::io::Error::new(ErrorKind::NotFound, "test DNS failure").into())
            })
        }
    }

    /// Tests install the same crypto provider that lib.rs installs at startup.
    fn init() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn reports_unreachable_proxy() {
        init();
        // Use a recently released local port with no proxy listener.
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let route = Route::Via(crate::proxy::parse(&format!("127.0.0.1:{port}")).unwrap().1);
        let meta = Meta {
            id: "1".into(),
            method: "GET".into(),
            url: "https://example.invalid/".into(),
            headers: Vec::new(),
        };
        let (req, proxied) = build(&meta, Vec::new(), &route).unwrap();
        assert!(proxied);
        let err = req.send().await.unwrap_err();
        assert!(send_error(&err, true).starts_with("Could not connect to the proxy"));
        // Tunnel errors identify a proxy failure even when system proxy routing is unknown.
        let msg = send_error(&err, false);
        assert!(msg.starts_with("Could not connect to the proxy"), "{msg}");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn strips_url_from_error_detail() {
        init();
        use std::io::{Read, Write};
        // reqwest Display includes the complete URL. For a status error it has no source, so Display is also the innermost message.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0; 1024]);
            stream
                .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n")
                .unwrap();
        });
        let url = format!("http://127.0.0.1:{port}/v1?key=secret");
        let client = reqwest::Client::builder()
            .no_proxy()
            .dns_resolver(std::sync::Arc::new(FailingDns))
            .build()
            .unwrap();
        let err = client
            .get(&url)
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap_err();
        assert!(err.to_string().contains("secret"));
        let detail = describe(&err);
        assert!(std::error::Error::source(&err).is_none());
        assert_eq!(
            detail.note(true),
            " (HTTP status client error (404 Not Found))"
        );
        assert!(!detail.chain.contains("secret"), "{}", detail.chain);

        // Omit the URL from the diagnostic chain and user-facing message for connection errors with sources.
        let err = client
            .get("https://gip-test.invalid/v1?key=secret")
            .send()
            .await
            .unwrap_err();
        let msg = send_error(&err, false);
        assert!(!msg.contains("secret"), "{msg}");
        assert!(!describe(&err).chain.contains("secret"));
    }

    async fn send_direct(url: String) -> String {
        let meta = Meta {
            id: "1".into(),
            method: "GET".into(),
            url,
            headers: Vec::new(),
        };
        let (req, proxied) = build(&meta, Vec::new(), &Route::Direct).unwrap();
        send_error(&req.send().await.unwrap_err(), proxied)
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn reports_refused_connection_with_os_code_only() {
        init();
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let msg = send_direct(format!("http://127.0.0.1:{port}/")).await;
        // Include only the OS error code and omit the raw chain and localized system message.
        let code = if cfg!(windows) { 10061 } else { 111 };
        assert_eq!(
            msg,
            format!("Connection refused. Check the API address and port and make sure the service is running. (error code {code})")
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn reports_dns_error_without_chain() {
        init();
        let client = reqwest::Client::builder()
            .no_proxy()
            .dns_resolver(std::sync::Arc::new(FailingDns))
            .build()
            .unwrap();
        let err = client
            .get("https://gip-test.invalid/")
            .send()
            .await
            .unwrap_err();
        let msg = send_error(&err, false);
        assert!(
            msg.starts_with("Could not resolve the hostname. Check the API address."),
            "{msg}"
        );
        assert!(
            !msg.contains("dns error") && !msg.contains("os error"),
            "{msg}"
        );
    }
}
