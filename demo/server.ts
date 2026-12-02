/**
 * Demo server: `npm run dev`. One local process plays the partner's backend and Predyx:
 *
 *   /predyx/*   the SDK's createHandler, backed by the SDK test bridge (plus demo/sim.ts for prices,
 *               charts and resting orders). This is the part a partner writes in ~10 lines.
 *   /v1/stream/ a stand-in for the bridge's public price stream (socket.io, namespace /partner,
 *               publishable key), so the kit's live client runs against a real socket.io server.
 *   everything else: the Vite dev server with demo/index.html.
 *
 * No Predyx services, no keys, no real money.
 */
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createHandler, generateKeyPair, PredyxClient } from '@predyxcom/partner-sdk';
import { Server } from 'socket.io';
import { createServer as createVite } from 'vite';
import { createDemoBridge } from './sim.ts';

const PORT = Number(process.env.PORT ?? 5173);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEMO_USER = 'demo-user';
/** The demo's publishable key; the page passes the same one. Publishable keys are not secret. */
const PUBLISHABLE_KEY = 'pub_0123456789abcdef01234567';

const httpServer = http.createServer();
const io = new Server(httpServer, { path: '/v1/stream', transports: ['websocket'], serveClient: false });

// --------------------------------------------------------------------- the fake bridge

const sim = createDemoBridge({
  emit: (event, payload) => {
    io.of('/partner').to(String(payload.marketId)).emit(event, payload);
  },
});
const { privateKeyPem } = generateKeyPair();
const client = new PredyxClient({ keyId: 'pk_000000000000000000000000', privateKey: privateKeyPem, baseUrl: 'http://test-bridge', fetch: sim.fetch, retries: 0 });
await sim.seed(DEMO_USER);
sim.start();

// --------------------------------------------------------------------- the partner's backend

// In a real site the user comes from the partner's own session; here a cookie switches it off.
const cookies = (h: string | undefined) => Object.fromEntries((h ?? '').split(';').map((c) => c.trim().split('=')).filter((kv) => kv[0]));
const handle = createHandler({
  client,
  getUserId: (req) => {
    const raw = req.raw as http.IncomingMessage;
    return cookies(raw.headers.cookie).demo_signed_out === '1' ? null : DEMO_USER;
  },
});

async function readBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 16_384) throw new Error('body too large');
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : undefined;
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function predyxRoute(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
  let body: unknown;
  try {
    body = req.method === 'POST' ? await readBody(req) : undefined;
  } catch {
    return send(res, 400, { error: 'invalid_body' });
  }
  const query: Record<string, string> = {};
  for (const [k, v] of url.searchParams) if (!(k in query)) query[k] = v;
  const r = await handle({ method: req.method ?? 'GET', path: url.pathname.slice('/predyx'.length) || '/', query, body, headers: req.headers as Record<string, string>, raw: req });
  // A little latency makes loading states visible, as on a real network.
  await new Promise((ok) => setTimeout(ok, 120 + Math.random() * 180));
  send(res, r.status, r.body);
}

// --------------------------------------------------------------------- public price stream

io.of('/partner').use((socket, next) => {
  const key = socket.handshake.query.key;
  if (typeof key !== 'string' || !/^pub_[0-9a-f]{24}$/.test(key) || key !== PUBLISHABLE_KEY) return next(new Error('invalid_key'));
  const origin = socket.handshake.headers.origin;
  if (origin && origin.toLowerCase() !== `http://localhost:${PORT}` && origin.toLowerCase() !== `http://127.0.0.1:${PORT}`) return next(new Error('origin_denied'));
  next();
});
io.of('/partner').on('connection', (socket) => {
  const subs = new Set<string>();
  socket.on('subscribe', (msg: { marketId?: unknown }, ack?: (r: unknown) => void) => {
    const id = typeof msg?.marketId === 'string' ? msg.marketId : '';
    if (!/^[0-9a-f-]{36}$/i.test(id)) return ack?.({ ok: false, error: 'invalid_market_id' });
    if (!sim.hasMarket(id)) return ack?.({ ok: false, error: 'not_found' });
    if (subs.size >= 50 && !subs.has(id)) return ack?.({ ok: false, error: 'too_many_subscriptions' });
    subs.add(id);
    void socket.join(id);
    ack?.({ ok: true, prices: sim.pricesFor(id) });
  });
  socket.on('unsubscribe', (msg: { marketId?: unknown }, ack?: (r: unknown) => void) => {
    const id = String(msg?.marketId ?? '');
    subs.delete(id);
    void socket.leave(id);
    ack?.({ ok: true });
  });
});

// --------------------------------------------------------------------- the page

const vite = await createVite({
  configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
  root: fileURLToPath(new URL('.', import.meta.url)),
  appType: 'spa',
  server: { middlewareMode: true, hmr: { server: httpServer } },
});

httpServer.on('request', (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/predyx' || url.pathname.startsWith('/predyx/')) {
    predyxRoute(req, res, url).catch((e) => {
      console.error(e);
      if (!res.headersSent) send(res, 500, { error: 'internal_error' });
    });
    return;
  }
  if (url.pathname === '/demo/session' && req.method === 'POST') {
    const signedIn = url.searchParams.get('signedIn') !== '0';
    res.writeHead(204, { 'set-cookie': `demo_signed_out=${signedIn ? '0' : '1'}; Path=/; SameSite=Lax; HttpOnly` });
    res.end();
    return;
  }
  if (url.pathname.startsWith('/v1/stream')) return; // socket.io answers these
  vite.middlewares(req, res);
});

httpServer.listen(PORT, () => {
  console.log(`\n  Predyx UI kit demo: http://localhost:${PORT}/\n  (SDK createHandler at /predyx, test bridge, public stream at /v1/stream/; root ${ROOT})\n`);
});
