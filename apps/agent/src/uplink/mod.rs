//! Backend uplink — the agent's WebSocket client to the `/agent` endpoint.
//!
//! Responsibilities:
//!   - connect (with capped exponential backoff on drop),
//!   - send `agent.hello` and prove the pairing token,
//!   - on `agent.welcome`, record the session id (stamped onto every flow),
//!   - on `rules.sync`, replace the [`RuleEngine`] ruleset,
//!   - on `breakpoint.resume`, unblock the paused flow via the registry,
//!   - on `agent.command`, pause/resume/clear/shutdown,
//!   - drain the flow-event queue to the socket + emit periodic `agent.stats`.
//!
//! The [`UplinkHandle`] is the cheap, cloneable publish side handed to the proxy.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use tokio::sync::{mpsc, RwLock};
use tokio_tungstenite::tungstenite::Message;
use tracing::{debug, error, info, warn};

use crate::breakpoint::{BreakpointRegistry, DynamicBreakpoints};
use crate::config::{detect_lan_ip, AgentConfig};
use crate::model::protocol::{AgentCommand, AgentToBackend, BackendToAgent, WIRE_VERSION};
use crate::rules::RuleEngine;

/// Cheap, cloneable publish side of the uplink handed to the proxy engine.
#[derive(Clone)]
pub struct UplinkHandle {
    tx: mpsc::Sender<AgentToBackend>,
    session_id: Arc<RwLock<Option<String>>>,
    captured: Arc<AtomicU64>,
    dropped: Arc<AtomicU64>,
}

impl UplinkHandle {
    /// Enqueue an event for the backend. Non-blocking: if the bounded queue is
    /// full (backpressure — backend/network can't keep up), the event is dropped
    /// and counted, keeping the proxy hot-path from ever stalling on the socket.
    pub fn publish(&self, msg: AgentToBackend) {
        match self.tx.try_send(msg) {
            Ok(()) => {}
            Err(mpsc::error::TrySendError::Full(_)) => {
                self.dropped.fetch_add(1, Ordering::Relaxed);
            }
            Err(mpsc::error::TrySendError::Closed(_)) => {
                debug!("uplink queue closed; event dropped");
            }
        }
    }

    /// Record that a flow was captured (drives `agent.stats.captured`).
    pub fn note_captured(&self) {
        self.captured.fetch_add(1, Ordering::Relaxed);
    }

    /// The active capture session id (set once the backend welcomes us).
    pub async fn session_id(&self) -> Option<String> {
        self.session_id.read().await.clone()
    }

    pub fn captured(&self) -> u64 {
        self.captured.load(Ordering::Relaxed)
    }
    pub fn dropped(&self) -> u64 {
        self.dropped.load(Ordering::Relaxed)
    }
}

/// The uplink driver. Owns the receive side of the event queue and the
/// reconnection loop.
pub struct Uplink {
    config: Arc<AgentConfig>,
    rules: Arc<RuleEngine>,
    breakpoints: Arc<BreakpointRegistry>,
    dynamic_bp: Arc<DynamicBreakpoints>,
    rx: mpsc::Receiver<AgentToBackend>,
    handle: UplinkHandle,
}

impl Uplink {
    pub fn new(
        config: Arc<AgentConfig>,
        rules: Arc<RuleEngine>,
        breakpoints: Arc<BreakpointRegistry>,
        dynamic_bp: Arc<DynamicBreakpoints>,
    ) -> (Self, UplinkHandle) {
        let (tx, rx) = mpsc::channel(config.event_queue_capacity);
        let handle = UplinkHandle {
            tx,
            session_id: Arc::new(RwLock::new(None)),
            captured: Arc::new(AtomicU64::new(0)),
            dropped: Arc::new(AtomicU64::new(0)),
        };
        (
            Self { config, rules, breakpoints, dynamic_bp, rx, handle: handle.clone() },
            handle,
        )
    }

    /// Connect, serve, and reconnect forever.
    pub async fn run(mut self) -> anyhow::Result<()> {
        let mut attempt: u32 = 0;
        loop {
            match self.serve_once().await {
                Ok(ShutdownReason::Requested) => {
                    info!("backend requested shutdown");
                    return Ok(());
                }
                Ok(ShutdownReason::Disconnected) => {
                    attempt = attempt.saturating_add(1);
                }
                Err(e) => {
                    warn!(error = %e, "uplink connection error");
                    attempt = attempt.saturating_add(1);
                }
            }
            let backoff = backoff_delay(attempt);
            debug!(?backoff, attempt, "reconnecting to backend");
            tokio::time::sleep(backoff).await;
        }
    }

    /// One connection lifetime: connect, handshake, then pump until it drops.
    async fn serve_once(&mut self) -> anyhow::Result<ShutdownReason> {
        let (ws, _resp) = tokio_tungstenite::connect_async(&self.config.backend_ws).await?;
        info!(url = %self.config.backend_ws, "uplink connected");
        let (mut write, mut read) = ws.split();

        // Handshake. Report our LAN IP + proxy port so the dashboard can show
        // the phone exactly where to point its proxy (re-detected each connect,
        // so a Wi-Fi IP change is picked up on the next reconnect).
        //
        // An explicit --advertise-host wins over detection: in a container the
        // detected address is the bridge IP, which no phone on the LAN can reach.
        let hello = AgentToBackend::Hello {
            version: WIRE_VERSION,
            agent_id: self.config.agent_id.clone(),
            platform: current_platform().to_string(),
            pairing_token: self.config.pairing_token.clone(),
            lan_ip: self.config.advertise_host.clone().or_else(detect_lan_ip),
            proxy_port: self.config.proxy_port(),
        };
        write.send(Message::Text(serde_json::to_string(&hello)?)).await?;

        // Start the heartbeat one period out, NOT immediately: `interval`'s first
        // tick is instant, which would fire an `agent.stats` frame before the
        // backend has finished authenticating our `hello` — the backend treats a
        // pre-auth non-hello frame as hostile and drops the socket. Delaying the
        // first tick lets pairing complete first.
        let mut heartbeat = tokio::time::interval_at(
            tokio::time::Instant::now() + Duration::from_secs(15),
            Duration::from_secs(15),
        );
        heartbeat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

        loop {
            tokio::select! {
                // outbound: drain the event queue to the socket
                maybe_event = self.rx.recv() => {
                    match maybe_event {
                        Some(event) => {
                            let text = serde_json::to_string(&event)?;
                            if write.send(Message::Text(text)).await.is_err() {
                                return Ok(ShutdownReason::Disconnected);
                            }
                        }
                        None => return Ok(ShutdownReason::Requested), // handle dropped
                    }
                }

                // inbound: backend -> agent control
                maybe_msg = read.next() => {
                    match maybe_msg {
                        Some(Ok(Message::Text(txt))) => {
                            if let Some(reason) = self.handle_inbound(&txt).await {
                                return Ok(reason);
                            }
                        }
                        Some(Ok(Message::Ping(p))) => { let _ = write.send(Message::Pong(p)).await; }
                        Some(Ok(Message::Close(_))) | None => return Ok(ShutdownReason::Disconnected),
                        Some(Ok(_)) => {}
                        Some(Err(e)) => { warn!(error = %e, "uplink read error"); return Ok(ShutdownReason::Disconnected); }
                    }
                }

                // periodic stats
                _ = heartbeat.tick() => {
                    let stats = AgentToBackend::Stats {
                        captured: self.handle.captured(),
                        dropped_backpressure: self.handle.dropped(),
                        mem_bytes: approx_mem_bytes(),
                    };
                    if write.send(Message::Text(serde_json::to_string(&stats)?)).await.is_err() {
                        return Ok(ShutdownReason::Disconnected);
                    }
                }
            }
        }
    }

    /// Handle one decoded `BackendToAgent` frame. Returns a shutdown reason to
    /// break the connection loop, or `None` to keep serving.
    async fn handle_inbound(&self, txt: &str) -> Option<ShutdownReason> {
        let msg: BackendToAgent = match serde_json::from_str(txt) {
            Ok(m) => m,
            Err(e) => {
                warn!(error = %e, "undecodable backend frame");
                return None;
            }
        };
        match msg {
            BackendToAgent::Welcome { session_id, heartbeat_ms } => {
                info!(session = %session_id, heartbeat_ms, "paired with backend");
                *self.handle.session_id.write().await = Some(session_id);
            }
            BackendToAgent::RulesSync { rules } => {
                self.rules.sync_rules(rules);
            }
            BackendToAgent::BreakpointResume { edit } => {
                if !self.breakpoints.resolve(edit) {
                    debug!("breakpoint resume for unknown/expired flow");
                }
            }
            BackendToAgent::BreakpointConfig { enabled, armed } => {
                info!(enabled, count = armed.len(), "breakpoint config updated");
                self.dynamic_bp.set_config(enabled, armed);
            }
            BackendToAgent::Command { command } => match command {
                AgentCommand::Pause => self.rules.set_active(false),
                AgentCommand::Resume => self.rules.set_active(true),
                AgentCommand::Clear => info!("clear command (session reset is UI-side)"),
                AgentCommand::Shutdown => return Some(ShutdownReason::Requested),
            },
        }
        None
    }
}

enum ShutdownReason {
    Requested,
    Disconnected,
}

fn backoff_delay(attempt: u32) -> Duration {
    // 0.5s, 1s, 2s, ... capped at 30s
    let secs = (500u64.saturating_mul(1u64 << attempt.min(6))).min(30_000);
    Duration::from_millis(secs)
}

fn current_platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    }
}

/// Rough resident-memory estimate for stats. A production build reads real RSS
/// (e.g. via a platform crate); here we report 0 rather than pull a dependency.
fn approx_mem_bytes() -> u64 {
    0
}
