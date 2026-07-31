//! `netlens-agent` binary entrypoint.
//!
//! Parses the CLI, initialises tracing, and either runs a `cert` subcommand or
//! boots the proxy engine + backend uplink and runs until shutdown.

use std::sync::Arc;

use anyhow::Context;
use clap::Parser;
use tokio::signal;
use tracing::{error, info};
use tracing_subscriber::EnvFilter;

use netlens_agent::breakpoint::{BreakpointRegistry, DynamicBreakpoints};
use netlens_agent::cli::{Cli, CertAction, Command};
use netlens_agent::config::AgentConfig;
use netlens_agent::proxy::ProxyEngine;
use netlens_agent::rules::RuleEngine;
use netlens_agent::tls::CertAuthority;
use netlens_agent::uplink::{Uplink, UplinkHandle};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();
    init_tracing(&cli.log);

    // Install the process-wide rustls crypto provider once, up front, so both
    // the leaf `ServerConfig` (client-facing MITM) and the upstream
    // `ClientConfig` can be built without racing on a default provider.
    let _ = rustls::crypto::ring::default_provider().install_default();

    let config = AgentConfig::from_cli(&cli).context("assembling agent config")?;
    info!(
        proxy = %config.proxy_addr,
        backend = %config.backend_ws,
        data_dir = %config.data_dir.display(),
        "netlens-agent starting"
    );

    match cli.command.unwrap_or(Command::Start) {
        Command::Cert { action } => run_cert_command(&config, action).await,
        Command::Start => run_agent(config).await,
    }
}

/// Handle `netlens-agent cert install|export`.
async fn run_cert_command(config: &AgentConfig, action: CertAction) -> anyhow::Result<()> {
    let ca = CertAuthority::load_or_create(config).context("initialising root CA")?;
    match action {
        CertAction::Install => {
            ca.install_into_trust_store()
                .context("installing root CA into OS trust store")?;
            info!("root CA installed; restart browsers/apps to pick up the new trust anchor");
        }
        CertAction::Export { out } => {
            let pem = ca.root_cert_pem();
            match out {
                Some(path) => {
                    std::fs::write(&path, pem).with_context(|| format!("writing {}", path.display()))?;
                    info!(path = %path.display(), "root CA exported");
                }
                None => print!("{pem}"),
            }
        }
    }
    Ok(())
}

/// Boot the long-running agent: uplink, engines, and the proxy listener.
async fn run_agent(config: AgentConfig) -> anyhow::Result<()> {
    let config = Arc::new(config);

    // Root CA + per-host leaf minting.
    let ca = Arc::new(CertAuthority::load_or_create(&config).context("initialising root CA")?);

    // The PRIORITY subsystem: rule matching + action application.
    let rules = Arc::new(RuleEngine::new());

    // Interactive breakpoint registry (paused flows awaiting UI edits).
    let breakpoints = Arc::new(BreakpointRegistry::new());

    // User-armed ("click to break") breakpoints + master on/off switch, pushed
    // from the dashboard as `breakpoint.config`. Defaults OFF — never holds
    // traffic until the user opts in.
    let dynamic_bp = Arc::new(DynamicBreakpoints::new());

    // Backend uplink: connects, syncs rules into the engine, relays breakpoint
    // resumes + config, and drains the flow-event queue. Returns a handle the
    // proxy uses to publish events; the driver task owns reconnection.
    let (uplink, uplink_handle): (Uplink, UplinkHandle) = Uplink::new(
        config.clone(),
        rules.clone(),
        breakpoints.clone(),
        dynamic_bp.clone(),
    );
    let uplink_task = tokio::spawn(async move { uplink.run().await });

    // The proxy engine owns the TCP listener and per-connection tasks.
    let proxy = ProxyEngine::new(
        config.clone(),
        ca.clone(),
        rules.clone(),
        breakpoints.clone(),
        dynamic_bp.clone(),
        uplink_handle.clone(),
    );
    let proxy_task = tokio::spawn(async move { proxy.run().await });

    // Run until Ctrl-C, then let the tasks wind down.
    tokio::select! {
        _ = signal::ctrl_c() => info!("shutdown signal received"),
        res = proxy_task => match res {
            Ok(Ok(())) => info!("proxy engine exited"),
            Ok(Err(e)) => error!(error = %e, "proxy engine failed"),
            Err(e) => error!(error = %e, "proxy task panicked"),
        },
        res = uplink_task => match res {
            Ok(Ok(())) => info!("uplink exited"),
            Ok(Err(e)) => error!(error = %e, "uplink failed"),
            Err(e) => error!(error = %e, "uplink task panicked"),
        },
    }

    info!("netlens-agent stopped");
    Ok(())
}

fn init_tracing(filter: &str) {
    let env_filter = EnvFilter::try_new(filter).unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::fmt()
        .with_env_filter(env_filter)
        .with_target(true)
        .compact()
        .init();
}
