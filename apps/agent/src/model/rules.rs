//! Traffic-manipulation model — mirror of `packages/shared/src/rules.ts`.
//!
//! A [`Rule`] is a [`Matcher`] plus one or more [`RuleAction`]s. Rules are
//! authored in the backend, synced to the agent, and evaluated by
//! [`crate::rules::RuleEngine`] at the request and response hook points.

use serde::{Deserialize, Serialize};

/// Which hook point a rule/breakpoint applies to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RulePhase {
    Request,
    Response,
}

/// How a matcher clause compares against a flow field.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MatchOp {
    Equals,
    Contains,
    StartsWith,
    EndsWith,
    Regex,
    Glob,
    Gt,
    Lt,
}

/// Which piece of the flow a clause extracts and tests.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MatchField {
    Url,
    Host,
    Path,
    Method,
    Scheme,
    Protocol,
    StatusCode,
    /// requires `key`
    RequestHeader,
    /// requires `key`
    ResponseHeader,
    /// requires `key`
    QueryParam,
    RequestBody,
    ResponseBody,
    ContentType,
}

/// A single comparison. All clauses in a [`Matcher`] AND together.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchClause {
    pub field: MatchField,
    pub op: MatchOp,
    pub value: String,
    /// header/query name when `field` needs one
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub negate: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub case_insensitive: Option<bool>,
}

/// All clauses AND together; use multiple rules for OR semantics.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Matcher {
    pub clauses: Vec<MatchClause>,
}

/// Target side for rewrite actions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RewriteTarget {
    Request,
    Response,
}

/// Header mutation operation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HeaderOp {
    Set,
    Remove,
    Append,
}

/// Body rewrite mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BodyRewriteMode {
    /// regex find/replace
    Replace,
    /// overwrite the whole body
    Set,
    /// RFC 6902 ops
    JsonPatch,
}

/// Cookie mutation operation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CookieOp {
    Set,
    Remove,
}

/// Query-param mutation operation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum QueryOp {
    Set,
    Remove,
}

/// Redirect delivery mode: transparent internal refetch vs. a real 3xx.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum RedirectMode {
    /// agent fetches the new target transparently
    #[serde(rename = "internal")]
    Internal,
    #[serde(rename = "301")]
    Moved301,
    #[serde(rename = "302")]
    Found302,
    #[serde(rename = "307")]
    Temporary307,
}

/// A transport-level error to synthesize instead of a response.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SimulatedError {
    Timeout,
    ConnectionReset,
    DnsFailure,
}

/// One body option in a [`RuleAction::MockResponse`] with variants.
/// (No `Eq`: `weight` is an `f64`, which is only `PartialEq`.)
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MockVariant {
    /// weight for random selection
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weight: Option<f64>,
    /// conditional selection (first match wins)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub when: Option<Matcher>,
    pub status_code: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub headers: Option<Vec<super::flow::HeaderPair>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
}

/// A rule action. Tagged union on `type`, mirroring the TS discriminated union.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum RuleAction {
    /// regex applied to the full URL
    RewriteUrl {
        pattern: String,
        replacement: String,
    },
    RewriteHeader {
        target: RewriteTarget,
        name: String,
        op: HeaderOp,
        #[serde(skip_serializing_if = "Option::is_none")]
        value: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    RewriteBody {
        target: RewriteTarget,
        mode: BodyRewriteMode,
        #[serde(skip_serializing_if = "Option::is_none")]
        pattern: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        replacement: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        json_patch: Option<serde_json::Value>,
    },
    RewriteCookie {
        target: RewriteTarget,
        name: String,
        op: CookieOp,
        #[serde(skip_serializing_if = "Option::is_none")]
        value: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        attributes: Option<std::collections::BTreeMap<String, String>>,
    },
    RewriteQueryParam {
        name: String,
        op: QueryOp,
        #[serde(skip_serializing_if = "Option::is_none")]
        value: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Redirect {
        /// may reference capture groups from a rewriteUrl-style pattern
        to_url: String,
        mode: RedirectMode,
    },
    #[serde(rename_all = "camelCase")]
    MockResponse {
        status_code: u16,
        #[serde(skip_serializing_if = "Option::is_none")]
        headers: Option<Vec<super::flow::HeaderPair>>,
        #[serde(skip_serializing_if = "Option::is_none")]
        body: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        body_blob_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        content_type: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        simulate_error: Option<SimulatedError>,
        #[serde(skip_serializing_if = "Option::is_none")]
        variants: Option<Vec<MockVariant>>,
    },
    #[serde(rename_all = "camelCase")]
    Delay {
        ms: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        jitter_ms: Option<u64>,
    },
    Drop,
    Breakpoint {
        /// which phases to pause on
        on: Vec<RulePhase>,
    },
}

/// A matcher + actions, evaluated in `priority` order (lower runs first).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub enabled: bool,
    /// lower runs first
    pub priority: i32,
    pub matcher: Matcher,
    pub actions: Vec<RuleAction>,
    pub created_at: String,
    pub updated_at: String,
}

/// User-supplied edits applied when resuming a paused (breakpoint) flow.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BreakpointEdit {
    pub flow_id: String,
    pub phase: RulePhase,
    pub action: BreakpointAction,
    // ---- edited request (request-phase breakpoints) ----
    #[serde(skip_serializing_if = "Option::is_none")]
    pub method: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_headers: Option<Vec<super::flow::HeaderPair>>,
    /// utf-8 or base64 per content-type
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_body: Option<String>,
    // ---- edited response (response-phase breakpoints) ----
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status_code: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub response_headers: Option<Vec<super::flow::HeaderPair>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub response_body: Option<String>,
}

/// Whether a resumed breakpoint continues the flow or aborts it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BreakpointAction {
    Continue,
    Abort,
}

/// An ad-hoc breakpoint the user armed by clicking a request in the live list
/// ("break on this endpoint"). Matched by exact endpoint identity, only while
/// the master breakpoint switch is on. Mirror of `ArmedBreakpoint` in TS.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArmedBreakpoint {
    pub id: String,
    /// `None` = match any method
    #[serde(default)]
    pub method: Option<String>,
    pub host: String,
    pub path: String,
    pub on: Vec<RulePhase>,
}

impl ArmedBreakpoint {
    /// Does this armed breakpoint match the given endpoint in the given phase?
    pub fn matches(&self, method: &str, host: &str, path: &str, phase: RulePhase) -> bool {
        self.on.contains(&phase)
            && self
                .method
                .as_deref()
                .map(|m| m.eq_ignore_ascii_case(method))
                .unwrap_or(true)
            && self.host.eq_ignore_ascii_case(host)
            && self.path == path
    }
}
