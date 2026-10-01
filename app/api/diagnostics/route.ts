import {sanitizeLoadReport} from '@/lib/load-diagnostics';

export const dynamic = 'force-dynamic';
const MAX_BYTES = 8192;
const response = (status: number) => new Response(null, {status, headers: {'Cache-Control': 'no-store'}});

// Startup failures can happen before Telegram is available. This endpoint is
// intentionally anonymous, strictly bounded, and has no database access.
export async function POST(request: Request) {
  const publicURL = new URL(request.url);
  // Nginx terminates HTTPS and forwards HTTP to Wrangler. It supplies the
  // original scheme so the browser's HTTPS Origin is compared correctly.
  const forwardedProto = request.headers.get('x-forwarded-proto');
  if (forwardedProto === 'https' || forwardedProto === 'http') publicURL.protocol = forwardedProto + ':';
  if (request.headers.get('sec-fetch-site') === 'cross-site' ||
      (request.headers.get('origin') && request.headers.get('origin') !== publicURL.origin)) return response(403);
  if (!request.headers.get('content-type')?.startsWith('application/json')) return response(415);
  if (Number(request.headers.get('content-length')) > MAX_BYTES) return response(413);
  const reader = request.body?.getReader();
  if (!reader) return response(400);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) { await reader.cancel(); return response(413); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const report = sanitizeLoadReport(JSON.parse(new TextDecoder().decode(bytes)));
    if (!report) return response(400);
    console.info('app_loading', JSON.stringify(report));
    return response(204);
  } catch { return response(400); }
  finally { reader.releaseLock(); }
}
