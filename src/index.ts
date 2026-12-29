import { createHmac, randomBytes } from 'node:crypto';
import {
  createServer, request as httpRequest,
  type ClientRequest, type IncomingHttpHeaders, type IncomingMessage,
  type OutgoingHttpHeaders, type ServerResponse,
} from 'node:http';
import type { Socket } from 'node:net';
import type { AddressInfo } from 'node:net';

export type Version = 'from' | 'to';
export type AssetPolicy = { retain: readonly RegExp[] };
export interface StartOptions {
  /** Two distinct running HTTP servers on literal loopback addresses and explicit non-default ports. */
  from: string;
  to: string;
  /** Optional, explicit immutable asset path patterns. Default: no old asset retention. */
  assets?: AssetPolicy;
  /** Total wall-clock request budget in ms; default 30 seconds. */
  timeoutMs?: number;
  /** Max saved requests/events/errors independently. Default 2,000. */
  maxRecords?: number;
}

export type ErrorCode =
  | 'INVALID_REQUEST_TARGET' | 'INVALID_HOST' | 'UNSUPPORTED_UPGRADE'
  | 'UPSTREAM_UNAVAILABLE' | 'UPSTREAM_TIMEOUT' | 'UPSTREAM_STREAM_FAILED'
  | 'EXTERNAL_REDIRECT' | 'CLIENT_ABORTED' | 'PROXY_FAILURE';

export interface RequestEvidence {
  readonly id: number;
  readonly method: string;
  /** Per-run keyed digest. Raw path, query, headers and body are never saved. */
  readonly pathHash: string;
  readonly phase: Version;
  readonly kind: 'application' | 'asset';
  readonly startedMs: number;
  finishedMs?: number;
  status?: number;
  error?: ErrorCode;
  /** Explicit caller acknowledgment of a canceled request with a verified replacement. */
  acknowledgedBy?: number;
  readonly attempts: AttemptEvidence[];
}

export interface AttemptEvidence {
  version: Version;
  role: 'active' | 'retained';
  status?: number;
}

export interface HarnessError {
  id?: number;
  code: ErrorCode;
  atMs: number;
  acknowledgedBy?: number;
}

export type EvidenceEvent =
  | { kind: 'switch'; atMs: number; from: Version; to: Version }
  | { kind: 'request'; atMs: number; id: number; version: Version; role: 'active' | 'retained' }
  | { kind: 'response'; atMs: number; id: number; version: Version; status: number }
  | { kind: 'harness-error'; atMs: number; code: ErrorCode; id?: number }
  | { kind: 'client-abort-acknowledged'; atMs: number; id: number; retryId: number };

export interface RunEvidence {
  phase: Version;
  requests: RequestEvidence[];
  events: EvidenceEvent[];
  errors: HarnessError[];
  errorCount: number;
  /** Errors remain visible. Only separately acknowledged client cancellation is excluded. */
  unacknowledgedErrorCount: number;
  acknowledgedClientAborts: number;
  pending: number;
  truncated: boolean;
  /** Full downstream responses grouped by the phase at request start (includes retained responses). */
  completedResponsesByPhase: Readonly<Record<Version, number>>;
  /** Observed means transport was observed in both phases, not that app assertions passed. */
  outcome: 'observed' | 'unknown';
  unknownReasons: string[];
}

export interface ReleaseGapRun {
  readonly origin: string;
  readonly phase: Version;
  /** Atomically switches new requests. In-flight requests retain their initial version. */
  switchTo(version: Version): void;
  /** Returns a detached copy of bounded, privacy-minimized evidence. */
  evidence(): RunEvidence;
  /** Throws if transport evidence is incomplete; caller must separately assert app outcomes. */
  assertHealthy(): void;
  /** Explicitly acknowledge a canceled bodyless retrieval only when an exact successful retry was observed. */
  acknowledgeClientAbort(id: number, retryId: number): void;
  /** Idempotently terminates only run-owned sockets and outstanding requests. */
  close(): Promise<void>;
}

type Target = { url: URL; hostname: string; port: number };
const HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade',
]);
const DEFAULT_LIMIT = 2000;

function integer(value: number | undefined, fallback: number, min: number, max: number, label: string): number {
  const result = value ?? fallback;
  if (!Number.isInteger(result) || result < min || result > max) {
    throw new TypeError(`${label} must be an integer from ${min} to ${max}`);
  }
  return result;
}

function target(input: string): Target {
  let url: URL;
  try { url = new URL(input); } catch {
    throw new TypeError('Target must be an HTTP loopback origin with an explicit port');
  }
  if (
    typeof input !== 'string' || url.protocol !== 'http:' ||
    !['127.0.0.1', '[::1]'].includes(url.hostname) ||
    !url.port || !Number.isInteger(Number(url.port)) || Number(url.port) < 1 ||
    url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
    !/^http:\/\/(127\.0\.0\.1|\[::1\]):\d+\/?$/.test(input)
  ) {
    throw new TypeError('Target must be a literal HTTP loopback origin (127.0.0.1 or [::1]), with a non-default explicit port and no credentials, path, query or fragment');
  }
  return { url, hostname: url.hostname === '[::1]' ? '::1' : '127.0.0.1', port: Number(url.port) };
}

function headerTokens(value: string | string[] | undefined): Set<string> {
  const raw = Array.isArray(value) ? value.join(',') : value ?? '';
  return new Set(raw.split(',').map(v => v.trim().toLowerCase()).filter(Boolean));
}

function cleanHeaders(headers: IncomingHttpHeaders, isRequest = false): OutgoingHttpHeaders {
  const connectionTokens = headerTokens(headers.connection);
  const cleaned: OutgoingHttpHeaders = Object.create(null);
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (value === undefined || HOP.has(lower) || connectionTokens.has(lower)) continue;
    if (isRequest && (lower === 'host' || lower === 'forwarded' || lower.startsWith('x-forwarded-') ||
      lower === 'x-real-ip' || lower === 'via')) continue;
    cleaned[lower] = value;
  }
  return cleaned;
}

function safeMethod(method?: string): string {
  const allowed = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE', 'CONNECT']);
  return method && allowed.has(method) ? method : 'OTHER';
}

function validateRequestTarget(raw: string): boolean {
  // Only origin form. Reject encoded line breaks and path syntax ambiguous to URL parsers.
  return raw.startsWith('/') && !raw.startsWith('//') &&
    !/[\\\x00-\x20\x7f]/.test(raw) && !/%(?:0a|0d|00)/i.test(raw) && !raw.includes('#');
}

function rewriteLocation(raw: string, origin: string, targets: Record<Version, Target>): string | null {
  // Relative values remain as-is. Absolute/authority-relative redirects must be within
  // the two known local upstream origins or the public rehearsal origin.
  if (/[\x00-\x1f\x7f\\]/.test(raw)) return null;
  let location: URL;
  try { location = new URL(raw, origin); } catch { return null; }
  if (location.username || location.password) return null;
  if (location.origin === origin) return raw;
  if (location.origin === targets.from.url.origin || location.origin === targets.to.url.origin) {
    return origin + location.pathname + location.search + location.hash;
  }
  return null;
}

function assetMatcher(policy: AssetPolicy | undefined): (path: string) => boolean {
  if (!policy) return () => false;
  if (!Array.isArray(policy.retain)) throw new TypeError('assets.retain must be an array of RegExp');
  const regexes = policy.retain.map(re => {
    if (!(re instanceof RegExp)) throw new TypeError('assets.retain entries must be RegExp');
    // Cloning and stripping stateful flags makes repeated matches deterministic.
    return new RegExp(re.source, re.flags.replace(/[gy]/g, ''));
  });
  return path => regexes.some(re => re.test(path));
}

async function start(options: StartOptions): Promise<ReleaseGapRun> {
  const targets = { from: target(options.from), to: target(options.to) };
  if (targets.from.url.origin === targets.to.url.origin) throw new TypeError('from and to must be distinct origins');
  const timeout = integer(options.timeoutMs, 30_000, 100, 300_000, 'timeoutMs');
  const limit = integer(options.maxRecords, DEFAULT_LIMIT, 1, 100_000, 'maxRecords');
  const matchesAsset = assetMatcher(options.assets);
  const secret = randomBytes(32);
  const started = performance.now();
  const now = () => Math.round(performance.now() - started);
  let phase: Version = 'from';
  let origin = '';
  let closed = false;
  let closing: Promise<void> | undefined;
  let lastId = 0;
  let pending = 0;
  let truncated = false;
  let errorCount = 0;
  let acknowledgedClientAborts = 0;
  const completedResponsesByPhase: Record<Version, number> = { from: 0, to: 0 };
  const requests: RequestEvidence[] = [];
  const events: EvidenceEvent[] = [];
  const errors: HarnessError[] = [];
  const retrievalKeys = new Map<number, string>();
  const sockets = new Set<Socket>();
  const outgoing = new Set<ClientRequest>();

  function retain<T>(collection: T[], value: T) {
    if (collection.length < limit) collection.push(value);
    else truncated = true;
  }
  function event(entry: EvidenceEvent) { retain(events, entry); }
  function recordError(code: ErrorCode, record?: RequestEvidence) {
    if (record?.error) return;
    if (record) record.error = code;
    errorCount++;
    const e = record ? { id: record.id, code, atMs: now() } : { code, atMs: now() };
    retain(errors, e);
    event({ kind: 'harness-error', ...e });
  }

  const server = createServer({
    requestTimeout: timeout,
    headersTimeout: Math.min(timeout, 10_000),
    // No arbitrary upgrades or implicit DNS routing.
  }, handle);
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.on('upgrade', (_request, socket) => {
    recordError('UNSUPPORTED_UPGRADE');
    socket.end('HTTP/1.1 501 Not Implemented\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });
  server.on('connect', (_request, socket) => {
    recordError('UNSUPPORTED_UPGRADE');
    socket.end('HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });
  server.on('clientError', (_error, socket) => {
    recordError('PROXY_FAILURE');
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });

  function handle(incoming: IncomingMessage, response: ServerResponse) {
    const initialPhase = phase;
    const raw = incoming.url ?? '';
    const path = raw.split('?', 1)[0] ?? '';
    // Only bodyless retrieval may be retried, and only for explicitly immutable paths.
    const bodylessRetrieval = (incoming.method === 'GET' || incoming.method === 'HEAD') &&
      !incoming.headers['transfer-encoding'] &&
      (!incoming.headers['content-length'] || incoming.headers['content-length'] === '0');
    const isAsset = matchesAsset(path) && bodylessRetrieval;
    const record: RequestEvidence = {
      id: ++lastId, method: safeMethod(incoming.method),
      pathHash: createHmac('sha256', secret).update(path).digest('hex').slice(0, 20),
      phase: initialPhase, kind: isAsset ? 'asset' : 'application',
      startedMs: now(), attempts: [],
    };
    if (requests.length < limit && bodylessRetrieval) {
      // Exact raw request-target matching for an explicit cancellation acknowledgment.
      // No raw target or digest is exported as evidence.
      retrievalKeys.set(record.id, createHmac('sha256', secret).update(raw).digest('hex'));
    }
    retain(requests, record);
    pending++;
    let finished = false;
    let upstream: ClientRequest | undefined;
    const finish = () => {
      if (finished) return;
      finished = true;
      record.finishedMs = now();
      pending--;
      clearTimeout(budget);
    };
    const fail = (code: ErrorCode, status = 502) => {
      if (finished) return;
      recordError(code, record);
      upstream?.destroy();
      incoming.unpipe();
      incoming.resume();
      if (!response.headersSent && !response.destroyed) {
        response.writeHead(status, {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'no-store',
          'x-releasegap-error': code,
        });
        response.end('ReleaseGap could not observe this request: ' + code);
      } else response.destroy();
      finish();
    };
    const budget = setTimeout(() => fail('UPSTREAM_TIMEOUT', 504), timeout);
    budget.unref();
    incoming.on('aborted', () => fail('CLIENT_ABORTED'));
    incoming.on('error', () => fail('CLIENT_ABORTED'));
    response.on('error', () => fail('CLIENT_ABORTED'));
    response.once('close', () => {
      if (!finished && !response.writableFinished) fail('CLIENT_ABORTED');
      else finish();
    });
    response.once('finish', finish);

    if (closed) { fail('PROXY_FAILURE', 503); return; }
    if (!validateRequestTarget(raw)) { fail('INVALID_REQUEST_TARGET', 400); return; }
    if (incoming.headers.host?.toLowerCase() !== new URL(origin).host.toLowerCase()) {
      fail('INVALID_HOST', 400); return;
    }

    const headers = cleanHeaders(incoming.headers, true);
    // Framework Origin/Host checks depend on the browser-visible origin, not the
    // upstream port. Never trust caller-provided forwarding metadata.
    headers.host = new URL(origin).host;
    headers['x-forwarded-host'] = headers.host;
    headers['x-forwarded-proto'] = 'http';
    headers['x-forwarded-port'] = new URL(origin).port;

    try {
      attempt(initialPhase, 'active');
    } catch {
      fail('PROXY_FAILURE');
    }

    function attempt(version: Version, role: 'active' | 'retained') {
      if (finished) return;
      const t = targets[version];
      const entry: AttemptEvidence = { version, role };
      record.attempts.push(entry);
      event({ kind: 'request', atMs: now(), id: record.id, version, role });
      const outbound = httpRequest({
        hostname: t.hostname,
        port: t.port,
        path: raw,
        method: incoming.method,
        headers,
        // One dedicated upstream connection per request: deterministic ownership.
        agent: false,
      });
      upstream = outbound;
      outgoing.add(outbound);
      outbound.once('close', () => outgoing.delete(outbound));
      outbound.on('error', () => {
        if (outbound !== upstream || finished) return;
        fail('UPSTREAM_UNAVAILABLE');
      });
      outbound.once('response', upstreamResponse => {
        if (finished) { upstreamResponse.destroy(); return; }
        const code = upstreamResponse.statusCode ?? 502;
        entry.status = code;
        event({ kind: 'response', atMs: now(), id: record.id, status: code, version });
        upstreamResponse.on('error', () => {
          if (outbound === upstream && !finished) fail('UPSTREAM_STREAM_FAILED');
        });
        upstreamResponse.on('aborted', () => {
          if (outbound === upstream && !finished) fail('UPSTREAM_STREAM_FAILED');
        });
        if (initialPhase === 'to' && role === 'active' && isAsset && (code === 404 || code === 410)) {
          // Do not inspect body. Only immutable caller-allowlisted bodyless requests
          // may be sent twice. Keep a separate record of both attempts.
          upstreamResponse.resume();
          try { attempt('from', 'retained'); } catch { fail('PROXY_FAILURE'); }
          return;
        }
        const responseHeaders = cleanHeaders(upstreamResponse.headers);
        const location = responseHeaders.location;
        if (typeof location === 'string') {
          const rewritten = rewriteLocation(location, origin, targets);
          if (rewritten === null) { upstreamResponse.resume(); fail('EXTERNAL_REDIRECT'); return; }
          responseHeaders.location = rewritten;
        }
        // Meta refresh and JS navigation are application behavior (not sandboxed).
        // Explicit Refresh response headers are not followed by the harness.
        if (responseHeaders.refresh !== undefined) {
          upstreamResponse.resume();
          fail('EXTERNAL_REDIRECT');
          return;
        }
        // Both application error responses and successful responses are evidence.
        // Only count a phase response after the full downstream write.
        response.once('finish', () => { completedResponsesByPhase[initialPhase]++; });
        record.status = code;
        try {
          response.writeHead(code, responseHeaders);
          upstreamResponse.pipe(response);
        } catch {
          upstreamResponse.destroy();
          fail('PROXY_FAILURE');
        }
      });
      if (role === 'active') incoming.pipe(outbound);
      else outbound.end();
    }
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  server.on('error', () => recordError('PROXY_FAILURE'));
  // A literal IPv4 listening address. Never bind an externally accessible interface.
  origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  if (targets.from.url.origin === origin || targets.to.url.origin === origin) {
    // A user supplied an unused target port and the OS assigned it to our listener.
    await close();
    throw new Error('Proxy port conflicts with an upstream target; start both upstreams first');
  }

  function evidence(): RunEvidence {
    const unknownReasons: string[] = [];
    if (errorCount > acknowledgedClientAborts) unknownReasons.push('unacknowledged harness errors');
    if (truncated) unknownReasons.push('evidence truncated');
    if (pending > 0) unknownReasons.push('requests still pending');
    if (completedResponsesByPhase.from === 0) unknownReasons.push('no completed response in from phase');
    if (completedResponsesByPhase.to === 0) unknownReasons.push('no completed response in to phase');
    return structuredClone({
      phase, requests, events, errors, errorCount,
      unacknowledgedErrorCount: errorCount - acknowledgedClientAborts, acknowledgedClientAborts,
      pending, truncated, completedResponsesByPhase,
      outcome: unknownReasons.length > 0 ? 'unknown' : 'observed', unknownReasons,
    });
  }
  function acknowledgeClientAbort(id: number, retryId: number) {
    const canceled = requests.find(r => r.id === id);
    const retry = requests.find(r => r.id === retryId);
    const error = errors.find(e => e.id === id && e.code === 'CLIENT_ABORTED');
    const key = retrievalKeys.get(id);
    if (!canceled || !retry || !error || canceled.error !== 'CLIENT_ABORTED' ||
        canceled.finishedMs === undefined || retry.finishedMs === undefined ||
        !key || key !== retrievalKeys.get(retryId) || canceled.phase !== retry.phase ||
        canceled.method !== retry.method || retry.id <= canceled.id ||
        retry.finishedMs < canceled.finishedMs || retry.error !== undefined ||
        retry.status === undefined || retry.status < 200 || retry.status >= 400) {
      throw new Error('Client abort acknowledgment requires a subsequently started, completed successful retry of the same bodyless GET/HEAD request in the same phase');
    }
    if (canceled.acknowledgedBy !== undefined) {
      if (canceled.acknowledgedBy !== retryId) throw new Error('Client abort was already acknowledged with another retry');
      return;
    }
    canceled.acknowledgedBy = retryId;
    error.acknowledgedBy = retryId;
    acknowledgedClientAborts++;
    event({ kind: 'client-abort-acknowledged', atMs: now(), id, retryId });
  }
  function switchTo(version: Version) {
    if (closed) throw new Error('ReleaseGap run is closed');
    if (version !== 'from' && version !== 'to') throw new TypeError('Version must be from or to');
    if (version === phase) return;
    const previous = phase;
    phase = version;
    event({ kind: 'switch', atMs: now(), from: previous, to: version });
  }
  function close(): Promise<void> {
    if (closing) return closing;
    closed = true;
    closing = new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      for (const outbound of outgoing) outbound.destroy();
      for (const socket of sockets) socket.destroy();
    });
    return closing;
  }
  return {
    origin, get phase() { return phase; }, switchTo, evidence, acknowledgeClientAbort,
    assertHealthy() {
      const report = evidence();
      if (report.outcome === 'unknown') {
        throw new Error('ReleaseGap transport not proven: ' + report.unknownReasons.join('; '));
      }
    },
    close,
  };
}

export const releaseGap = Object.freeze({ start });
