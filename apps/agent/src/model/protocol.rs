//! Agent <-> backend wire envelope — mirror of `packages/shared/src/protocol.ts`.
//!
//! Both directions use a tagged-union envelope discriminated on the `t` field.
//! Because serde's internal tag values would otherwise have to be Rust
//! identifiers, each variant carries an explicit `#[serde(rename = "...")]`
//! with the exact dotted tag string from the TS contract.

use serde::{Deserialize, Serialize};

use super::flow::{Flow, WebSocketMessage};
use super::rules::{ArmedBreakpoint, BreakpointEdit, Rule, RulePhase};

/// Wire protocol version. Bump when the envelope shape changes incompatibly.
pub const WIRE_VERSION: u32 = 1;

/// Messages the agent pushes to the backend over the `/agent` socket.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "t")]
pub enum AgentToBackend {
    #[serde(rename = "agent.hello")]
    Hello {
        version: u32,
        #[serde(rename = "agentId")]
        agent_id: String,
        platform: String,
        #[serde(rename = "pairingToken")]
        pairing_token: String,
        /// detected LAN IPv4 for phone proxy setup (best-effort)
        #[serde(rename = "lanIp", skip_serializing_if = "Option::is_none")]
        lan_ip: Option<String>,
        /// the local proxy listen port the phone should point at
        #[serde(rename = "proxyPort")]
        proxy_port: u16,
    },
    #[serde(rename = "flow.start")]
    FlowStart { flow: Box<Flow> },
    #[serde(rename = "flow.update")]
    FlowUpdate {
        #[serde(rename = "flowId")]
        flow_id: String,
        /// partial flow — only the changed fields
        patch: serde_json::Value,
    },
    #[serde(rename = "flow.complete")]
    FlowComplete { flow: Box<Flow> },
    #[serde(rename = "ws.message")]
    WsMessage { message: WebSocketMessage },
    #[serde(rename = "breakpoint.hit")]
    BreakpointHit {
        #[serde(rename = "flowId")]
        flow_id: String,
        phase: RulePhase,
        flow: Box<Flow>,
    },
    #[serde(rename = "agent.stats")]
    Stats {
        captured: u64,
        #[serde(rename = "droppedBackpressure")]
        dropped_backpressure: u64,
        #[serde(rename = "memBytes")]
        mem_bytes: u64,
    },
    #[serde(rename = "agent.error")]
    Error { code: String, message: String },
}

/// Messages the backend sends back to the agent.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "t")]
pub enum BackendToAgent {
    #[serde(rename = "agent.welcome")]
    Welcome {
        #[serde(rename = "sessionId")]
        session_id: String,
        #[serde(rename = "heartbeatMs")]
        heartbeat_ms: u64,
    },
    #[serde(rename = "rules.sync")]
    RulesSync { rules: Vec<Rule> },
    #[serde(rename = "breakpoint.resume")]
    BreakpointResume { edit: BreakpointEdit },
    #[serde(rename = "breakpoint.config")]
    BreakpointConfig {
        enabled: bool,
        armed: Vec<ArmedBreakpoint>,
    },
    #[serde(rename = "agent.command")]
    Command { command: AgentCommand },
}

/// Out-of-band control commands from the backend.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AgentCommand {
    Pause,
    Resume,
    Clear,
    Shutdown,
}
