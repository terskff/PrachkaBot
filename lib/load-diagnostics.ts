export const loadEvents = [
  'ui_started', 'sdk_wait', 'sdk_ready', 'sdk_timeout', 'sdk_failed',
  'sdk_setup_failed', 'request_sent', 'request_ok', 'http_error',
  'request_timeout', 'network_error', 'invalid_response', 'request_retry',
  'load_ok', 'load_failed', 'load_cancelled',
  'boot_timeout', 'boot_script_error', 'boot_resource_error', 'boot_rejection', 'boot_mounted',
] as const;
export const sdkMethods = ['ready', 'expand', 'setHeaderColor', 'setBackgroundColor', 'haptic'] as const;
export const bootCauses = ['syntax', 'reference', 'type', 'module_fetch', 'network', 'unknown'] as const;
export type LoadEvent = {
  event: typeof loadEvents[number];
  elapsedMs: number;
  attempt?: number;
  status?: number;
  method?: typeof sdkMethods[number];
  cause?: typeof bootCauses[number];
  asset?: string;
};
export type LoadReport = {version: 1; id: string; events: LoadEvent[]};

// This identifier is telemetry only, never a session or authentication secret.
// Older Telegram WebViews may lack randomUUID, secure context, or Web Crypto.
function diagnosticId() {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  } catch { /* Keep loading independent of platform telemetry support. */ }
  const bytes = new Uint8Array(16);
  try { globalThis.crypto.getRandomValues(bytes); }
  catch { for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256); }
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

// No initData, URL, user identifiers, form values or exception messages enter this log.
export function createLoadDiagnostics() {
  const started = Date.now();
  const id = diagnosticId();
  const events: LoadEvent[] = [];
  return {
    record(event: LoadEvent['event'], fields: Omit<LoadEvent, 'event' | 'elapsedMs'> = {}) {
      events.push({event, elapsedMs: Math.min(3600000, Math.max(0, Date.now() - started)), ...fields});
      if (events.length > 40) events.shift();
    },
    snapshot(): LoadReport { return {version: 1, id, events: events.map(event => ({...event}))}; },
  };
}
export type LoadDiagnostics = ReturnType<typeof createLoadDiagnostics>;

// Accept only the documented fields, including when a caller submits extra data.
export function sanitizeLoadReport(input: unknown): LoadReport | null {
  if (!input || typeof input !== 'object') return null;
  const value = input as Record<string, unknown>;
  if (value.version !== 1 || typeof value.id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.id) ||
      !Array.isArray(value.events) || !value.events.length || value.events.length > 40) return null;
  const events: LoadEvent[] = [];
  for (const item of value.events) {
    if (!item || typeof item !== 'object') return null;
    if (!loadEvents.includes(item.event) || !Number.isInteger(item.elapsedMs) || item.elapsedMs < 0 || item.elapsedMs > 3600000) return null;
    const event: LoadEvent = {event: item.event, elapsedMs: item.elapsedMs};
    if (item.attempt !== undefined) {
      if (item.attempt !== 1 && item.attempt !== 2) return null;
      event.attempt = item.attempt;
    }
    if (item.status !== undefined) {
      if (!Number.isInteger(item.status) || item.status < 100 || item.status > 599) return null;
      event.status = item.status;
    }
    if (item.method !== undefined) {
      if (!sdkMethods.includes(item.method)) return null;
      event.method = item.method;
    }
    if (item.cause !== undefined) {
      if (!bootCauses.includes(item.cause)) return null;
      event.cause = item.cause;
    }
    if (item.asset !== undefined) {
      if (typeof item.asset !== 'string' || item.asset.length > 100 || !/^[a-zA-Z0-9_-]+\.js$/.test(item.asset)) return null;
      event.asset = item.asset;
    }
    events.push(event);
  }
  return {version: 1, id: value.id, events};
}

export async function sendLoadReport(report: LoadReport) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    await fetch('/api/diagnostics', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(report), signal: controller.signal, credentials: 'omit',
    });
  } catch { /* Reporting must never block or fail the application. */ }
  finally { clearTimeout(timer); }
}
