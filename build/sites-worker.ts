import { bufferApiRequest } from '../lib/request-body';
import * as appApi from '../app/api/app/route';
import * as telegramApi from '../app/api/telegram/route';
import handler from "vinext/server/fetch-handler";
import { runWithConnectorBinding } from "../lib/connector-context";
import type { ConnectorBinding } from "../lib/connector-contract.mjs";

export default {
  async fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext<{ CONNECTORS?: ConnectorBinding }>) {
    const pathname = new URL(request.url).pathname;
    if (pathname.startsWith('/api/') && request.body) {
      const buffered = await bufferApiRequest(request);
      if (buffered instanceof Response) return buffered;
      request = buffered;
    }
    if (pathname === '/api/app') {
      if (request.method === 'GET') return appApi.GET(request);
      if (request.method === 'POST') return appApi.POST(request);
      return new Response('Method not allowed', { status: 405 });
    }
    if (pathname === '/api/telegram') {
      if (request.method === 'GET') return telegramApi.GET(request);
      if (request.method === 'POST') return telegramApi.POST(request);
      return new Response('Method not allowed', { status: 405 });
    }
    let binding = ctx.props?.CONNECTORS;
    // Local preview emulates the same request-scoped capability. This branch and
    // the auxiliary service binding are absent from production builds.
    if (import.meta.env.DEV && !binding && env.CONNECTORS) {
      const preview = env.CONNECTORS;
      const expiresAt = Date.now() + 60_000;
      binding = {
        async getContext() {
          if (Date.now() >= expiresAt) return { status: "request_context_expired" };
          return preview.getContext?.() ?? { status: "binding_unavailable" };
        },
        async invoke(connectorId, actionName, args) {
          if (Date.now() >= expiresAt) {
            return { status: "request_context_expired", message: "This request has expired. Please try again." };
          }
          return preview.invoke(connectorId, actionName, args);
        },
      };
    }
    const response = await runWithConnectorBinding(binding, () => handler.fetch(request, env, ctx));
    if (response.headers.get('content-type')?.includes('text/html')) {
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'no-store');
      // React SSR also emits modulepreloads independently of Vite's setting.
      // Avoid WebKit's persistent failed-preload cache; normal imports remain.
      return new HTMLRewriter().on('link[rel="modulepreload"]', {
        element(element) { element.remove(); },
      }).transform(new Response(response.body, {status: response.status, statusText: response.statusText, headers}));
    }
    return response;
  },
};

