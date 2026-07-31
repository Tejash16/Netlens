import type {
  Flow,
  HttpRequest,
  HttpResponse,
  Protocol,
  FlowState,
  TimingBreakdown,
  TlsInfo,
} from '@netlens/shared';
import type { Prisma, Flow as FlowRow } from '@netlens/db';

/**
 * Maps between the domain `Flow` (shared contract, what the agent streams and
 * the browser renders) and the flat+JSONB Prisma `Flow` row.
 *
 * The hot columns (method/url/host/statusCode/...) are denormalized out of the
 * request/response sub-objects so the list view can filter and sort on indexed
 * columns without deserializing JSON. The full sub-objects live in JSONB.
 *
 * A few flow-level fields (clientIp, remoteIp, error) have no dedicated column;
 * to keep the mapping loss-free they are round-tripped inside the `timing`
 * JSONB under reserved underscore keys and stripped back out on read.
 */

interface TimingEnvelope extends TimingBreakdown {
  _clientIp?: string;
  _remoteIp?: string;
  _error?: { code: string; message: string };
}

function contentTypeOf(res?: HttpResponse, req?: HttpRequest): string | null {
  const from = (headers?: { name: string; value: string }[]) =>
    headers?.find((h) => h.name.toLowerCase() === 'content-type')?.value;
  return from(res?.headers) ?? from(req?.headers) ?? null;
}

export function toPrismaCreate(flow: Flow): Prisma.FlowUncheckedCreateInput {
  const timing: TimingEnvelope = { ...flow.timing };
  if (flow.clientIp) timing._clientIp = flow.clientIp;
  if (flow.remoteIp) timing._remoteIp = flow.remoteIp;
  if (flow.error) timing._error = flow.error;

  return {
    id: flow.id,
    sessionId: flow.sessionId,
    seq: flow.seq,
    protocol: flow.protocol,
    state: flow.state,
    method: flow.request.method,
    url: flow.request.url,
    host: flow.request.host,
    scheme: flow.request.scheme,
    path: flow.request.path,
    statusCode: flow.response?.statusCode ?? null,
    contentType: contentTypeOf(flow.response, flow.request),
    reqSize: flow.request.body?.size ?? 0,
    resSize: flow.response?.body?.size ?? 0,
    durationMs: flow.timing.total ?? null,
    request: flow.request as unknown as Prisma.InputJsonValue,
    response: (flow.response ?? undefined) as unknown as Prisma.InputJsonValue,
    timing: timing as unknown as Prisma.InputJsonValue,
    tls: (flow.tls ?? undefined) as unknown as Prisma.InputJsonValue,
    appliedRuleIds: flow.appliedRuleIds ?? [],
    mocked: flow.mocked ?? false,
    favorite: flow.favorite ?? false,
    tags: flow.tags ?? [],
    comment: flow.comment ?? null,
    startedAt: new Date(flow.startedAt),
    completedAt: flow.completedAt ? new Date(flow.completedAt) : null,
  };
}

/** Build the subset of columns that a `flow.update` patch touches. */
export function toPrismaUpdate(patch: Partial<Flow>): Prisma.FlowUncheckedUpdateInput {
  const data: Prisma.FlowUncheckedUpdateInput = {};
  if (patch.state !== undefined) data.state = patch.state;
  if (patch.protocol !== undefined) data.protocol = patch.protocol;
  if (patch.appliedRuleIds !== undefined) data.appliedRuleIds = patch.appliedRuleIds;
  if (patch.mocked !== undefined) data.mocked = patch.mocked;
  if (patch.favorite !== undefined) data.favorite = patch.favorite;
  if (patch.tags !== undefined) data.tags = patch.tags;
  if (patch.comment !== undefined) data.comment = patch.comment;
  if (patch.request !== undefined) {
    data.request = patch.request as unknown as Prisma.InputJsonValue;
    data.method = patch.request.method;
    data.url = patch.request.url;
    data.host = patch.request.host;
    data.scheme = patch.request.scheme;
    data.path = patch.request.path;
    data.reqSize = patch.request.body?.size ?? 0;
  }
  if (patch.response !== undefined) {
    data.response = patch.response as unknown as Prisma.InputJsonValue;
    data.statusCode = patch.response?.statusCode ?? null;
    data.resSize = patch.response?.body?.size ?? 0;
    const ct = contentTypeOf(patch.response, patch.request);
    if (ct) data.contentType = ct;
  }
  if (patch.timing !== undefined) {
    data.timing = patch.timing as unknown as Prisma.InputJsonValue;
    if (patch.timing.total !== undefined) data.durationMs = patch.timing.total;
  }
  if (patch.tls !== undefined) data.tls = patch.tls as unknown as Prisma.InputJsonValue;
  if (patch.completedAt !== undefined) {
    data.completedAt = patch.completedAt ? new Date(patch.completedAt) : null;
  }
  return data;
}

export function fromPrisma(row: FlowRow): Flow {
  const rawTiming = (row.timing ?? {}) as TimingEnvelope;
  const { _clientIp, _remoteIp, _error, ...timing } = rawTiming;

  const flow: Flow = {
    id: row.id,
    sessionId: row.sessionId,
    seq: row.seq,
    protocol: row.protocol as Protocol,
    state: row.state as FlowState,
    request: row.request as unknown as HttpRequest,
    timing: timing as TimingBreakdown,
    appliedRuleIds: row.appliedRuleIds ?? [],
    mocked: row.mocked,
    startedAt: row.startedAt.toISOString(),
  };
  if (row.response) flow.response = row.response as unknown as HttpResponse;
  if (row.tls) flow.tls = row.tls as unknown as TlsInfo;
  if (row.completedAt) flow.completedAt = row.completedAt.toISOString();
  if (_clientIp) flow.clientIp = _clientIp;
  if (_remoteIp) flow.remoteIp = _remoteIp;
  if (_error) flow.error = _error;
  if (row.favorite) flow.favorite = row.favorite;
  if (row.tags?.length) flow.tags = row.tags;
  if (row.comment) flow.comment = row.comment;
  return flow;
}
