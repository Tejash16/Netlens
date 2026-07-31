//! Netlens desktop agent library.
//!
//! The agent is a local MITM proxy. It:
//!   1. listens for browser/app HTTP(S) traffic on a loopback port,
//!   2. transparently terminates TLS using per-host leaf certs minted by a
//!      locally-generated root CA ([`tls`]),
//!   3. builds a [`model::Flow`] for each exchange and runs it through the
//!      [`rules`] engine at the request and response hook points,
//!   4. forwards to the origin, then streams `flow.start`/`update`/`complete`
//!      events to the backend over the [`uplink`] WebSocket.
//!
//! Interactive breakpoints ([`breakpoint`]) pause a flow mid-path and await an
//! edit from the UI relayed back through the uplink.
//!
//! # Module map
//! - [`cli`]        — clap command-line surface.
//! - [`config`]     — resolved [`config::AgentConfig`].
//! - [`model`]      — serde wire types mirroring the shared TS contract.
//! - [`tls`]        — the [`tls::CertAuthority`] (root CA + leaf cache).
//! - [`rules`]      — the [`rules::RuleEngine`] (PRIORITY subsystem).
//! - [`breakpoint`] — the paused-flow registry.
//! - [`proxy`]      — the TCP/HTTP(S) capture engine.
//! - [`uplink`]     — the backend WebSocket client.

pub mod breakpoint;
pub mod cli;
pub mod config;
pub mod model;
pub mod proxy;
pub mod rules;
pub mod tls;
pub mod uplink;

/// Crate-wide error type.
#[derive(Debug, thiserror::Error)]
pub enum AgentError {
    #[error("i/o error: {0}")]
    Io(#[from] std::io::Error),
    #[error("tls error: {0}")]
    Tls(String),
    #[error("upstream error: {0}")]
    Upstream(String),
    #[error("uplink error: {0}")]
    Uplink(String),
    #[error("serialization error: {0}")]
    Serde(#[from] serde_json::Error),
    #[error("config error: {0}")]
    Config(String),
}

pub type Result<T> = std::result::Result<T, AgentError>;
