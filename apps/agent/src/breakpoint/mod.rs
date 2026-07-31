//! Interactive breakpoint registry.
//!
//! When the [`crate::rules::RuleEngine`] returns [`crate::rules::RuleOutcome::Pause`],
//! the proxy freezes the flow and:
//!   1. registers it here, receiving a [`oneshot::Receiver`],
//!   2. emits `breakpoint.hit` to the UI over the uplink,
//!   3. awaits the receiver.
//!
//! When the UI responds, the backend relays `breakpoint.resume` down the uplink;
//! the uplink calls [`BreakpointRegistry::resolve`], which fulfils the oneshot
//! and unblocks the proxy task, which then applies the [`BreakpointEdit`].

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::RwLock;

use dashmap::DashMap;
use tokio::sync::oneshot;
use tracing::debug;

use crate::model::rules::{ArmedBreakpoint, BreakpointEdit, RulePhase};

/// Maps a paused flow id -> the channel that will deliver its resume edit.
#[derive(Default)]
pub struct BreakpointRegistry {
    pending: DashMap<String, oneshot::Sender<BreakpointEdit>>,
}

impl BreakpointRegistry {
    pub fn new() -> Self {
        Self { pending: DashMap::new() }
    }

    /// Register a paused flow and get back the receiver to await its edit.
    /// A previously-registered id for the same flow is replaced (its waiter
    /// will observe a dropped sender and should treat that as an abort).
    pub fn register(&self, flow_id: impl Into<String>) -> oneshot::Receiver<BreakpointEdit> {
        let (tx, rx) = oneshot::channel();
        let id = flow_id.into();
        debug!(flow = %id, "flow paused at breakpoint");
        self.pending.insert(id, tx);
        rx
    }

    /// Deliver the UI's edit to the paused flow. Returns `true` if a waiter was
    /// found and notified.
    pub fn resolve(&self, edit: BreakpointEdit) -> bool {
        match self.pending.remove(&edit.flow_id) {
            Some((_, tx)) => tx.send(edit).is_ok(),
            None => false,
        }
    }

    /// Drop a paused flow without resuming it (e.g. the client disconnected).
    pub fn cancel(&self, flow_id: &str) {
        self.pending.remove(flow_id);
    }

    /// Number of flows currently paused.
    pub fn pending_count(&self) -> usize {
        self.pending.len()
    }
}

/// User-armed ("click to break") breakpoints plus the master on/off switch.
///
/// Kept separate from the [`RuleEngine`](crate::rules::RuleEngine): rewrite
/// rules keep running regardless, and the master switch here gates ONLY these
/// interactive breakpoints. Both are pushed from the dashboard as a single
/// `breakpoint.config` frame (idempotent full-state replace), so a reconnecting
/// dashboard can resync by resending. Defaults to OFF with an empty set — a
/// fresh agent never holds traffic until the user opts in.
pub struct DynamicBreakpoints {
    enabled: AtomicBool,
    armed: RwLock<Vec<ArmedBreakpoint>>,
}

impl Default for DynamicBreakpoints {
    fn default() -> Self {
        Self::new()
    }
}

impl DynamicBreakpoints {
    pub fn new() -> Self {
        Self {
            enabled: AtomicBool::new(false),
            armed: RwLock::new(Vec::new()),
        }
    }

    /// Replace the whole config (master switch + armed set) in one shot.
    pub fn set_config(&self, enabled: bool, armed: Vec<ArmedBreakpoint>) {
        self.enabled.store(enabled, Ordering::Relaxed);
        *self.armed.write().expect("armed lock poisoned") = armed;
        debug!(enabled, "dynamic breakpoint config updated");
    }

    /// Should the given endpoint pause in this phase? Only when the master
    /// switch is on AND an armed breakpoint matches.
    pub fn should_pause(&self, method: &str, host: &str, path: &str, phase: RulePhase) -> bool {
        if !self.enabled.load(Ordering::Relaxed) {
            return false;
        }
        self.armed
            .read()
            .expect("armed lock poisoned")
            .iter()
            .any(|a| a.matches(method, host, path, phase))
    }
}
