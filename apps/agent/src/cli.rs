//! Command-line surface (clap derive).

use std::path::PathBuf;

use clap::{Parser, Subcommand};

/// Netlens desktop agent — capture HTTP/HTTPS traffic and stream it to the
/// Netlens backend.
#[derive(Debug, Parser)]
#[command(name = "netlens-agent", version, about)]
pub struct Cli {
    /// Local port the proxy listens on. Env: AGENT_PROXY_PORT.
    #[arg(long, env = "AGENT_PROXY_PORT")]
    pub proxy_port: Option<u16>,

    /// Address the proxy binds to. Defaults to `0.0.0.0` (all interfaces) so
    /// phones and other devices on the LAN can point their proxy at this
    /// machine's IP. Set to `127.0.0.1` to restrict to loopback only.
    /// Env: AGENT_PROXY_HOST.
    #[arg(long, env = "AGENT_PROXY_HOST")]
    pub proxy_host: Option<String>,

    /// Backend uplink WebSocket URL. Env: AGENT_BACKEND_WS.
    #[arg(long, env = "AGENT_BACKEND_WS")]
    pub backend_ws: Option<String>,

    /// Pairing token authenticating this agent. Env: AGENT_PAIRING_TOKEN.
    #[arg(long, env = "AGENT_PAIRING_TOKEN")]
    pub pairing_token: Option<String>,

    /// Override the data directory (root CA, agent id).
    #[arg(long, env = "AGENT_DATA_DIR")]
    pub data_dir: Option<PathBuf>,

    /// Host/IP advertised to the dashboard as the address a phone should point
    /// its proxy at. Required when the agent runs in a container: the
    /// auto-detected interface address is then the container's bridge IP
    /// (172.x), which nothing on the LAN can reach. Env: AGENT_ADVERTISE_HOST.
    #[arg(long, env = "AGENT_ADVERTISE_HOST")]
    pub advertise_host: Option<String>,

    /// Logging filter (e.g. "info", "netlens_agent=debug"). Env: RUST_LOG.
    #[arg(long, env = "RUST_LOG", default_value = "info")]
    pub log: String,

    #[command(subcommand)]
    pub command: Option<Command>,
}

#[derive(Debug, Subcommand)]
pub enum Command {
    /// Run the proxy + backend uplink (the default when omitted).
    Start,
    /// Root-CA certificate management.
    Cert {
        #[command(subcommand)]
        action: CertAction,
    },
}

#[derive(Debug, Subcommand)]
pub enum CertAction {
    /// Generate the root CA if missing, then install it into the OS trust store.
    Install,
    /// Print (or write) the root CA certificate in PEM form for manual trust.
    Export {
        /// Write to this file instead of stdout.
        #[arg(long)]
        out: Option<PathBuf>,
    },
}
