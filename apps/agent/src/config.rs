//! Runtime configuration, assembled from CLI flags + environment.

use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;

/// Fully-resolved agent configuration.
///
/// Built from [`crate::cli`] arguments (which fall back to the `AGENT_*`
/// environment variables) and sensible defaults.
#[derive(Debug, Clone)]
pub struct AgentConfig {
    /// Address the local proxy listens on for browser/app traffic.
    pub proxy_addr: SocketAddr,
    /// Backend uplink WebSocket URL (e.g. `ws://localhost:4000/agent`).
    pub backend_ws: String,
    /// Pairing token proving this agent belongs to a workspace.
    pub pairing_token: String,
    /// Stable per-install agent id (persisted alongside the CA).
    pub agent_id: String,
    /// Directory holding the root CA key/cert and agent state.
    pub data_dir: PathBuf,
    /// Overrides the auto-detected LAN IP reported to the dashboard. Set when
    /// running in a container, where detection would yield the bridge IP.
    pub advertise_host: Option<String>,
    /// Bounded capacity of the flow-event channel to the uplink. When full,
    /// oldest events are dropped and counted in `agent.stats`.
    pub event_queue_capacity: usize,
    /// Inline bodies up to this size (bytes); larger bodies are offloaded/truncated.
    pub inline_body_limit: usize,
}

impl AgentConfig {
    pub const DEFAULT_PROXY_PORT: u16 = 9090;
    pub const DEFAULT_PROXY_HOST: &'static str = "0.0.0.0";
    pub const DEFAULT_BACKEND_WS: &'static str = "ws://localhost:4000/agent";
    pub const DEFAULT_EVENT_QUEUE_CAPACITY: usize = 4096;
    pub const DEFAULT_INLINE_BODY_LIMIT: usize = 256 * 1024;

    /// Assemble config from parsed CLI args, applying defaults + data dir.
    pub fn from_cli(cli: &crate::cli::Cli) -> anyhow::Result<Self> {
        let data_dir = cli
            .data_dir
            .clone()
            .or_else(default_data_dir)
            .ok_or_else(|| anyhow::anyhow!("could not determine a data directory; pass --data-dir"))?;

        let host_str = cli
            .proxy_host
            .clone()
            .unwrap_or_else(|| Self::DEFAULT_PROXY_HOST.to_string());
        let ip: IpAddr = host_str
            .parse()
            .map_err(|_| anyhow::anyhow!("invalid --proxy-host '{host_str}' (expected an IP like 0.0.0.0 or 127.0.0.1)"))?;
        let proxy_addr = SocketAddr::new(ip, cli.proxy_port.unwrap_or(Self::DEFAULT_PROXY_PORT));

        Ok(Self {
            proxy_addr,
            backend_ws: cli
                .backend_ws
                .clone()
                .unwrap_or_else(|| Self::DEFAULT_BACKEND_WS.to_string()),
            pairing_token: cli.pairing_token.clone().unwrap_or_default(),
            agent_id: load_or_create_agent_id(&data_dir),
            data_dir,
            // `.filter` is load-bearing: docker compose interpolates an unset
            // ${HOST_LAN_IP:-} to an EMPTY STRING, not an absent variable, so
            // clap hands us Some("") rather than None. Treat blank as unset.
            advertise_host: cli.advertise_host.clone().filter(|s| !s.trim().is_empty()),
            event_queue_capacity: Self::DEFAULT_EVENT_QUEUE_CAPACITY,
            inline_body_limit: Self::DEFAULT_INLINE_BODY_LIMIT,
        })
    }

    /// Path to the persisted root CA certificate (PEM).
    pub fn ca_cert_path(&self) -> PathBuf {
        self.data_dir.join("netlens-ca.pem")
    }

    /// Path to the persisted root CA private key (PEM). Never leaves the machine.
    pub fn ca_key_path(&self) -> PathBuf {
        self.data_dir.join("netlens-ca.key.pem")
    }

    /// The port the local proxy listens on (what a phone points its proxy at).
    pub fn proxy_port(&self) -> u16 {
        self.proxy_addr.port()
    }
}

/// Best-effort detection of this machine's primary LAN IPv4, for showing the
/// phone which address to point its proxy at. Uses the standard "connect a UDP
/// socket to a public address" trick: no packets are actually sent — the OS
/// just resolves which local interface *would* route there, and we read that
/// interface's address. Returns `None` if there's no usable route (offline).
pub fn detect_lan_ip() -> Option<String> {
    use std::net::UdpSocket;
    let sock = UdpSocket::bind("0.0.0.0:0").ok()?;
    sock.connect("8.8.8.8:80").ok()?;
    let ip = sock.local_addr().ok()?.ip();
    // Skip loopback/unspecified — those aren't reachable from the phone.
    if ip.is_loopback() || ip.is_unspecified() {
        return None;
    }
    Some(ip.to_string())
}

/// Platform-appropriate data dir: e.g. `~/Library/Application Support/Netlens`
/// on macOS, `%APPDATA%\Netlens` on Windows, `~/.local/share/netlens` on Linux.
fn default_data_dir() -> Option<PathBuf> {
    directories::ProjectDirs::from("dev", "Netlens", "netlens")
        .map(|d| d.data_dir().to_path_buf())
}

/// Read the persisted agent id, generating and storing one on first run.
///
/// Stub: the real implementation reads `<data_dir>/agent-id`, and on miss writes
/// a freshly-minted UUID. Kept resilient so a read/write failure just yields an
/// ephemeral id rather than aborting startup.
fn load_or_create_agent_id(data_dir: &std::path::Path) -> String {
    let path = data_dir.join("agent-id");
    if let Ok(existing) = std::fs::read_to_string(&path) {
        let trimmed = existing.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    let id = uuid::Uuid::now_v7().to_string();
    let _ = std::fs::create_dir_all(data_dir);
    let _ = std::fs::write(&path, &id);
    id
}
