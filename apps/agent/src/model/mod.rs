//! Wire types mirroring `packages/shared/src/*.ts`.
//!
//! These are the Rust equivalents of the shared TypeScript contract. The JSON
//! wire format must match **exactly** — the backend deserializes these with the
//! TS `zod` schemas / structural types, so field names use
//! `#[serde(rename_all = "camelCase")]` and enum variants are renamed to their
//! exact string tags.
//!
//! Sub-modules:
//! - [`flow`]     — the capture domain model ([`Flow`], [`HttpRequest`], ...).
//! - [`rules`]    — the traffic-manipulation model ([`Rule`], [`RuleAction`], ...).
//! - [`protocol`] — the agent<->backend wire envelope
//!                  ([`AgentToBackend`], [`BackendToAgent`]).

pub mod flow;
pub mod protocol;
pub mod rules;

pub use flow::*;
pub use protocol::*;
pub use rules::*;
