// Full dev seed: login user + org + workspace + project + paired agent + an
// open capture session, so the dashboard's /auth/bootstrap returns a real
// sessionId and the live stream can connect. Idempotent.
//
// The Agent row is not optional in practice: agent.gateway's onHello does
// `if (!ok || !agent) close(4401)`, so the Rust agent cannot pair unless a row
// exists whose id equals its persisted agent-id. AGENT_ID must therefore match
// NETLENS_AGENT_ID in docker-compose.yml.
//
// Run from the repo root:  node apps/api/scripts/seed-full.cjs
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Load repo-root .env so @netlens/db's Prisma client sees DATABASE_URL.
// In the container this is a no-op (no .env is copied in) and the real
// environment variables set by docker-compose take over.
(function loadEnv() {
  const envPath = path.join(__dirname, '../../../.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m) continue;
    const key = m[1];
    const val = m[2].replace(/^["']|["']$/g, '');
    if (process.env[key] === undefined) process.env[key] = val;
  }
})();

const bcrypt = require('bcryptjs');
const { prisma } = require('@netlens/db');

const EMAIL = process.env.BOOTSTRAP_EMAIL || 'admin@netlens.local';
const PASSWORD = process.env.BOOTSTRAP_PASSWORD || 'netlens123';
const PAIRING_TOKEN = process.env.AGENT_PAIRING_SECRET || 'local-dev-pairing-secret';
const AGENT_ID = process.env.AGENT_ID; // persisted agent-id

async function main() {
  const passwordHash = await bcrypt.hash(PASSWORD, 12);
  const user = await prisma.user.upsert({
    where: { email: EMAIL },
    update: {},
    create: { email: EMAIL, name: 'Netlens Admin', passwordHash, emailVerified: true },
  });

  const org = await prisma.organization.upsert({
    where: { slug: 'netlens' },
    update: {},
    create: { name: 'Netlens', slug: 'netlens', plan: 'PRO' },
  });

  await prisma.membership.upsert({
    where: { userId_organizationId: { userId: user.id, organizationId: org.id } },
    update: { role: 'OWNER' },
    create: { userId: user.id, organizationId: org.id, role: 'OWNER' },
  });

  let workspace = await prisma.workspace.findFirst({ where: { organizationId: org.id } });
  if (!workspace) {
    workspace = await prisma.workspace.create({
      data: { organizationId: org.id, name: 'Default Workspace' },
    });
  }

  let project = await prisma.project.findFirst({ where: { workspaceId: workspace.id } });
  if (!project) {
    project = await prisma.project.create({
      data: { workspaceId: workspace.id, name: 'Mobile Testing', color: '#3b82f6' },
    });
  }

  let agentId = null;
  if (AGENT_ID) {
    const pairingHash = crypto.createHash('sha256').update(PAIRING_TOKEN).digest('hex');
    const agent = await prisma.agent.upsert({
      where: { id: AGENT_ID },
      update: { workspaceId: workspace.id, pairingHash, platform: 'linux' },
      create: {
        id: AGENT_ID,
        workspaceId: workspace.id,
        name: 'Netlens Agent',
        platform: 'linux',
        pairingHash,
      },
    });
    agentId = agent.id;
  }

  // Ensure an open (not-ended) session exists so bootstrap returns a sessionId.
  let session = await prisma.session.findFirst({
    where: { projectId: project.id, endedAt: null },
    orderBy: { startedAt: 'desc' },
  });
  if (!session) {
    session = await prisma.session.create({
      data: { projectId: project.id, agentId, name: 'Live Capture' },
    });
  } else if (agentId && session.agentId !== agentId) {
    session = await prisma.session.update({ where: { id: session.id }, data: { agentId } });
  }

  console.log(JSON.stringify({
    login: { email: EMAIL, password: PASSWORD },
    workspaceId: workspace.id,
    projectId: project.id,
    agentId,
    sessionId: session.id,
    pairingToken: PAIRING_TOKEN,
  }, null, 2));
}

main()
  .catch((e) => { console.error('SEED_ERROR:', e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
