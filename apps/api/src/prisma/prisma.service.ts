import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { prisma, PrismaClient } from '@netlens/db';

/**
 * Injectable wrapper around the shared @netlens/db Prisma client.
 *
 * We deliberately reuse the singleton exported by @netlens/db (which guards against
 * connection storms during hot-reload) rather than instantiating a new client,
 * and re-expose it as a Nest provider so services can `constructor(private
 * prisma: PrismaService)`. The class extends the client type via delegation so
 * all model accessors (prisma.user, prisma.flow, ...) are available directly.
 */
@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  /** the underlying shared client */
  readonly client: PrismaClient = prisma;

  // --- convenience delegates so callers can write `this.prisma.rule...` ---
  get user() {
    return this.client.user;
  }
  get authSession() {
    return this.client.authSession;
  }
  get organization() {
    return this.client.organization;
  }
  get membership() {
    return this.client.membership;
  }
  get workspace() {
    return this.client.workspace;
  }
  get project() {
    return this.client.project;
  }
  get agent() {
    return this.client.agent;
  }
  get session() {
    return this.client.session;
  }
  get flow() {
    return this.client.flow;
  }
  get wsMessage() {
    return this.client.wsMessage;
  }
  get rule() {
    return this.client.rule;
  }
  get mock() {
    return this.client.mock;
  }
  get collection() {
    return this.client.collection;
  }
  get savedRequest() {
    return this.client.savedRequest;
  }
  get certificate() {
    return this.client.certificate;
  }
  get comment() {
    return this.client.comment;
  }
  get auditLog() {
    return this.client.auditLog;
  }
  get apiToken() {
    return this.client.apiToken;
  }

  /** expose the raw transaction API */
  get $transaction() {
    return this.client.$transaction.bind(this.client);
  }

  async onModuleInit(): Promise<void> {
    await this.client.$connect();
    this.logger.log('Prisma connected');
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.$disconnect();
    this.logger.log('Prisma disconnected');
  }
}
