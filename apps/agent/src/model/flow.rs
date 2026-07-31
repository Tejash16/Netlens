//! Core capture domain model — mirror of `packages/shared/src/flow.ts`.

use serde::{Deserialize, Serialize};

/// Application/transport protocol of a captured exchange.
///
/// Serialized as the exact lowercase wire strings the UI keys off of.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Protocol {
    #[serde(rename = "http/1.0")]
    Http10,
    #[serde(rename = "http/1.1")]
    Http11,
    #[serde(rename = "h2")]
    H2,
    #[serde(rename = "h3")]
    H3,
    #[serde(rename = "websocket")]
    WebSocket,
    #[serde(rename = "grpc")]
    Grpc,
    #[serde(rename = "sse")]
    Sse,
}

impl Default for Protocol {
    fn default() -> Self {
        Protocol::Http11
    }
}

/// Lifecycle state of a flow as it moves through the proxy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FlowState {
    /// received by agent, not yet sent upstream
    Pending,
    /// paused at a breakpoint, awaiting user action
    Intercepted,
    /// request forwarded upstream
    Sent,
    /// response streaming in
    Receiving,
    Complete,
    Error,
    /// killed by a Drop rule or user
    Dropped,
}

/// A single HTTP header. Order-preserving (`Vec`, not a map) to faithfully
/// reproduce what was on the wire.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HeaderPair {
    pub name: String,
    pub value: String,
}

impl HeaderPair {
    pub fn new(name: impl Into<String>, value: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            value: value.into(),
        }
    }
}

/// Per-phase timing breakdown, all values in **milliseconds**.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimingBreakdown {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dns: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub connect: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tls: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ttfb: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub download: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<f64>,
}

/// TLS session metadata captured during the MITM handshake with the origin.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TlsInfo {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cipher: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sni: Option<String>,
    /// negotiated ALPN protocol, e.g. "h2"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alpn: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cert_subject: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cert_issuer: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cert_not_before: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cert_not_after: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cert_sans: Option<Vec<String>>,
    /// heuristic: origin handshake failed only under MITM
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pinning_detected: Option<bool>,
}

/// Content-encoding of a stored body.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BodyEncoding {
    Identity,
    Gzip,
    Br,
    Deflate,
    Zstd,
}

impl Default for BodyEncoding {
    fn default() -> Self {
        BodyEncoding::Identity
    }
}

/// Content-addressed reference to a request/response body.
///
/// Small bodies are inlined as base64 (`inline`); large bodies are offloaded to
/// blob storage and referenced by `blob_id`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BodyRef {
    pub size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub encoding: Option<BodyEncoding>,
    /// base64 payload when inlined (small bodies)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inline: Option<String>,
    /// object-store key when the body was offloaded
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blob_id: Option<String>,
    /// sha256 of the decoded body, for dedup + change highlighting
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub truncated: Option<bool>,
}

/// Scheme of the requested URL.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Scheme {
    Http,
    Https,
}

impl Scheme {
    pub fn as_str(self) -> &'static str {
        match self {
            Scheme::Http => "http",
            Scheme::Https => "https",
        }
    }
    pub fn default_port(self) -> u16 {
        match self {
            Scheme::Http => 80,
            Scheme::Https => 443,
        }
    }
}

/// A parsed client request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    pub method: String,
    pub url: String,
    pub scheme: Scheme,
    pub host: String,
    pub port: u16,
    pub path: String,
    pub http_version: Protocol,
    pub headers: Vec<HeaderPair>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<BodyRef>,
}

impl HttpRequest {
    /// Case-insensitive lookup of the first header with `name`.
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|h| h.name.eq_ignore_ascii_case(name))
            .map(|h| h.value.as_str())
    }
}

/// An upstream response (or a synthesized mock).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    pub status_code: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status_text: Option<String>,
    pub headers: Vec<HeaderPair>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<BodyRef>,
}

impl HttpResponse {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|h| h.name.eq_ignore_ascii_case(name))
            .map(|h| h.value.as_str())
    }
}

/// A structured transport/protocol error attached to a failed flow.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FlowError {
    pub code: String,
    pub message: String,
}

/// One captured request/response exchange — the single unit the agent streams,
/// the backend persists, and the UI renders.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Flow {
    /// uuid v7 (time-sortable) — assigned by the agent
    pub id: String,
    pub session_id: String,
    /// monotonic per-session sequence for stable ordering
    pub seq: u64,
    pub protocol: Protocol,
    pub state: FlowState,

    #[serde(skip_serializing_if = "Option::is_none")]
    pub client_ip: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote_ip: Option<String>,

    pub request: HttpRequest,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub response: Option<HttpResponse>,

    pub timing: TimingBreakdown,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tls: Option<TlsInfo>,

    /// ids of rules that touched this flow, for the "why did this change" UI
    pub applied_rule_ids: Vec<String>,
    /// true if the response was served entirely from a mock
    pub mocked: bool,

    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<FlowError>,

    /// ISO-8601 timestamp
    pub started_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<String>,

    // ---- user metadata ----
    #[serde(skip_serializing_if = "Option::is_none")]
    pub favorite: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
}

/// Direction of a WebSocket frame relative to the client.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WsDirection {
    Send,
    Receive,
}

/// WebSocket frame opcode (subset we surface).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WsOpcode {
    Text,
    Binary,
    Ping,
    Pong,
    Close,
}

/// A single frame inside a WebSocket flow (streamed on a side channel).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebSocketMessage {
    pub id: String,
    pub flow_id: String,
    pub direction: WsDirection,
    pub opcode: WsOpcode,
    /// base64 for binary, utf-8 for text
    pub payload: String,
    pub size: u64,
    pub ts: String,
}
