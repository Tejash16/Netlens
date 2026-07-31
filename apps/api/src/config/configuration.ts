/**
 * Central typed configuration, loaded once via @nestjs/config.
 * Everything is sourced from environment variables (see repo .env.example).
 */
export interface AppConfig {
  port: number;
  corsOrigins: string[];
  jwt: {
    secret: string;
    accessExpiresIn: string;
    refreshExpiresIn: string;
  };
  agent: {
    /**
     * Server-side pairing secret. An agent presents a pairing token whose
     * hash is compared against the Agent.pairingHash column; this secret is
     * the fallback/dev shared secret used when an org has not minted per-agent
     * pairing tokens yet.
     */
    pairingSecret: string;
    heartbeatMs: number;
  };
  ingest: {
    /** flush the flow buffer at least this often */
    flushIntervalMs: number;
    /** or once this many buffered flows accumulate */
    flushMaxBatch: number;
  };
  storage: {
    driver: 'local' | 's3';
    localDir: string;
  };
}

export default (): AppConfig => ({
  port: parseInt(process.env.API_PORT ?? '4000', 10),
  corsOrigins: (process.env.CORS_ORIGIN ?? 'http://localhost:3000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  jwt: {
    secret: process.env.JWT_SECRET ?? 'change-me-in-production',
    accessExpiresIn: process.env.JWT_EXPIRES_IN ?? '15m',
    refreshExpiresIn: process.env.REFRESH_EXPIRES_IN ?? '30d',
  },
  agent: {
    pairingSecret: process.env.AGENT_PAIRING_SECRET ?? 'local-dev-pairing-secret',
    heartbeatMs: parseInt(process.env.AGENT_HEARTBEAT_MS ?? '15000', 10),
  },
  ingest: {
    flushIntervalMs: parseInt(process.env.INGEST_FLUSH_MS ?? '250', 10),
    flushMaxBatch: parseInt(process.env.INGEST_FLUSH_BATCH ?? '500', 10),
  },
  storage: {
    driver: (process.env.BLOB_DRIVER as 'local' | 's3') ?? 'local',
    localDir: process.env.BLOB_LOCAL_DIR ?? '.blobstore',
  },
});
