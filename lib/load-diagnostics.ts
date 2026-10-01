export const loadEvents = [
  'ui_started', 'sdk_wait', 'sdk_ready', 'sdk_timeout', 'sdk_failed',
  'sdk_setup_failed', 'request_sent', 'request_ok', 'http_error',
  'request_timeout', 'network_error', 'invalid_response', 'request_retry',
  'load_ok', 'load_failed', 'load_cancelled',
] as const;
export const sdkMethods = ['ready', 'expand', 'setHeaderColor', 'setBackgroundColor', 'haptic'] as const;
export type LoadEvent = {
  event: typeof loadEvents[number];
  elapsedMs: number;
  attempt?: number;
  status?: number;
  method?: typeof sdkMethods[number];
};
export type LoadReport = {version: 1; id: string; events: LoadEvent[]};

// No initData, URL, user identifiers, form values or exception messages enter this log.
export function createLoadDiagnostics() {
  const started = Date.now();
  const id = crypto.randomUUID();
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
