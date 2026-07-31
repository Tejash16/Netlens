import { Injectable } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import type { ArmedBreakpoint, BackendToBrowser, BreakpointEdit } from '@netlens/shared';

/** Master breakpoint switch + armed set, pushed browser -> agent verbatim. */
export interface BreakpointConfig {
  enabled: boolean;
  armed: ArmedBreakpoint[];
}

/**
 * In-process pub/sub that decouples the two gateways.
 *
 *   AgentGateway  --(flow/breakpoint events)-->  bus  -->  StreamGateway
 *   StreamGateway --(breakpoint.resume/control)-> bus  -->  AgentGateway
 *
 * Keeping the gateways from importing each other avoids a circular dependency
 * and gives us one clean seam to swap for Redis pub/sub when we scale the API
 * horizontally (each pod subscribes to the same channels; agent affinity is
 * handled by the AgentRegistry which would then become Redis-backed).
 */
@Injectable()
export class RealtimeBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    // fan-out to many browser sockets per session; lift the default cap
    this.emitter.setMaxListeners(0);
  }

  // --- backend -> browser (per session) ----------------------------------

  publishToSession(sessionId: string, msg: BackendToBrowser): void {
    this.emitter.emit(`session:${sessionId}`, msg);
  }

  onSessionMessage(sessionId: string, handler: (msg: BackendToBrowser) => void): () => void {
    const channel = `session:${sessionId}`;
    this.emitter.on(channel, handler);
    return () => this.emitter.off(channel, handler);
  }

  // --- browser -> agent (per workspace, routed by AgentRegistry) ----------

  requestBreakpointResume(workspaceId: string, edit: BreakpointEdit): void {
    this.emitter.emit(`ws-resume:${workspaceId}`, edit);
  }

  onBreakpointResume(workspaceId: string, handler: (edit: BreakpointEdit) => void): () => void {
    const channel = `ws-resume:${workspaceId}`;
    this.emitter.on(channel, handler);
    return () => this.emitter.off(channel, handler);
  }

  sendControl(workspaceId: string, command: 'pause' | 'resume' | 'clear'): void {
    this.emitter.emit(`ws-control:${workspaceId}`, command);
  }

  onControl(workspaceId: string, handler: (command: 'pause' | 'resume' | 'clear') => void): () => void {
    const channel = `ws-control:${workspaceId}`;
    this.emitter.on(channel, handler);
    return () => this.emitter.off(channel, handler);
  }

  requestBreakpointConfig(workspaceId: string, config: BreakpointConfig): void {
    this.emitter.emit(`ws-bpconfig:${workspaceId}`, config);
  }

  onBreakpointConfig(workspaceId: string, handler: (config: BreakpointConfig) => void): () => void {
    const channel = `ws-bpconfig:${workspaceId}`;
    this.emitter.on(channel, handler);
    return () => this.emitter.off(channel, handler);
  }
}
