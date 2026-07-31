//! The proxy engine — the capture pipeline.
//!
//! Flow of one intercepted exchange:
//! ```text
//!   client ─▶ TCP accept ─▶ CONNECT?  ──yes──▶ MITM TLS (leaf from CertAuthority)
//!                             │no                     │
//!                             ▼                       ▼
//!                       parse HTTP request  ◀─────────┘
//!                             │
//!                   build Flow + publish flow.start
//!                             │
//!                   RuleEngine.evaluate_request  ──▶ Mock / Redirect / Drop / Pause
//!                             │ Continue
//!                   forward upstream (origin)
//!                             │
//!                   RuleEngine.evaluate_response
//!                             │
//!                   write response to client + publish flow.complete
//! ```
//!
//! Backpressure: flow events go through the uplink's bounded queue; if the
//! backend can't keep up, events are dropped and counted — the proxy hot path
//! never blocks on the network to the backend.
//!
//! Upstream fetch ([`ProxyEngine::forward_upstream`]) is a live HTTP/1.1 client:
//! it opens a TCP (and, for HTTPS, a rustls) connection to the origin, sends the
//! possibly-rewritten request, reads the response, de-chunks it, and decodes any
//! `Content-Encoding` so the response-phase rules see identity bytes they can
//! rewrite. It is intentionally hand-rolled (like the server side above) to stay
//! dependency-light; a production build can swap in `hyper`'s client with pooling.

use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use rustls::pki_types::ServerName;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio_rustls::TlsConnector;
use tracing::{debug, error, info, warn};

use crate::breakpoint::{BreakpointRegistry, DynamicBreakpoints};
use crate::config::AgentConfig;
use crate::model::flow::*;
use crate::model::protocol::AgentToBackend;
use crate::model::rules::{BreakpointAction, BreakpointEdit, RedirectMode, RulePhase};
use crate::rules::{RuleEngine, RuleOutcome};
use crate::tls::CertAuthority;
use crate::uplink::UplinkHandle;

pub struct ProxyEngine {
    config: Arc<AgentConfig>,
    ca: Arc<CertAuthority>,
    rules: Arc<RuleEngine>,
    breakpoints: Arc<BreakpointRegistry>,
    dynamic_bp: Arc<DynamicBreakpoints>,
    uplink: UplinkHandle,
    seq: Arc<AtomicU64>,
    /// Shared rustls client config for TLS connections to origin servers
    /// (system roots; the origin's real cert is validated normally).
    upstream_tls: Arc<rustls::ClientConfig>,
}

impl ProxyEngine {
    pub fn new(
        config: Arc<AgentConfig>,
        ca: Arc<CertAuthority>,
        rules: Arc<RuleEngine>,
        breakpoints: Arc<BreakpointRegistry>,
        dynamic_bp: Arc<DynamicBreakpoints>,
        uplink: UplinkHandle,
    ) -> Self {
        Self {
            config,
            ca,
            rules,
            breakpoints,
            dynamic_bp,
            uplink,
            seq: Arc::new(AtomicU64::new(0)),
            upstream_tls: build_upstream_tls(),
        }
    }

    /// Bind the listener and accept connections until cancelled.
    pub async fn run(self: ProxyEngine) -> Result<()> {
        let listener = TcpListener::bind(self.config.proxy_addr)
            .await
            .with_context(|| format!("binding proxy listener on {}", self.config.proxy_addr))?;
        info!(addr = %self.config.proxy_addr, "proxy listening");

        let engine = Arc::new(self);
        loop {
            let (socket, peer) = match listener.accept().await {
                Ok(pair) => pair,
                Err(e) => {
                    warn!(error = %e, "accept failed");
                    continue;
                }
            };
            let engine = engine.clone();
            tokio::spawn(async move {
                if let Err(e) = engine.handle_connection(socket, peer).await {
                    debug!(error = %e, %peer, "connection closed with error");
                }
            });
        }
    }

    async fn handle_connection(&self, mut socket: TcpStream, peer: SocketAddr) -> Result<()> {
        let head = read_request_head(&mut socket).await?;
        if head.method.eq_ignore_ascii_case("CONNECT") {
            self.handle_connect(socket, peer, head).await
        } else {
            self.handle_plain_http(socket, peer, head).await
        }
    }

    /// HTTPS: reply 200 to the CONNECT tunnel, terminate TLS with a minted leaf,
    /// then process the decrypted request(s).
    async fn handle_connect(&self, mut socket: TcpStream, peer: SocketAddr, head: RequestHead) -> Result<()> {
        // CONNECT target is "host:port".
        let (host, port) = split_host_port(&head.target, 443);
        socket
            .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
            .await?;

        let server_config = self.ca.server_config(&host).context("leaf server config")?;
        let acceptor = tokio_rustls::TlsAcceptor::from(server_config);
        let mut tls = acceptor.accept(socket).await.context("MITM TLS accept")?;

        // Read the inner (now-decrypted) request and process it as HTTPS.
        let inner = read_request_head(&mut tls).await?;
        self.process(&mut tls, peer, inner, Scheme::Https, host, port).await
    }

    /// Plain HTTP: the request line is absolute-form (`GET http://host/path`).
    async fn handle_plain_http(&self, mut socket: TcpStream, peer: SocketAddr, head: RequestHead) -> Result<()> {
        let (host, port, _) = parse_absolute_target(&head.target);
        self.process(&mut socket, peer, head, Scheme::Http, host, port).await
    }

    /// The shared per-request pipeline, generic over the client transport.
    async fn process<S>(
        &self,
        client: &mut S,
        peer: SocketAddr,
        head: RequestHead,
        scheme: Scheme,
        host: String,
        port: u16,
    ) -> Result<()>
    where
        S: AsyncRead + AsyncWrite + Unpin,
    {
        let started = Instant::now();
        let session_id = self.uplink.session_id().await.unwrap_or_default();
        let path = path_of(&head.target);
        let url = format!("{}://{}{}", scheme.as_str(), authority(&host, port, scheme), path);

        // Read the request body if a Content-Length was advertised.
        let body = read_body(client, &head.headers).await?;

        let mut flow = Flow {
            id: uuid::Uuid::now_v7().to_string(),
            session_id,
            seq: self.seq.fetch_add(1, Ordering::Relaxed),
            protocol: Protocol::Http11,
            state: FlowState::Pending,
            client_ip: Some(peer.ip().to_string()),
            remote_ip: None,
            request: HttpRequest {
                method: head.method.clone(),
                url,
                scheme,
                host: host.clone(),
                port,
                path,
                http_version: Protocol::Http11,
                headers: head.headers.clone(),
                body: body.map(|b| inline_body(&b, header_value(&head.headers, "content-type"))),
            },
            response: None,
            timing: TimingBreakdown::default(),
            tls: (scheme == Scheme::Https).then(|| stub_tls_info(&host)),
            applied_rule_ids: vec![],
            mocked: false,
            error: None,
            started_at: now_iso(),
            completed_at: None,
            favorite: None,
            tags: None,
            comment: None,
        };

        self.uplink.note_captured();
        self.uplink.publish(AgentToBackend::FlowStart { flow: Box::new(flow.clone()) });

        // ---- request-phase rules ------------------------------------------
        match self.rules.evaluate_request(&mut flow).await {
            RuleOutcome::Continue => {
                // No rule paused it — check user-armed ("click to break")
                // breakpoints. When armed + master switch on, hold before we
                // ever contact the origin (a true request breakpoint).
                if self.dynamic_bp.should_pause(
                    &flow.request.method,
                    &flow.request.host,
                    &flow.request.path,
                    RulePhase::Request,
                ) && !self.await_breakpoint(&mut flow, RulePhase::Request).await
                {
                    flow.state = FlowState::Dropped;
                    self.publish_complete(&mut flow, started);
                    return Ok(());
                }
            }
            RuleOutcome::Mock(resp) => {
                flow.mocked = true;
                flow.response = Some(resp.clone());
                return self.finish(client, flow, resp, started).await;
            }
            RuleOutcome::Redirect { to_url, mode } => {
                debug!(%to_url, "rule redirect");
                let resp = redirect_response(&to_url, mode);
                flow.response = Some(resp.clone());
                return self.finish(client, flow, resp, started).await;
            }
            RuleOutcome::Drop => {
                flow.state = FlowState::Dropped;
                self.publish_complete(&mut flow, started);
                return Ok(()); // close the client connection with no response
            }
            RuleOutcome::Pause(phase) => {
                if !self.await_breakpoint(&mut flow, phase).await {
                    flow.state = FlowState::Dropped;
                    self.publish_complete(&mut flow, started);
                    return Ok(());
                }
            }
        }

        flow.state = FlowState::Sent;

        // ---- forward upstream ---------------------------------------------
        let mut response = match self.forward_upstream(&flow).await {
            Ok(resp) => resp,
            Err(e) => {
                warn!(error = %e, host = %host, "upstream failed");
                flow.error = Some(FlowError { code: "UPSTREAM".into(), message: e.to_string() });
                flow.state = FlowState::Error;
                let resp = bad_gateway();
                flow.response = Some(resp.clone());
                return self.finish(client, flow, resp, started).await;
            }
        };
        flow.response = Some(response.clone());
        flow.state = FlowState::Receiving;

        // ---- response-phase rules -----------------------------------------
        match self.rules.evaluate_response(&mut flow).await {
            RuleOutcome::Pause(phase) => {
                if self.await_breakpoint(&mut flow, phase).await {
                    response = flow.response.clone().unwrap_or(response);
                }
            }
            RuleOutcome::Mock(resp) => {
                flow.mocked = true;
                response = resp;
                flow.response = Some(response.clone());
            }
            _ => {
                // No rule paused it — check user-armed response breakpoints,
                // holding the edited response before it reaches the phone.
                if self.dynamic_bp.should_pause(
                    &flow.request.method,
                    &flow.request.host,
                    &flow.request.path,
                    RulePhase::Response,
                ) {
                    let _ = self.await_breakpoint(&mut flow, RulePhase::Response).await;
                }
                // rewrites / breakpoint edits mutate flow.response in place
                if let Some(r) = &flow.response {
                    response = r.clone();
                }
            }
        }

        self.finish(client, flow, response, started).await
    }

    /// Write the final response to the client and publish `flow.complete`.
    async fn finish<S>(&self, client: &mut S, mut flow: Flow, response: HttpResponse, started: Instant) -> Result<()>
    where
        S: AsyncRead + AsyncWrite + Unpin,
    {
        write_response(client, &response).await?;
        flow.state = FlowState::Complete;
        self.publish_complete(&mut flow, started);
        Ok(())
    }

    fn publish_complete(&self, flow: &mut Flow, started: Instant) {
        let total = started.elapsed().as_secs_f64() * 1000.0;
        flow.timing.total = Some(total);
        flow.completed_at = Some(now_iso());
        self.uplink.publish(AgentToBackend::FlowComplete { flow: Box::new(flow.clone()) });
    }

    /// Pause the flow, emit `breakpoint.hit`, await the UI's edit, apply it.
    /// Returns `false` if the flow was aborted (or the waiter was dropped).
    async fn await_breakpoint(&self, flow: &mut Flow, phase: RulePhase) -> bool {
        flow.state = FlowState::Intercepted;
        let rx = self.breakpoints.register(flow.id.clone());
        self.uplink.publish(AgentToBackend::BreakpointHit {
            flow_id: flow.id.clone(),
            phase,
            flow: Box::new(flow.clone()),
        });
        match rx.await {
            Ok(edit) => match edit.action {
                BreakpointAction::Abort => false,
                BreakpointAction::Continue => {
                    apply_breakpoint_edit(flow, &edit);
                    true
                }
            },
            Err(_) => {
                debug!(flow = %flow.id, "breakpoint waiter dropped");
                false
            }
        }
    }

    /// Fetch the origin: open a connection (TLS for HTTPS), send the
    /// (possibly-rewritten) request, and read the full response.
    ///
    /// The whole exchange is bounded by [`UPSTREAM_TIMEOUT`] so a hung or
    /// keep-alive-ignoring origin can't wedge the connection task.
    async fn forward_upstream(&self, flow: &Flow) -> Result<HttpResponse> {
        let req = &flow.request;
        let request_bytes = build_upstream_request(req);
        let host = req.host.clone();
        let port = req.port;

        let raw = tokio::time::timeout(UPSTREAM_TIMEOUT, async {
            let tcp = TcpStream::connect((host.as_str(), port))
                .await
                .with_context(|| format!("connecting to {host}:{port}"))?;
            tcp.set_nodelay(true).ok();

            match req.scheme {
                Scheme::Https => {
                    let connector = TlsConnector::from(self.upstream_tls.clone());
                    let server_name =
                        ServerName::try_from(host.clone()).with_context(|| format!("invalid SNI host '{host}'"))?;
                    let mut tls = connector
                        .connect(server_name, tcp)
                        .await
                        .context("TLS handshake with origin")?;
                    send_and_read(&mut tls, &request_bytes).await
                }
                Scheme::Http => {
                    let mut tcp = tcp;
                    send_and_read(&mut tcp, &request_bytes).await
                }
            }
        })
        .await
        .context("upstream request timed out")??;

        Ok(build_response_from_raw(raw))
    }
}

/// Overall deadline for a single upstream request/response exchange.
const UPSTREAM_TIMEOUT: Duration = Duration::from_secs(30);

/// Build the shared rustls client config used for TLS to origin servers.
/// Uses the bundled Mozilla root set (`webpki-roots`) and speaks HTTP/1.1.
fn build_upstream_tls() -> Arc<rustls::ClientConfig> {
    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let mut cfg = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .expect("rustls default protocol versions")
    .with_root_certificates(roots)
    .with_no_client_auth();
    cfg.alpn_protocols = vec![b"http/1.1".to_vec()];
    Arc::new(cfg)
}

/// A parsed upstream response, body already de-chunked and decompressed.
struct RawUpstream {
    status_code: u16,
    status_text: Option<String>,
    headers: Vec<HeaderPair>,
    body: Vec<u8>,
}

/// Serialize the (possibly-rewritten) request to origin-form HTTP/1.1 bytes.
///
/// We normalize a few things for a clean re-send: a canonical `Host`, a fresh
/// `Content-Length` matching the current body, `Accept-Encoding: identity` (so
/// the origin returns bytes the rule engine can read directly), and
/// `Connection: close` (so we can read the response to EOF). Hop-by-hop headers
/// are dropped.
fn build_upstream_request(req: &HttpRequest) -> Vec<u8> {
    let body = req.body.as_ref().and_then(decode_body_bytes);
    let target = if req.path.is_empty() { "/" } else { req.path.as_str() };
    let host_hdr = authority(&req.host, req.port, req.scheme);

    let mut head = format!("{} {} HTTP/1.1\r\n", req.method, target);
    let mut wrote_host = false;
    for h in &req.headers {
        let name = h.name.to_ascii_lowercase();
        if is_hop_by_hop(&name) || name == "content-length" || name == "accept-encoding" {
            continue;
        }
        if name == "host" {
            head.push_str(&format!("Host: {host_hdr}\r\n"));
            wrote_host = true;
            continue;
        }
        head.push_str(&format!("{}: {}\r\n", h.name, h.value));
    }
    if !wrote_host {
        head.push_str(&format!("Host: {host_hdr}\r\n"));
    }
    head.push_str("Accept-Encoding: identity\r\n");
    if let Some(b) = &body {
        head.push_str(&format!("Content-Length: {}\r\n", b.len()));
    }
    head.push_str("Connection: close\r\n\r\n");

    let mut bytes = head.into_bytes();
    if let Some(b) = body {
        bytes.extend_from_slice(&b);
    }
    bytes
}

/// Write the request, then read the whole response until the origin closes the
/// connection (we requested `Connection: close`), and parse it.
async fn send_and_read<S>(stream: &mut S, request: &[u8]) -> Result<RawUpstream>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    stream.write_all(request).await.context("writing upstream request")?;
    stream.flush().await.context("flushing upstream request")?;
    let mut buf = Vec::with_capacity(8 * 1024);
    match stream.read_to_end(&mut buf).await {
        Ok(_) => {}
        // Many origins (and rustls, when the peer omits a TLS close_notify) end
        // the stream with a "dirty" EOF *after* the full response has arrived.
        // If we captured any bytes, treat it as end-of-response rather than a
        // failure; only a truly empty read is a real error.
        Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof && !buf.is_empty() => {
            debug!("tolerating unclean EOF after {} bytes", buf.len());
        }
        Err(e) => return Err(e).context("reading upstream response"),
    }
    parse_upstream_response(&buf)
}

/// Parse a raw HTTP/1.1 response buffer into status + headers + decoded body.
fn parse_upstream_response(buf: &[u8]) -> Result<RawUpstream> {
    let sep = find_subsequence(buf, b"\r\n\r\n").context("no header terminator in upstream response")?;
    let head = String::from_utf8_lossy(&buf[..sep]);
    let mut body = buf[sep + 4..].to_vec();

    let mut lines = head.split("\r\n");
    let status_line = lines.next().context("empty upstream response")?;
    let mut parts = status_line.splitn(3, ' ');
    let _version = parts.next();
    let status_code: u16 = parts
        .next()
        .and_then(|c| c.trim().parse().ok())
        .context("missing/invalid status code in upstream response")?;
    let status_text = parts.next().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());

    let mut headers = Vec::new();
    for line in lines {
        if line.is_empty() {
            continue;
        }
        if let Some((name, value)) = line.split_once(':') {
            headers.push(HeaderPair::new(name.trim(), value.trim()));
        }
    }

    // Reassemble the body: de-chunk, or honor Content-Length, else keep as-is.
    let chunked = header_value(&headers, "transfer-encoding")
        .map(|v| v.to_ascii_lowercase().contains("chunked"))
        .unwrap_or(false);
    if chunked {
        body = dechunk(&body).unwrap_or(body);
    } else if let Some(cl) = header_value(&headers, "content-length").and_then(|v| v.trim().parse::<usize>().ok()) {
        if body.len() > cl {
            body.truncate(cl);
        }
    }

    // Decompress so the response-phase rules (which treat bodies as identity)
    // can read and rewrite the real payload.
    if let Some(enc) = header_value(&headers, "content-encoding").map(str::to_ascii_lowercase) {
        if let Some(decoded) = decode_content_encoding(&body, &enc) {
            body = decoded;
            headers.retain(|h| !h.name.eq_ignore_ascii_case("content-encoding"));
        }
    }

    // Drop hop-by-hop + length/encoding framing headers; `write_response`
    // re-derives a correct Content-Length for the (possibly rewritten) body.
    headers.retain(|h| {
        let n = h.name.to_ascii_lowercase();
        !(is_hop_by_hop(&n) || n == "content-length")
    });

    Ok(RawUpstream { status_code, status_text, headers, body })
}

fn build_response_from_raw(raw: RawUpstream) -> HttpResponse {
    let content_type = header_value(&raw.headers, "content-type").map(str::to_string);
    HttpResponse {
        status_code: raw.status_code,
        status_text: raw.status_text,
        headers: raw.headers,
        body: Some(inline_body(&raw.body, content_type.as_deref())),
    }
}

/// Decode an inline (base64) body back to raw bytes.
fn decode_body_bytes(body: &BodyRef) -> Option<Vec<u8>> {
    use base64::Engine as _;
    let inline = body.inline.as_ref()?;
    base64::engine::general_purpose::STANDARD.decode(inline).ok()
}

/// Headers that describe a single hop and must not be forwarded across the proxy.
fn is_hop_by_hop(name_lower: &str) -> bool {
    matches!(
        name_lower,
        "connection"
            | "proxy-connection"
            | "keep-alive"
            | "transfer-encoding"
            | "te"
            | "trailer"
            | "upgrade"
            | "proxy-authenticate"
            | "proxy-authorization"
    )
}

/// Decode a `Content-Encoding` body. Returns `None` for identity/unknown codings
/// (leave the bytes untouched).
fn decode_content_encoding(data: &[u8], encoding: &str) -> Option<Vec<u8>> {
    use std::io::Read;
    let mut out = Vec::new();
    match encoding.trim() {
        "gzip" | "x-gzip" => flate2::read::GzDecoder::new(data).read_to_end(&mut out).ok().map(|_| out),
        "br" => brotli::Decompressor::new(data, 4096).read_to_end(&mut out).ok().map(|_| out),
        "deflate" => {
            // Prefer zlib-wrapped; fall back to raw deflate.
            if flate2::read::ZlibDecoder::new(data).read_to_end(&mut out).is_ok() {
                Some(out)
            } else {
                let mut raw = Vec::new();
                flate2::read::DeflateDecoder::new(data).read_to_end(&mut raw).ok().map(|_| raw)
            }
        }
        _ => None,
    }
}

/// Decode an HTTP/1.1 chunked transfer body into the raw payload.
fn dechunk(data: &[u8]) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    let mut i = 0usize;
    loop {
        let rel = find_subsequence(&data[i..], b"\r\n").context("malformed chunk: no size line")?;
        let line_end = i + rel;
        let size_line = String::from_utf8_lossy(&data[i..line_end]);
        let size_hex = size_line.trim().split(';').next().unwrap_or("").trim();
        let size = usize::from_str_radix(size_hex, 16).context("malformed chunk size")?;
        i = line_end + 2;
        if size == 0 {
            break;
        }
        if i + size > data.len() {
            anyhow::bail!("truncated chunk body");
        }
        out.extend_from_slice(&data[i..i + size]);
        i += size;
        if data[i..].starts_with(b"\r\n") {
            i += 2;
        }
    }
    Ok(out)
}

/// Find the first index of `needle` in `haystack` (naive; needles are tiny).
fn find_subsequence(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

// ===========================================================================
// Breakpoint edit application
// ===========================================================================

fn apply_breakpoint_edit(flow: &mut Flow, edit: &BreakpointEdit) {
    match edit.phase {
        RulePhase::Request => {
            if let Some(m) = &edit.method {
                flow.request.method = m.clone();
            }
            if let Some(u) = &edit.url {
                flow.request.url = u.clone();
            }
            if let Some(h) = &edit.request_headers {
                flow.request.headers = h.clone();
            }
            if let Some(b) = &edit.request_body {
                flow.request.body = Some(inline_body(b.as_bytes(), header_value(&flow.request.headers, "content-type")));
            }
        }
        RulePhase::Response => {
            let resp = flow.response.get_or_insert(HttpResponse {
                status_code: 200,
                status_text: None,
                headers: vec![],
                body: None,
            });
            if let Some(s) = edit.status_code {
                resp.status_code = s;
            }
            if let Some(h) = &edit.response_headers {
                resp.headers = h.clone();
            }
            if let Some(b) = &edit.response_body {
                let ct = resp.header("content-type").map(str::to_string);
                resp.body = Some(inline_body(b.as_bytes(), ct.as_deref()));
            }
        }
    }
}

// ===========================================================================
// Minimal HTTP/1.1 read/write (dependency-light; a production build drives the
// `hyper` server/client codecs instead of hand-rolling these).
// ===========================================================================

struct RequestHead {
    method: String,
    target: String,
    #[allow(dead_code)]
    version: String,
    headers: Vec<HeaderPair>,
}

/// Read bytes until the CRLFCRLF that ends the request head, then parse it.
async fn read_request_head<R: AsyncRead + Unpin>(reader: &mut R) -> Result<RequestHead> {
    let mut buf = Vec::with_capacity(1024);
    let mut byte = [0u8; 1];
    loop {
        let n = reader.read(&mut byte).await?;
        if n == 0 {
            anyhow::bail!("client closed before request head completed");
        }
        buf.push(byte[0]);
        if buf.ends_with(b"\r\n\r\n") {
            break;
        }
        if buf.len() > 64 * 1024 {
            anyhow::bail!("request head too large");
        }
    }
    parse_head(&buf)
}

fn parse_head(bytes: &[u8]) -> Result<RequestHead> {
    let text = String::from_utf8_lossy(bytes);
    let mut lines = text.split("\r\n");
    let request_line = lines.next().context("missing request line")?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next().context("missing method")?.to_string();
    let target = parts.next().context("missing target")?.to_string();
    let version = parts.next().unwrap_or("HTTP/1.1").to_string();

    let mut headers = Vec::new();
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            headers.push(HeaderPair::new(name.trim(), value.trim()));
        }
    }
    Ok(RequestHead { method, target, version, headers })
}

/// Read exactly Content-Length bytes of body, if present.
async fn read_body<R: AsyncRead + Unpin>(reader: &mut R, headers: &[HeaderPair]) -> Result<Option<Vec<u8>>> {
    let len = header_value(headers, "content-length").and_then(|v| v.trim().parse::<usize>().ok());
    match len {
        Some(0) | None => Ok(None),
        Some(n) => {
            let mut body = vec![0u8; n.min(16 * 1024 * 1024)];
            reader.read_exact(&mut body).await?;
            Ok(Some(body))
        }
    }
}

/// Serialize + write an `HttpResponse` back to the client as HTTP/1.1.
async fn write_response<W: AsyncWrite + Unpin>(writer: &mut W, resp: &HttpResponse) -> Result<()> {
    let reason = resp.status_text.clone().unwrap_or_else(|| default_reason(resp.status_code).to_string());
    let body_bytes = resp
        .body
        .as_ref()
        .and_then(|b| b.inline.as_ref())
        .map(|inline| {
            use base64::Engine as _;
            base64::engine::general_purpose::STANDARD.decode(inline).unwrap_or_default()
        })
        .unwrap_or_default();

    let mut head = format!("HTTP/1.1 {} {}\r\n", resp.status_code, reason);
    let mut wrote_len = false;
    for h in &resp.headers {
        if h.name.eq_ignore_ascii_case("content-length") {
            wrote_len = true;
        }
        // strip hop-by-hop headers that don't survive re-framing
        if h.name.eq_ignore_ascii_case("transfer-encoding") || h.name.eq_ignore_ascii_case("connection") {
            continue;
        }
        head.push_str(&format!("{}: {}\r\n", h.name, h.value));
    }
    if !wrote_len {
        head.push_str(&format!("content-length: {}\r\n", body_bytes.len()));
    }
    head.push_str("connection: close\r\n\r\n");

    writer.write_all(head.as_bytes()).await?;
    if !body_bytes.is_empty() {
        writer.write_all(&body_bytes).await?;
    }
    writer.flush().await?;
    Ok(())
}

// ===========================================================================
// Helpers
// ===========================================================================

fn inline_body(bytes: &[u8], mime: Option<&str>) -> BodyRef {
    use base64::Engine as _;
    use sha2::{Digest, Sha256};
    let sha = hex(&Sha256::digest(bytes));
    BodyRef {
        size: bytes.len() as u64,
        mime_type: mime.map(str::to_string),
        encoding: Some(BodyEncoding::Identity),
        inline: Some(base64::engine::general_purpose::STANDARD.encode(bytes)),
        blob_id: None,
        sha256: Some(sha),
        truncated: Some(false),
    }
}

fn hex(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

fn header_value<'a>(headers: &'a [HeaderPair], name: &str) -> Option<&'a str> {
    headers.iter().find(|h| h.name.eq_ignore_ascii_case(name)).map(|h| h.value.as_str())
}

fn split_host_port(target: &str, default_port: u16) -> (String, u16) {
    match target.rsplit_once(':') {
        Some((h, p)) if p.chars().all(|c| c.is_ascii_digit()) => (h.to_string(), p.parse().unwrap_or(default_port)),
        _ => (target.to_string(), default_port),
    }
}

/// Parse an absolute-form target `http://host:port/path` into (host, port, path).
fn parse_absolute_target(target: &str) -> (String, u16, String) {
    let rest = target.strip_prefix("http://").or_else(|| target.strip_prefix("https://")).unwrap_or(target);
    let (authority, path) = match rest.find('/') {
        Some(i) => (&rest[..i], rest[i..].to_string()),
        None => (rest, "/".to_string()),
    };
    let (host, port) = split_host_port(authority, 80);
    (host, port, path)
}

/// Extract just the path+query from a target that may be absolute or origin-form.
fn path_of(target: &str) -> String {
    if target.starts_with("http://") || target.starts_with("https://") {
        parse_absolute_target(target).2
    } else {
        target.to_string()
    }
}

fn authority(host: &str, port: u16, scheme: Scheme) -> String {
    if port == scheme.default_port() {
        host.to_string()
    } else {
        format!("{host}:{port}")
    }
}

fn stub_tls_info(host: &str) -> TlsInfo {
    TlsInfo {
        version: Some("TLSv1.3".into()),
        cipher: Some("TLS_AES_128_GCM_SHA256".into()),
        sni: Some(host.to_string()),
        alpn: Some("http/1.1".into()),
        cert_subject: Some(format!("CN={host}")),
        cert_issuer: Some("CN=Netlens Local Root CA".into()),
        ..Default::default()
    }
}

fn redirect_response(to_url: &str, mode: RedirectMode) -> HttpResponse {
    let code = match mode {
        RedirectMode::Internal | RedirectMode::Temporary307 => 307,
        RedirectMode::Moved301 => 301,
        RedirectMode::Found302 => 302,
    };
    HttpResponse {
        status_code: code,
        status_text: Some(default_reason(code).to_string()),
        headers: vec![HeaderPair::new("location", to_url), HeaderPair::new("content-length", "0")],
        body: None,
    }
}

fn bad_gateway() -> HttpResponse {
    let body = b"{\"error\":\"upstream unavailable\"}";
    HttpResponse {
        status_code: 502,
        status_text: Some("Bad Gateway".into()),
        headers: vec![HeaderPair::new("content-type", "application/json")],
        body: Some(inline_body(body, Some("application/json"))),
    }
}

fn default_reason(code: u16) -> &'static str {
    match code {
        200 => "OK",
        301 => "Moved Permanently",
        302 => "Found",
        307 => "Temporary Redirect",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        500 => "Internal Server Error",
        502 => "Bad Gateway",
        503 => "Service Unavailable",
        _ => "OK",
    }
}

/// Current UTC time as an ISO-8601 string. Uses `time` (already a dependency).
fn now_iso() -> String {
    time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_else(|_| "1970-01-01T00:00:00Z".to_string())
}
