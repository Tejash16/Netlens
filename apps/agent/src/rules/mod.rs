//! Rule engine — the traffic-manipulation core (PRIORITY subsystem).
//!
//! The engine holds the workspace's [`Rule`] set (synced from the backend) and
//! evaluates every flow at two hook points:
//!
//! - [`RuleEngine::evaluate_request`] — after the client request is parsed,
//!   before it is sent upstream.
//! - [`RuleEngine::evaluate_response`] — after the upstream response arrives,
//!   before it is returned to the client.
//!
//! Rules are evaluated in `priority` order (ascending), then `created_at`.
//! Rewrites are cumulative; the first `mock`/`redirect`/`drop`/`breakpoint`
//! that fires short-circuits the rest of that phase.
//!
//! Both hooks take `&mut Flow`, mutate it in place (recording `applied_rule_ids`
//! and rewritten fields), and return a [`RuleOutcome`] describing what the proxy
//! should do next.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::RwLock;

use base64::Engine as _;
use rand::Rng;
use tracing::{debug, warn};

use crate::model::flow::{BodyEncoding, BodyRef, Flow, HeaderPair, HttpResponse};
use crate::model::rules::*;

/// What the proxy should do with a flow after a hook runs.
///
/// `Continue` means "proceed with the flow as mutated in place". The other
/// variants short-circuit the remaining rules for that phase.
#[derive(Debug, Clone, PartialEq)]
pub enum RuleOutcome {
    /// Continue with the (possibly mutated) flow.
    Continue,
    /// Short-circuit: serve this synthetic response without hitting the origin.
    Mock(HttpResponse),
    /// Redirect to another URL, either transparently or via a 3xx to the client.
    Redirect { to_url: String, mode: RedirectMode },
    /// Kill the flow (client sees a reset / no response).
    Drop,
    /// Pause at a breakpoint in this phase and await a UI edit.
    Pause(RulePhase),
}

/// Holds the synced rule set and evaluates flows against it.
pub struct RuleEngine {
    /// Synced from the backend via `rules.sync`. `RwLock` because syncs are rare
    /// and evaluations are frequent + concurrent.
    rules: RwLock<Vec<Rule>>,
    /// Global capture toggle driven by `agent.command` pause/resume. When
    /// paused the proxy still forwards traffic but the engine is a no-op.
    active: AtomicBool,
}

impl Default for RuleEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl RuleEngine {
    pub fn new() -> Self {
        Self {
            rules: RwLock::new(Vec::new()),
            active: AtomicBool::new(true),
        }
    }

    /// Replace the entire rule set (called on `rules.sync`). Rules are stored
    /// pre-sorted so evaluation is a straight scan.
    pub fn sync_rules(&self, mut rules: Vec<Rule>) {
        rules.sort_by(|a, b| {
            a.priority
                .cmp(&b.priority)
                .then_with(|| a.created_at.cmp(&b.created_at))
        });
        let count = rules.len();
        *self.rules.write().expect("rules lock poisoned") = rules;
        debug!(count, "rule set synced");
    }

    /// Number of currently-loaded rules (test/introspection helper).
    pub fn len(&self) -> usize {
        self.rules.read().expect("rules lock poisoned").len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub fn set_active(&self, active: bool) {
        self.active.store(active, Ordering::Relaxed);
    }

    pub fn is_active(&self) -> bool {
        self.active.load(Ordering::Relaxed)
    }

    /// Evaluate the request-phase rules.
    pub async fn evaluate_request(&self, flow: &mut Flow) -> RuleOutcome {
        self.evaluate(flow, RulePhase::Request).await
    }

    /// Evaluate the response-phase rules. Assumes `flow.response` is populated.
    pub async fn evaluate_response(&self, flow: &mut Flow) -> RuleOutcome {
        self.evaluate(flow, RulePhase::Response).await
    }

    /// Core evaluation loop shared by both phases.
    async fn evaluate(&self, flow: &mut Flow, phase: RulePhase) -> RuleOutcome {
        if !self.is_active() {
            return RuleOutcome::Continue;
        }

        // Snapshot the matching rules, then drop the lock before applying
        // actions — action application may await (delay) and must not hold the
        // lock. Cloning is cheap relative to the network I/O it gates.
        let snapshot: Vec<Rule> = {
            let guard = self.rules.read().expect("rules lock poisoned");
            guard
                .iter()
                .filter(|r| r.enabled && matcher_matches(&r.matcher, flow))
                .cloned()
                .collect()
        };

        for rule in &snapshot {
            let mut touched = false;
            for action in &rule.actions {
                match self.apply_action(action, flow, phase).await {
                    ActionResult::NotApplicable => {}
                    ActionResult::Applied => touched = true,
                    ActionResult::ShortCircuit(outcome) => {
                        record_applied(flow, &rule.id);
                        return outcome;
                    }
                }
            }
            if touched {
                record_applied(flow, &rule.id);
            }
        }

        RuleOutcome::Continue
    }

    /// Apply one action in the given phase.
    async fn apply_action(
        &self,
        action: &RuleAction,
        flow: &mut Flow,
        phase: RulePhase,
    ) -> ActionResult {
        match action {
            // ---- request-phase rewrites --------------------------------
            RuleAction::RewriteUrl {
                pattern,
                replacement,
            } if phase == RulePhase::Request => rewrite_url(flow, pattern, replacement),

            RuleAction::RewriteQueryParam { name, op, value } if phase == RulePhase::Request => {
                rewrite_query_param(flow, name, *op, value.as_deref())
            }

            // ---- header rewrites (either side) -------------------------
            RuleAction::RewriteHeader {
                target,
                name,
                op,
                value,
            } if target_matches_phase(*target, phase) => {
                rewrite_header(flow, *target, name, *op, value.as_deref())
            }

            // ---- body rewrites (either side) ---------------------------
            RuleAction::RewriteBody {
                target,
                mode,
                pattern,
                replacement,
                json_patch,
            } if target_matches_phase(*target, phase) => rewrite_body(
                flow,
                *target,
                *mode,
                pattern.as_deref(),
                replacement.as_deref(),
                json_patch.as_ref(),
            ),

            // ---- cookie rewrites (either side) -------------------------
            RuleAction::RewriteCookie {
                target,
                name,
                op,
                value,
                ..
            } if target_matches_phase(*target, phase) => {
                rewrite_cookie(flow, *target, name, *op, value.as_deref())
            }

            // ---- short-circuiting request actions ----------------------
            RuleAction::Redirect { to_url, mode } if phase == RulePhase::Request => {
                let resolved = expand_redirect_target(flow, to_url);
                ActionResult::ShortCircuit(RuleOutcome::Redirect {
                    to_url: resolved,
                    mode: *mode,
                })
            }

            RuleAction::MockResponse {
                status_code,
                headers,
                body,
                content_type,
                simulate_error,
                variants,
                ..
            } if phase == RulePhase::Request => {
                if let Some(err) = simulate_error {
                    // Simulated transport failures produce no response. For a
                    // timeout we stall first so the client experiences the wait.
                    flow.error = Some(crate::model::flow::FlowError {
                        code: format!("{err:?}"),
                        message: "simulated transport error".into(),
                    });
                    if matches!(err, SimulatedError::Timeout) {
                        tokio::time::sleep(std::time::Duration::from_secs(30)).await;
                    }
                    return ActionResult::ShortCircuit(RuleOutcome::Drop);
                }
                let response = build_mock_response(
                    flow,
                    *status_code,
                    headers.as_deref(),
                    body.as_deref(),
                    content_type.as_deref(),
                    variants.as_deref(),
                );
                ActionResult::ShortCircuit(RuleOutcome::Mock(response))
            }

            // ---- phase-agnostic actions --------------------------------
            RuleAction::Delay { ms, jitter_ms } => {
                let extra = jitter_ms
                    .filter(|j| *j > 0)
                    .map(|j| rand::thread_rng().gen_range(0..=j))
                    .unwrap_or(0);
                tokio::time::sleep(std::time::Duration::from_millis(ms + extra)).await;
                ActionResult::Applied
            }

            RuleAction::Drop => ActionResult::ShortCircuit(RuleOutcome::Drop),

            RuleAction::Breakpoint { on } if on.contains(&phase) => {
                ActionResult::ShortCircuit(RuleOutcome::Pause(phase))
            }

            // wrong phase / not applicable
            _ => ActionResult::NotApplicable,
        }
    }
}

/// Result of applying a single action.
enum ActionResult {
    /// Action doesn't apply in this phase / to this flow.
    NotApplicable,
    /// Action mutated the flow; keep evaluating.
    Applied,
    /// Action ends this phase with the given outcome.
    ShortCircuit(RuleOutcome),
}

fn target_matches_phase(target: RewriteTarget, phase: RulePhase) -> bool {
    matches!(
        (target, phase),
        (RewriteTarget::Request, RulePhase::Request) | (RewriteTarget::Response, RulePhase::Response)
    )
}

fn record_applied(flow: &mut Flow, rule_id: &str) {
    if !flow.applied_rule_ids.iter().any(|id| id == rule_id) {
        flow.applied_rule_ids.push(rule_id.to_string());
    }
}

// ===========================================================================
// Matching
// ===========================================================================

/// AND across all clauses. An empty matcher matches everything.
pub fn matcher_matches(matcher: &Matcher, flow: &Flow) -> bool {
    matcher.clauses.iter().all(|c| clause_matches(c, flow))
}

fn clause_matches(clause: &MatchClause, flow: &Flow) -> bool {
    let extracted = extract_field(clause, flow);
    let mut result = match clause.op {
        MatchOp::Gt | MatchOp::Lt => numeric_compare(extracted.as_deref(), &clause.value, clause.op),
        MatchOp::Regex => regex_match(extracted.as_deref(), &clause.value, ci(clause)),
        MatchOp::Glob => glob_match(extracted.as_deref(), &clause.value),
        _ => string_compare(extracted.as_deref(), &clause.value, clause.op, ci(clause)),
    };
    if clause.negate.unwrap_or(false) {
        result = !result;
    }
    result
}

fn ci(clause: &MatchClause) -> bool {
    clause.case_insensitive.unwrap_or(false)
}

/// Pull the string the clause's `field` refers to out of the flow.
fn extract_field(clause: &MatchClause, flow: &Flow) -> Option<String> {
    match clause.field {
        MatchField::Url => Some(flow.request.url.clone()),
        MatchField::Host => Some(flow.request.host.clone()),
        MatchField::Path => Some(flow.request.path.clone()),
        MatchField::Method => Some(flow.request.method.clone()),
        MatchField::Scheme => Some(flow.request.scheme.as_str().to_string()),
        MatchField::Protocol => serde_json::to_value(flow.protocol)
            .ok()
            .and_then(|v| v.as_str().map(|s| s.to_string())),
        MatchField::StatusCode => flow.response.as_ref().map(|r| r.status_code.to_string()),
        MatchField::RequestHeader => clause
            .key
            .as_deref()
            .and_then(|k| flow.request.header(k))
            .map(|s| s.to_string()),
        MatchField::ResponseHeader => clause.key.as_deref().and_then(|k| {
            flow.response
                .as_ref()
                .and_then(|r| r.header(k))
                .map(|s| s.to_string())
        }),
        MatchField::QueryParam => clause
            .key
            .as_deref()
            .and_then(|k| query_param(&flow.request.url, k)),
        MatchField::RequestBody => flow.request.body.as_ref().and_then(decoded_body_text),
        MatchField::ResponseBody => flow
            .response
            .as_ref()
            .and_then(|r| r.body.as_ref())
            .and_then(decoded_body_text),
        MatchField::ContentType => flow
            .response
            .as_ref()
            .and_then(|r| r.header("content-type"))
            .or_else(|| flow.request.header("content-type"))
            .map(|s| s.to_string()),
    }
}

fn string_compare(actual: Option<&str>, expected: &str, op: MatchOp, ci: bool) -> bool {
    let Some(actual) = actual else { return false };
    let (a, e) = if ci {
        (actual.to_lowercase(), expected.to_lowercase())
    } else {
        (actual.to_string(), expected.to_string())
    };
    match op {
        MatchOp::Equals => a == e,
        MatchOp::Contains => a.contains(&e),
        MatchOp::StartsWith => a.starts_with(&e),
        MatchOp::EndsWith => a.ends_with(&e),
        _ => false,
    }
}

fn numeric_compare(actual: Option<&str>, expected: &str, op: MatchOp) -> bool {
    let (Some(a), Ok(e)) = (actual.and_then(|s| s.trim().parse::<f64>().ok()), expected.parse::<f64>())
    else {
        return false;
    };
    match op {
        MatchOp::Gt => a > e,
        MatchOp::Lt => a < e,
        _ => false,
    }
}

fn regex_match(actual: Option<&str>, pattern: &str, ci: bool) -> bool {
    let Some(actual) = actual else { return false };
    // Scaffold: production caches compiled regexes keyed by rule id.
    match regex::RegexBuilder::new(pattern).case_insensitive(ci).build() {
        Ok(re) => re.is_match(actual),
        Err(e) => {
            warn!(pattern, error = %e, "invalid regex in match clause");
            false
        }
    }
}

fn glob_match(actual: Option<&str>, pattern: &str) -> bool {
    let Some(actual) = actual else { return false };
    match globset::Glob::new(pattern) {
        Ok(g) => g.compile_matcher().is_match(actual),
        Err(e) => {
            warn!(pattern, error = %e, "invalid glob in match clause");
            false
        }
    }
}

// ===========================================================================
// Action application helpers
// ===========================================================================

fn rewrite_url(flow: &mut Flow, pattern: &str, replacement: &str) -> ActionResult {
    let re = match regex::Regex::new(pattern) {
        Ok(re) => re,
        Err(e) => {
            warn!(pattern, error = %e, "invalid rewriteUrl regex");
            return ActionResult::NotApplicable;
        }
    };
    let new_url = re.replace_all(&flow.request.url, replacement).into_owned();
    if new_url == flow.request.url {
        return ActionResult::NotApplicable;
    }
    apply_new_url(flow, &new_url);
    ActionResult::Applied
}

/// Reparse a rewritten URL back into the request's structured fields.
fn apply_new_url(flow: &mut Flow, new_url: &str) {
    flow.request.url = new_url.to_string();
    if let Some(parts) = parse_url(new_url) {
        flow.request.scheme = parts.scheme;
        flow.request.host = parts.host;
        flow.request.port = parts.port;
        flow.request.path = parts.path;
    }
}

fn rewrite_query_param(
    flow: &mut Flow,
    name: &str,
    op: QueryOp,
    value: Option<&str>,
) -> ActionResult {
    let (base, query) = split_query(&flow.request.url);
    let mut pairs: Vec<(String, String)> = parse_query_pairs(query);
    match op {
        QueryOp::Remove => pairs.retain(|(k, _)| k != name),
        QueryOp::Set => {
            let v = value.unwrap_or("").to_string();
            if let Some(entry) = pairs.iter_mut().find(|(k, _)| k == name) {
                entry.1 = v;
            } else {
                pairs.push((name.to_string(), v));
            }
        }
    }
    let rebuilt = rebuild_url_with_query(base, &pairs);
    apply_new_url(flow, &rebuilt);
    ActionResult::Applied
}

fn rewrite_header(
    flow: &mut Flow,
    target: RewriteTarget,
    name: &str,
    op: HeaderOp,
    value: Option<&str>,
) -> ActionResult {
    let headers = match target {
        RewriteTarget::Request => &mut flow.request.headers,
        RewriteTarget::Response => match flow.response.as_mut() {
            Some(r) => &mut r.headers,
            None => return ActionResult::NotApplicable,
        },
    };
    match op {
        HeaderOp::Remove => {
            let before = headers.len();
            headers.retain(|h| !h.name.eq_ignore_ascii_case(name));
            if headers.len() == before {
                return ActionResult::NotApplicable;
            }
        }
        HeaderOp::Set => {
            let v = value.unwrap_or("").to_string();
            headers.retain(|h| !h.name.eq_ignore_ascii_case(name));
            headers.push(HeaderPair::new(name, v));
        }
        HeaderOp::Append => {
            headers.push(HeaderPair::new(name, value.unwrap_or("")));
        }
    }
    ActionResult::Applied
}

fn rewrite_body(
    flow: &mut Flow,
    target: RewriteTarget,
    mode: BodyRewriteMode,
    pattern: Option<&str>,
    replacement: Option<&str>,
    json_patch: Option<&serde_json::Value>,
) -> ActionResult {
    let current = current_body_text(flow, target);
    let new_text = match mode {
        BodyRewriteMode::Set => replacement.unwrap_or("").to_string(),
        BodyRewriteMode::Replace => {
            let (Some(pat), Some(rep)) = (pattern, replacement) else {
                return ActionResult::NotApplicable;
            };
            let re = match regex::Regex::new(pat) {
                Ok(re) => re,
                Err(e) => {
                    warn!(pattern = pat, error = %e, "invalid rewriteBody regex");
                    return ActionResult::NotApplicable;
                }
            };
            let src = current.unwrap_or_default();
            re.replace_all(&src, rep).into_owned()
        }
        BodyRewriteMode::JsonPatch => {
            // Stub: apply RFC-6902 ops. A production build wires in a
            // json-patch crate; here we no-op unless the doc parses.
            let _ = json_patch;
            match current {
                Some(t) => t,
                None => return ActionResult::NotApplicable,
            }
        }
    };
    set_body_text(flow, target, &new_text);
    ActionResult::Applied
}

fn rewrite_cookie(
    flow: &mut Flow,
    target: RewriteTarget,
    name: &str,
    op: CookieOp,
    value: Option<&str>,
) -> ActionResult {
    // Simplified: request cookies live in a single `Cookie` header; response
    // cookies use one `Set-Cookie` header per cookie.
    match target {
        RewriteTarget::Request => {
            let header = flow.request.header("cookie").unwrap_or("").to_string();
            let mut jar: Vec<(String, String)> = parse_cookie_header(&header);
            match op {
                CookieOp::Remove => jar.retain(|(k, _)| k != name),
                CookieOp::Set => {
                    let v = value.unwrap_or("").to_string();
                    if let Some(e) = jar.iter_mut().find(|(k, _)| k == name) {
                        e.1 = v;
                    } else {
                        jar.push((name.to_string(), v));
                    }
                }
            }
            let rebuilt = jar
                .iter()
                .map(|(k, v)| format!("{k}={v}"))
                .collect::<Vec<_>>()
                .join("; ");
            rewrite_header(flow, target, "cookie", HeaderOp::Set, Some(&rebuilt))
        }
        RewriteTarget::Response => match op {
            CookieOp::Remove => {
                if let Some(resp) = flow.response.as_mut() {
                    resp.headers.retain(|h| {
                        !(h.name.eq_ignore_ascii_case("set-cookie")
                            && h.value.split('=').next().map(str::trim) == Some(name))
                    });
                }
                ActionResult::Applied
            }
            CookieOp::Set => {
                let v = value.unwrap_or("");
                rewrite_header(flow, target, "set-cookie", HeaderOp::Append, Some(&format!("{name}={v}")))
            }
        },
    }
}

/// Build the synthetic response for a `mockResponse` action, honoring variants.
fn build_mock_response(
    flow: &Flow,
    status_code: u16,
    headers: Option<&[HeaderPair]>,
    body: Option<&str>,
    content_type: Option<&str>,
    variants: Option<&[MockVariant]>,
) -> HttpResponse {
    // A variant, when present, overrides the top-level status/headers/body.
    let (status, hdrs, body_text) = match variants.and_then(|v| select_variant(v, flow)) {
        Some(v) => (
            v.status_code,
            v.headers.clone().unwrap_or_default(),
            v.body.clone().unwrap_or_default(),
        ),
        None => (
            status_code,
            headers.map(<[_]>::to_vec).unwrap_or_default(),
            body.unwrap_or("").to_string(),
        ),
    };

    let mut header_vec = hdrs;
    if let Some(ct) = content_type {
        if !header_vec.iter().any(|h| h.name.eq_ignore_ascii_case("content-type")) {
            header_vec.push(HeaderPair::new("content-type", ct));
        }
    }

    HttpResponse {
        status_code: status,
        status_text: None,
        headers: header_vec,
        body: Some(inline_body(body_text.as_bytes(), content_type)),
    }
}

/// Select a mock variant: conditional (`when`) matches win first-match; otherwise
/// weighted-random among the unconditional pool.
fn select_variant<'a>(variants: &'a [MockVariant], flow: &Flow) -> Option<&'a MockVariant> {
    for v in variants.iter().filter(|v| v.when.is_some()) {
        if matcher_matches(v.when.as_ref().unwrap(), flow) {
            return Some(v);
        }
    }
    let pool: Vec<&MockVariant> = variants.iter().filter(|v| v.when.is_none()).collect();
    if pool.is_empty() {
        return variants.first();
    }
    let total: f64 = pool.iter().map(|v| v.weight.unwrap_or(1.0)).sum();
    if total <= 0.0 {
        return pool.first().copied();
    }
    let mut pick = rand::thread_rng().gen_range(0.0..total);
    for v in &pool {
        let w = v.weight.unwrap_or(1.0);
        if pick < w {
            return Some(v);
        }
        pick -= w;
    }
    pool.last().copied()
}

fn expand_redirect_target(flow: &Flow, to_url: &str) -> String {
    // Scaffold: capture-group substitution ($1, $host) would be resolved here.
    to_url.replace("$host", &flow.request.host)
}

// ===========================================================================
// Body <-> BodyRef helpers (inline base64; identity encoding for scaffold)
// ===========================================================================

/// Decode the inline base64 body to UTF-8 text, if present + inlined.
/// Content-encoding decompression is stubbed (assumed identity for matching).
fn decoded_body_text(body: &BodyRef) -> Option<String> {
    let inline = body.inline.as_ref()?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(inline).ok()?;
    String::from_utf8(bytes).ok()
}

fn current_body_text(flow: &Flow, target: RewriteTarget) -> Option<String> {
    match target {
        RewriteTarget::Request => flow.request.body.as_ref().and_then(decoded_body_text),
        RewriteTarget::Response => flow
            .response
            .as_ref()
            .and_then(|r| r.body.as_ref())
            .and_then(decoded_body_text),
    }
}

fn set_body_text(flow: &mut Flow, target: RewriteTarget, text: &str) {
    let mime = match target {
        RewriteTarget::Request => flow.request.header("content-type").map(str::to_string),
        RewriteTarget::Response => flow
            .response
            .as_ref()
            .and_then(|r| r.header("content-type"))
            .map(str::to_string),
    };
    let body = inline_body(text.as_bytes(), mime.as_deref());
    match target {
        RewriteTarget::Request => flow.request.body = Some(body),
        RewriteTarget::Response => {
            if let Some(resp) = flow.response.as_mut() {
                resp.body = Some(body);
            }
        }
    }
}

/// Build an inline (base64) [`BodyRef`] from decoded bytes.
fn inline_body(bytes: &[u8], mime: Option<&str>) -> BodyRef {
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

// ===========================================================================
// Tiny URL / query / cookie parsing (dependency-light, good enough for the
// fields the engine touches; a production build would use the `url` crate).
// ===========================================================================

struct UrlParts {
    scheme: crate::model::flow::Scheme,
    host: String,
    port: u16,
    path: String,
}

fn parse_url(url: &str) -> Option<UrlParts> {
    use crate::model::flow::Scheme;
    let (scheme, rest) = if let Some(r) = url.strip_prefix("https://") {
        (Scheme::Https, r)
    } else if let Some(r) = url.strip_prefix("http://") {
        (Scheme::Http, r)
    } else {
        return None;
    };
    let (authority, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, "/"),
    };
    let authority = authority.split('@').next_back().unwrap_or(authority);
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) if p.chars().all(|c| c.is_ascii_digit()) => {
            (h.to_string(), p.parse().unwrap_or(scheme.default_port()))
        }
        _ => (authority.to_string(), scheme.default_port()),
    };
    Some(UrlParts {
        scheme,
        host,
        port,
        path: path.to_string(),
    })
}

fn split_query(url: &str) -> (&str, &str) {
    match url.split_once('?') {
        Some((base, q)) => (base, q),
        None => (url, ""),
    }
}

fn parse_query_pairs(query: &str) -> Vec<(String, String)> {
    if query.is_empty() {
        return Vec::new();
    }
    query
        .split('&')
        .filter(|s| !s.is_empty())
        .map(|kv| match kv.split_once('=') {
            Some((k, v)) => (k.to_string(), v.to_string()),
            None => (kv.to_string(), String::new()),
        })
        .collect()
}

fn query_param(url: &str, name: &str) -> Option<String> {
    let (_, query) = split_query(url);
    parse_query_pairs(query)
        .into_iter()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v)
}

fn rebuild_url_with_query(base: &str, pairs: &[(String, String)]) -> String {
    if pairs.is_empty() {
        return base.to_string();
    }
    let query = pairs
        .iter()
        .map(|(k, v)| if v.is_empty() { k.clone() } else { format!("{k}={v}") })
        .collect::<Vec<_>>()
        .join("&");
    format!("{base}?{query}")
}

fn parse_cookie_header(header: &str) -> Vec<(String, String)> {
    header
        .split(';')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|kv| match kv.split_once('=') {
            Some((k, v)) => (k.trim().to_string(), v.trim().to_string()),
            None => (kv.to_string(), String::new()),
        })
        .collect()
}

#[cfg(test)]
mod tests;
