import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Flow } from '@netlens/shared';
import { PrismaService } from '../prisma/prisma.service';
import { toPrismaCreate, toPrismaUpdate } from './flow.mapper';

interface PendingFlow {
  flowId: string;
  sessionId: string;
  /** latest full snapshot (from flow.start / flow.complete) */
  full?: Flow;
  /** merged partial patches (from flow.update) applied on top of `full` */
  patch?: Partial<Flow>;
}

/**
 * Write side of the capture store. The agent can emit flow events far faster
 * than we want to hit Postgres per-event (the goal is 100k flows per session),
 * so events are coalesced in memory and flushed as a batch either every
 * `flushIntervalMs` (default 250ms) or once `flushMaxBatch` (default 500)
 * distinct flows are buffered — whichever comes first.
 *
 * Coalescing also collapses a start+update+complete burst for one flow into a
 * single upsert, which is a large write-amplification win under load.
 *
 * NOTE: this buffer is per-process and NOT durable. A crash loses at most one
 * flush window. For at-least-once durability in production, front this with a
 * durable queue (Redis Streams / Kafka); the flush is already idempotent —
 * upsert keyed by the agent-assigned uuid v7.
 */
@Injectable()
export class FlowIngestService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FlowIngestService.name);

  private readonly pending = new Map<string, PendingFlow>();
  /** new-flow counts per session, applied to Session.flowCount on flush */
  private readonly startedCounts = new Map<string, number>();

  private timer: NodeJS.Timeout | null = null;
  private flushing = false;

  private flushIntervalMs = 250;
  private flushMaxBatch = 500;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    this.flushIntervalMs = this.config.get<number>('ingest.flushIntervalMs') ?? 250;
    this.flushMaxBatch = this.config.get<number>('ingest.flushMaxBatch') ?? 500;
    this.timer = setInterval(() => {
      void this.flush();
    }, this.flushIntervalMs);
    // don't keep the event loop alive purely for the flush timer
    this.timer.unref?.();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.flush(); // drain remaining
  }

  // --- enqueue API (called by AgentGateway) --------------------------------

  enqueueStart(flow: Flow): void {
    this.pending.set(flow.id, { flowId: flow.id, sessionId: flow.sessionId, full: flow });
    this.startedCounts.set(flow.sessionId, (this.startedCounts.get(flow.sessionId) ?? 0) + 1);
    this.maybeFlush();
  }

  enqueueUpdate(sessionId: string, flowId: string, patch: Partial<Flow>): void {
    const existing = this.pending.get(flowId);
    if (existing) {
      existing.patch = { ...(existing.patch ?? {}), ...patch };
    } else {
      this.pending.set(flowId, { flowId, sessionId, patch });
    }
    this.maybeFlush();
  }

  enqueueComplete(flow: Flow): void {
    const existing = this.pending.get(flow.id);
    // a completing flow carries the authoritative full snapshot
    this.pending.set(flow.id, {
      flowId: flow.id,
      sessionId: flow.sessionId,
      full: flow,
      patch: existing?.patch,
    });
    this.maybeFlush();
  }

  get bufferedCount(): number {
    return this.pending.size;
  }

  // --- flush ---------------------------------------------------------------

  private maybeFlush(): void {
    if (this.pending.size >= this.flushMaxBatch) {
      void this.flush();
    }
  }

  async flush(): Promise<void> {
    if (this.flushing || this.pending.size === 0) return;
    this.flushing = true;

    const batch = [...this.pending.values()];
    this.pending.clear();
    const startedCounts = new Map(this.startedCounts);
    this.startedCounts.clear();

    try {
      await this.prisma.$transaction(async (tx) => {
        for (const entry of batch) {
          if (entry.full) {
            const merged = entry.patch
              ? ({ ...entry.full, ...entry.patch } as Flow)
              : entry.full;
            await tx.flow.upsert({
              where: { id: merged.id },
              create: toPrismaCreate(merged),
              update: toPrismaUpdate(merged),
            });
          } else if (entry.patch) {
            // update-only: the row may not exist yet if start and update landed
            // in different windows out of order; ignore the miss.
            await tx.flow
              .update({ where: { id: entry.flowId }, data: toPrismaUpdate(entry.patch) })
              .catch(() => undefined);
          }
        }

        for (const [sessionId, count] of startedCounts) {
          if (count > 0) {
            await tx.session.update({
              where: { id: sessionId },
              data: { flowCount: { increment: count } },
            });
          }
        }
      });
    } catch (err) {
      this.logger.error(`flush failed (${batch.length} flows): ${(err as Error).message}`);
      // best-effort: re-queue full snapshots so we don't silently drop them
      for (const entry of batch) {
        if (entry.full && !this.pending.has(entry.flowId)) {
          this.pending.set(entry.flowId, entry);
        }
      }
    } finally {
      this.flushing = false;
    }
  }
}
