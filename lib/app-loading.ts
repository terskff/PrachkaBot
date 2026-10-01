import type {LoadDiagnostics} from './load-diagnostics.ts';

export type TelegramApp = {
  initData: string;
  ready: () => void;
  expand: () => void;
  setHeaderColor: (color: string) => void;
  setBackgroundColor: (color: string) => void;
  HapticFeedback?: {notificationOccurred: (type: string) => void};
};
export const telegram = () => (window as unknown as {Telegram?: {WebApp?: TelegramApp}}).Telegram?.WebApp;
export const SDK_TIMEOUT_MS = 8000;
export const SCHEDULE_TIMEOUT_MS = 15000;
export const SCHEDULE_ERROR = 'Не удалось загрузить расписание. Проверьте интернет и попробуйте ещё раз.';
const SDK_ERROR = 'Не удалось загрузить Telegram. Проверьте интернет и попробуйте ещё раз. Если ошибка повторяется, закройте приложение и откройте его снова.';

class LoadingError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable = false) { super(message); this.retryable = retryable; }
}
let sdkPromise: Promise<TelegramApp> | null = null;

export function waitForTelegram(timeoutMs = SDK_TIMEOUT_MS): Promise<TelegramApp> {
  const existing = telegram();
  if (existing && typeof existing.initData === 'string') return Promise.resolve(existing);
  if (sdkPromise) return sdkPromise;
  const pending = new Promise<TelegramApp>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://telegram.org/js/telegram-web-app.js?63';
    script.async = true;
    let settled = false;
    const finish = (timedOut = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      script.onload = script.onerror = null;
      const app = telegram();
      if (app && typeof app.initData === 'string') resolve(app);
      else {
        script.remove();
        reject(new LoadingError(timedOut ? 'sdk_timeout' : 'sdk_failed'));
      }
    };
    const timer = setTimeout(() => finish(true), timeoutMs);
    script.onload = () => finish();
    script.onerror = () => finish();
    document.head.appendChild(script);
  });
  sdkPromise = pending;
  // A manual retry may create a fresh script after an error or timeout.
  void pending.then(() => { sdkPromise = null; }, () => { sdkPromise = null; });
  return pending;
}

const configured = new WeakSet<TelegramApp>();
export function configureTelegram(app: TelegramApp, diagnostics: LoadDiagnostics) {
  if (configured.has(app)) return;
  configured.add(app);
  for (const method of ['ready', 'expand', 'setHeaderColor', 'setBackgroundColor'] as const) {
    try {
      if (method === 'ready' || method === 'expand') app[method]();
      else app[method]('#f5f7fb');
    } catch { diagnostics.record('sdk_setup_failed', {method}); }
  }
}
export function notifySuccess(diagnostics: LoadDiagnostics) {
  try { telegram()?.HapticFeedback?.notificationOccurred('success'); }
  catch { diagnostics.record('sdk_setup_failed', {method: 'haptic'}); }
}

// Covers the entire operation, including reading the response body. The race also
// settles when a transport ignores AbortSignal, and removes all timers/listeners.
async function bounded<T>(operation: (signal: AbortSignal) => Promise<T>, timeoutMs: number, parent: AbortSignal): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel = () => {};
  const deadline = new Promise<never>((_, reject) => {
    cancel = () => { reject(new DOMException('Cancelled', 'AbortError')); controller.abort(); };
    if (parent.aborted) { cancel(); return; }
    parent.addEventListener('abort', cancel, {once: true});
    timer = setTimeout(() => { reject(new LoadingError('request_timeout', true)); controller.abort(); }, timeoutMs);
  });
  try {
    if (parent.aborted) return await deadline;
    return await Promise.race([deadline, operation(controller.signal)]);
  } finally { clearTimeout(timer); parent.removeEventListener('abort', cancel); }
}

export async function loadSchedule<T>({signal, diagnostics, validate, sdkTimeoutMs = SDK_TIMEOUT_MS, requestTimeoutMs = SCHEDULE_TIMEOUT_MS}: {
  signal: AbortSignal;
  diagnostics: LoadDiagnostics;
  validate: (data: unknown) => data is T;
  sdkTimeoutMs?: number;
  requestTimeoutMs?: number;
}): Promise<T> {
  diagnostics.record('sdk_wait');
  let app: TelegramApp;
  try {
    app = await bounded(() => waitForTelegram(sdkTimeoutMs), sdkTimeoutMs + 100, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    diagnostics.record(error instanceof Error && error.message === 'sdk_timeout' ? 'sdk_timeout' : 'sdk_failed');
    throw new LoadingError(SDK_ERROR);
  }
  diagnostics.record('sdk_ready');
  configureTelegram(app, diagnostics);
  for (const attempt of [1, 2]) {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    diagnostics.record('request_sent', {attempt});
    try {
      const result = await bounded(async requestSignal => {
        let response: Response;
        try {
          response = await fetch('/api/app', {
            headers: {'x-telegram-init-data': app.initData}, cache: 'no-store', signal: requestSignal,
          });
        } catch (error) {
          if (requestSignal.aborted) throw error;
          diagnostics.record('network_error', {attempt});
          throw new LoadingError(SCHEDULE_ERROR, true);
        }
        if (!response.ok) {
          diagnostics.record('http_error', {attempt, status: response.status});
          const retryable = response.status >= 500 || response.status === 408;
          let message = SCHEDULE_ERROR;
          if (!retryable) {
            try { const body = await response.json() as {error?: unknown}; if (typeof body.error === 'string') message = body.error; }
            catch { if (requestSignal.aborted) throw new DOMException('Cancelled', 'AbortError'); }
          }
          throw new LoadingError(message, retryable);
        }
        let data: unknown;
        try { data = await response.json(); }
        catch (error) {
          if (requestSignal.aborted) throw error;
          diagnostics.record('invalid_response', {attempt});
          throw new LoadingError(SCHEDULE_ERROR, true);
        }
        if (!validate(data)) {
          diagnostics.record('invalid_response', {attempt});
          throw new LoadingError(SCHEDULE_ERROR, true);
        }
        return data;
      }, requestTimeoutMs, signal);
      diagnostics.record('request_ok', {attempt});
      return result;
    } catch (error) {
      if (signal.aborted) throw error;
      if (error instanceof Error && error.message === 'request_timeout') diagnostics.record('request_timeout', {attempt});
      if (attempt === 1 && error instanceof LoadingError && error.retryable) {
        diagnostics.record('request_retry', {attempt: 2});
        continue;
      }
      throw new LoadingError(error instanceof LoadingError && error.message !== 'request_timeout' ? error.message : SCHEDULE_ERROR);
    }
  }
  throw new LoadingError(SCHEDULE_ERROR);
}
