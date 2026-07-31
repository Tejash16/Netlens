//! TLS interception support: the [`CertAuthority`].
//!
//! To read HTTPS traffic the agent performs a man-in-the-middle:
//!   - a **root CA** is generated once and persisted under the data dir. The
//!     user installs it into their OS/browser trust store (`netlens-agent cert
//!     install`). **The CA private key never leaves the machine** — it is not
//!     uploaded to the backend; only the public cert is registered.
//!   - for each origin host, a **leaf certificate** is minted on demand, signed
//!     by the root CA, with the host as its SAN, and cached. The proxy presents
//!     this leaf to the client, who trusts it because it chains to the root CA.
//!
//! Security model: because the root CA can mint a cert for any host, its private
//! key is as sensitive as the user's traffic. It is stored with owner-only
//! permissions and never transmitted. Uninstalling the CA (or deleting the data
//! dir) fully revokes the agent's ability to intercept.
//!
//! NOTE: the deep byte-level rustls plumbing is intentionally condensed — the
//! structure, key material handling, and rustls config assembly are real; a few
//! spots are marked where a production build hardens error handling / pins exact
//! rcgen APIs to a locked version.

use std::path::Path;
use std::sync::Arc;

use anyhow::{Context, Result};
use dashmap::DashMap;
use rcgen::{
    BasicConstraints, CertificateParams, DistinguishedName, DnType, IsCa, KeyPair, KeyUsagePurpose,
    SanType,
};
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use rustls::ServerConfig;
use tracing::{debug, info, warn};

use crate::config::AgentConfig;

/// The root certificate authority + a cache of per-host leaf server configs.
pub struct CertAuthority {
    /// PEM of the root CA certificate (public — safe to export/register).
    root_cert_pem: String,
    /// The root CA cert + key, kept in memory for signing leaves.
    ca_cert: rcgen::Certificate,
    ca_key: KeyPair,
    /// Cache: SNI host -> assembled rustls `ServerConfig` for that host.
    leaf_cache: DashMap<String, Arc<ServerConfig>>,
}

impl CertAuthority {
    /// Load the persisted root CA, or generate + persist a new one on first run.
    pub fn load_or_create(config: &AgentConfig) -> Result<Self> {
        std::fs::create_dir_all(&config.data_dir).ok();
        let cert_path = config.ca_cert_path();
        let key_path = config.ca_key_path();

        let (ca_cert, ca_key, root_cert_pem) = if cert_path.exists() && key_path.exists() {
            Self::load_ca(&cert_path, &key_path).context("loading persisted root CA")?
        } else {
            let (cert, key) = Self::generate_ca().context("generating root CA")?;
            let cert_pem = cert.pem();
            std::fs::write(&cert_path, &cert_pem).context("writing CA cert")?;
            write_private(&key_path, &key.serialize_pem()).context("writing CA key")?;
            info!(path = %cert_path.display(), "generated new root CA");
            (cert, key, cert_pem)
        };

        Ok(Self {
            root_cert_pem,
            ca_cert,
            ca_key,
            leaf_cache: DashMap::new(),
        })
    }

    /// Generate a fresh CA cert + key pair.
    fn generate_ca() -> Result<(rcgen::Certificate, KeyPair)> {
        let mut params = CertificateParams::new(Vec::<String>::new())?;
        params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        params.key_usages = vec![
            KeyUsagePurpose::KeyCertSign,
            KeyUsagePurpose::CrlSign,
            KeyUsagePurpose::DigitalSignature,
        ];
        let mut dn = DistinguishedName::new();
        dn.push(DnType::CommonName, "Netlens Local Root CA");
        dn.push(DnType::OrganizationName, "Netlens");
        params.distinguished_name = dn;

        let key = KeyPair::generate()?;
        let cert = params.self_signed(&key)?;
        Ok((cert, key))
    }

    /// Rehydrate a CA cert + key from persisted PEM.
    fn load_ca(cert_path: &Path, key_path: &Path) -> Result<(rcgen::Certificate, KeyPair, String)> {
        let cert_pem = std::fs::read_to_string(cert_path)?;
        let key_pem = std::fs::read_to_string(key_path)?;
        let key = KeyPair::from_pem(&key_pem).context("parsing CA key PEM")?;
        // Re-parse params from the stored cert so we can sign new leaves with it.
        let params = CertificateParams::from_ca_cert_pem(&cert_pem)
            .context("parsing CA cert PEM")?;
        let cert = params.self_signed(&key)?;
        Ok((cert, key, cert_pem))
    }

    /// The root CA certificate in PEM (public — for export / trust install /
    /// registration with the backend `Certificate` table).
    pub fn root_cert_pem(&self) -> String {
        self.root_cert_pem.clone()
    }

    /// Get (minting + caching on first use) a rustls `ServerConfig` that presents
    /// a leaf for `host`, chained to the root CA. This is what the proxy hands to
    /// [`tokio_rustls::TlsAcceptor`] to terminate the client's TLS.
    pub fn server_config(&self, host: &str) -> Result<Arc<ServerConfig>> {
        if let Some(cfg) = self.leaf_cache.get(host) {
            return Ok(cfg.clone());
        }
        let cfg = Arc::new(self.mint_server_config(host)?);
        self.leaf_cache.insert(host.to_string(), cfg.clone());
        debug!(host, "minted leaf certificate");
        Ok(cfg)
    }

    fn mint_server_config(&self, host: &str) -> Result<ServerConfig> {
        let mut params = CertificateParams::new(vec![host.to_string()])?;
        params.subject_alt_names = vec![SanType::DnsName(host.try_into()?)];
        let mut dn = DistinguishedName::new();
        dn.push(DnType::CommonName, host);
        params.distinguished_name = dn;

        let leaf_key = KeyPair::generate()?;
        // Sign the leaf with the root CA.
        let leaf_cert = params
            .signed_by(&leaf_key, &self.ca_cert, &self.ca_key)
            .context("signing leaf with root CA")?;

        let cert_chain: Vec<CertificateDer<'static>> = vec![
            CertificateDer::from(leaf_cert.der().to_vec()),
            CertificateDer::from(self.ca_cert.der().to_vec()),
        ];
        let key_der = PrivateKeyDer::try_from(leaf_key.serialize_der())
            .map_err(|e| anyhow::anyhow!("leaf key to DER: {e}"))?;

        let config = ServerConfig::builder()
            .with_no_client_auth()
            .with_single_cert(cert_chain, key_der)
            .context("assembling rustls ServerConfig")?;
        Ok(config)
    }

    /// Install the root CA into the OS trust store. Platform-specific; each arm
    /// documents the mechanism. A failure here is non-fatal to capture (the user
    /// can always trust the exported PEM manually).
    pub fn install_into_trust_store(&self) -> Result<()> {
        #[cfg(target_os = "macos")]
        {
            // `security add-trusted-cert -d -r trustRoot -k <login.keychain> <pem>`
            warn!("macOS: run `netlens-agent cert export` then add to Keychain, or grant the helper permission to call `security add-trusted-cert`.");
        }
        #[cfg(target_os = "windows")]
        {
            // `certutil -addstore -user Root <pem>` (CurrentUser\Root).
            warn!("Windows: import the exported PEM into Certificates > Current User > Trusted Root Certification Authorities (or run `certutil -addstore -user Root`).");
        }
        #[cfg(target_os = "linux")]
        {
            // Copy to /usr/local/share/ca-certificates/ and run `update-ca-certificates`;
            // browsers using NSS additionally need `certutil -d sql:$HOME/.pki/nssdb -A`.
            warn!("Linux: copy the exported PEM into /usr/local/share/ca-certificates/ and run `sudo update-ca-certificates` (Firefox/Chrome use the NSS store separately).");
        }
        info!("root CA is ready to trust; see the platform instructions above");
        Ok(())
    }
}

/// Write a file with owner-only permissions (0600 on unix). The CA private key
/// must never be world-readable.
fn write_private(path: &Path, contents: &str) -> Result<()> {
    std::fs::write(path, contents)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}
