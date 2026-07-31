//! Unit tests for the rule engine. These mirror the backend's
//! `rule-evaluation.service.spec.ts` so both engines stay in lockstep.

use super::*;
use crate::model::flow::*;
use crate::model::rules::*;

fn flow() -> Flow {
    Flow {
        id: "f1".into(),
        session_id: "s1".into(),
        seq: 1,
        protocol: Protocol::Http11,
        state: FlowState::Complete,
        client_ip: None,
        remote_ip: None,
        request: HttpRequest {
            method: "GET".into(),
            url: "https://api.example.com/v1/users?page=2".into(),
            scheme: Scheme::Https,
            host: "api.example.com".into(),
            port: 443,
            path: "/v1/users?page=2".into(),
            http_version: Protocol::Http11,
            headers: vec![HeaderPair::new("Authorization", "Bearer old-token")],
            body: None,
        },
        response: Some(HttpResponse {
            status_code: 200,
            status_text: None,
            headers: vec![HeaderPair::new("Content-Type", "application/json")],
            body: None,
        }),
        timing: TimingBreakdown { total: Some(120.0), ..Default::default() },
        tls: None,
        applied_rule_ids: vec![],
        mocked: false,
        error: None,
        started_at: "1970-01-01T00:00:00.000Z".into(),
        completed_at: None,
        favorite: None,
        tags: None,
        comment: None,
    }
}

fn rule(matcher: Matcher, actions: Vec<RuleAction>) -> Rule {
    Rule {
        id: "r1".into(),
        workspace_id: "w1".into(),
        name: "test".into(),
        enabled: true,
        priority: 100,
        matcher,
        actions,
        created_at: "2024-01-01T00:00:00.000Z".into(),
        updated_at: "2024-01-01T00:00:00.000Z".into(),
    }
}

fn clause(field: MatchField, op: MatchOp, value: &str) -> MatchClause {
    MatchClause { field, op, value: value.into(), key: None, negate: None, case_insensitive: None }
}

#[test]
fn matches_host_equals() {
    let f = flow();
    let m = Matcher { clauses: vec![clause(MatchField::Host, MatchOp::Equals, "api.example.com")] };
    assert!(matcher_matches(&m, &f));
}

#[test]
fn ands_clauses() {
    let f = flow();
    let m = Matcher {
        clauses: vec![
            clause(MatchField::Host, MatchOp::Equals, "api.example.com"),
            clause(MatchField::Method, MatchOp::Equals, "POST"),
        ],
    };
    assert!(!matcher_matches(&m, &f));
}

#[test]
fn regex_glob_contains_negate() {
    let f = flow();
    assert!(matcher_matches(&Matcher { clauses: vec![clause(MatchField::Path, MatchOp::Regex, r"/v\d+/users")] }, &f));
    assert!(matcher_matches(&Matcher { clauses: vec![clause(MatchField::Host, MatchOp::Glob, "*.example.com")] }, &f));
    assert!(matcher_matches(&Matcher { clauses: vec![clause(MatchField::Url, MatchOp::Contains, "page=2")] }, &f));
    let mut neg = clause(MatchField::Method, MatchOp::Equals, "POST");
    neg.negate = Some(true);
    assert!(matcher_matches(&Matcher { clauses: vec![neg] }, &f));
}

#[test]
fn case_insensitive() {
    let f = flow();
    let mut ci = clause(MatchField::Host, MatchOp::Equals, "API.EXAMPLE.COM");
    ci.case_insensitive = Some(true);
    assert!(matcher_matches(&Matcher { clauses: vec![ci] }, &f));
    assert!(!matcher_matches(&Matcher { clauses: vec![clause(MatchField::Host, MatchOp::Equals, "API.EXAMPLE.COM")] }, &f));
}

#[test]
fn numeric_status_compare() {
    let f = flow();
    assert!(matcher_matches(&Matcher { clauses: vec![clause(MatchField::StatusCode, MatchOp::Lt, "300")] }, &f));
    assert!(!matcher_matches(&Matcher { clauses: vec![clause(MatchField::StatusCode, MatchOp::Gt, "400")] }, &f));
}

#[tokio::test]
async fn rewrites_header_set() {
    let engine = RuleEngine::new();
    engine.sync_rules(vec![rule(
        Matcher { clauses: vec![clause(MatchField::Host, MatchOp::Equals, "api.example.com")] },
        vec![RuleAction::RewriteHeader { target: RewriteTarget::Request, name: "Authorization".into(), op: HeaderOp::Set, value: Some("Bearer NEW".into()) }],
    )]);
    let mut f = flow();
    let outcome = engine.evaluate_request(&mut f).await;
    assert_eq!(outcome, RuleOutcome::Continue);
    assert_eq!(f.request.header("authorization"), Some("Bearer NEW"));
    assert!(f.applied_rule_ids.contains(&"r1".to_string()));
}

#[tokio::test]
async fn rewrites_url_resyncs_host() {
    let engine = RuleEngine::new();
    engine.sync_rules(vec![rule(
        Matcher { clauses: vec![clause(MatchField::Host, MatchOp::Equals, "api.example.com")] },
        vec![RuleAction::RewriteUrl { pattern: r"api\.example\.com".into(), replacement: "staging.example.com".into() }],
    )]);
    let mut f = flow();
    engine.evaluate_request(&mut f).await;
    assert_eq!(f.request.host, "staging.example.com");
}

#[tokio::test]
async fn mock_short_circuits() {
    let engine = RuleEngine::new();
    engine.sync_rules(vec![rule(
        Matcher { clauses: vec![clause(MatchField::Path, MatchOp::StartsWith, "/v1/users")] },
        vec![RuleAction::MockResponse {
            status_code: 503, headers: None, body: Some("{\"error\":\"maintenance\"}".into()),
            body_blob_id: None, content_type: Some("application/json".into()), simulate_error: None, variants: None,
        }],
    )]);
    let mut f = flow();
    match engine.evaluate_request(&mut f).await {
        RuleOutcome::Mock(resp) => assert_eq!(resp.status_code, 503),
        other => panic!("expected mock, got {other:?}"),
    }
}

#[tokio::test]
async fn drop_and_breakpoint() {
    let engine = RuleEngine::new();
    engine.sync_rules(vec![rule(
        Matcher { clauses: vec![clause(MatchField::Host, MatchOp::Contains, "example")] },
        vec![RuleAction::Drop],
    )]);
    let mut f = flow();
    assert_eq!(engine.evaluate_request(&mut f).await, RuleOutcome::Drop);

    let engine2 = RuleEngine::new();
    engine2.sync_rules(vec![rule(
        Matcher { clauses: vec![clause(MatchField::Method, MatchOp::Equals, "GET")] },
        vec![RuleAction::Breakpoint { on: vec![RulePhase::Request] }],
    )]);
    let mut f2 = flow();
    assert_eq!(engine2.evaluate_request(&mut f2).await, RuleOutcome::Pause(RulePhase::Request));
}

#[tokio::test]
async fn priority_order() {
    let engine = RuleEngine::new();
    let mut low = rule(
        Matcher { clauses: vec![clause(MatchField::Host, MatchOp::Equals, "api.example.com")] },
        vec![RuleAction::RewriteHeader { target: RewriteTarget::Request, name: "X-Test".into(), op: HeaderOp::Set, value: Some("first".into()) }],
    );
    low.id = "low".into();
    low.priority = 10;
    let mut high = rule(
        Matcher { clauses: vec![clause(MatchField::Host, MatchOp::Equals, "api.example.com")] },
        vec![RuleAction::MockResponse { status_code: 418, headers: None, body: Some("teapot".into()), body_blob_id: None, content_type: None, simulate_error: None, variants: None }],
    );
    high.id = "high".into();
    high.priority = 20;
    engine.sync_rules(vec![high, low]);

    let mut f = flow();
    let outcome = engine.evaluate_request(&mut f).await;
    // low (priority 10) applies its header first, then high mocks
    assert_eq!(f.request.header("x-test"), Some("first"));
    assert!(matches!(outcome, RuleOutcome::Mock(_)));
}
