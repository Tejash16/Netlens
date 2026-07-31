/**
 * Wire protocol between agent <-> backend <-> browser.
 *
 * There are two socket surfaces:
 *   /agent  — the desktop agent connects here and pushes captured flows,
 *             receives rule/breakpoint updates. Authenticated by pairing token.
 *   /stream — the browser connects here (per session) and receives a
 *             fan-out of flow events, sends breakpoint resumes + control msgs.
 *
 * Both use the same tagged-union envelope so a single codec serves both.
 */

import type { Flow, WebSocketMessage } from './flow.js';
import type { ArmedBreakpoint, BreakpointEdit, Rule, RulePhase } from './rules.js';

export type WireVersion = 1;

// Agent -> Backend
export type AgentToBackend =
  | {
      t: 'agent.hello';
      version: WireVersion;
      agentId: string;
      platform: string;
      pairingToken: string;
      /** agent's detected LAN IPv4 (for phone proxy setup), if known */
      lanIp?: string;
      /** port the local proxy listens on */
      proxyPort?: number;
    }
  | { t: 'flow.start'; flow: Flow }
  | { t: 'flow.update'; flowId: string; patch: Partial<Flow> }
  | { t: 'flow.complete'; flow: Flow }
  | { t: 'ws.message'; message: WebSocketMessage }
  | { t: 'breakpoint.hit'; flowId: string; phase: RulePhase; flow: Flow }
  | { t: 'agent.stats'; captured: number; droppedBackpressure: number; memBytes: number }
  | { t: 'agent.error'; code: string; message: string };

// Backend -> Agent
export type BackendToAgent =
  | { t: 'agent.welcome'; sessionId: string; heartbeatMs: number }
  | { t: 'rules.sync'; rules: Rule[] }
  | { t: 'breakpoint.resume'; edit: BreakpointEdit }
  | { t: 'breakpoint.config'; enabled: boolean; armed: ArmedBreakpoint[] }
  | { t: 'agent.command'; command: 'pause' | 'resume' | 'clear' | 'shutdown' };

// Backend -> Browser (fan-out)
export type BackendToBrowser =
  | { t: 'stream.hello'; sessionId: string }
  | { t: 'flow.start'; flow: Flow }
  | { t: 'flow.update'; flowId: string; patch: Partial<Flow> }
  | { t: 'flow.complete'; flow: Flow }
  | { t: 'ws.message'; message: WebSocketMessage }
  | { t: 'breakpoint.hit'; flowId: string; phase: RulePhase; flow: Flow }
  | {
      t: 'agent.status';
      online: boolean;
      stats?: { captured: number; memBytes: number };
      /** where the phone should point its proxy; null when unknown/offline */
      proxy?: { host: string | null; port: number | null };
    };

// Browser -> Backend
export type BrowserToBackend =
  | { t: 'stream.subscribe'; sessionId: string; token: string }
  | { t: 'breakpoint.resume'; edit: BreakpointEdit }
  | { t: 'breakpoint.config'; enabled: boolean; armed: ArmedBreakpoint[] }
  | { t: 'control'; command: 'pause' | 'resume' | 'clear' };

export type WireMessage =
  | AgentToBackend
  | BackendToAgent
  | BackendToBrowser
  | BrowserToBackend;
