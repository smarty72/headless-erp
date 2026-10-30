import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { createApp } from './app.js';
import { env } from './env.js';

// Productie (bijv. EvenNode): staat er een gebouwde web-app in web/dist, dan serveert deze server die ook.
// De API staat dan onder /api en de web-app op hetzelfde adres, dus geen CORS en geen tweede app nodig.
// Lokaal (npm run dev, via tsx op de .ts-bron) draait de API zoals altijd op de root.
const webDist = fileURLToPath(new URL('../../web/dist/', import.meta.url));
const hasWeb = import.meta.url.endsWith('.js') && existsSync(`${webDist}index.html`);

function createServer() {
  if (!hasWeb) return createApp();

  // De browser krijgt de publieke Supabase-gegevens mee in de pagina; zo hoeven ze niet al bij het bouwen bekend te zijn.
  const config = JSON.stringify({ supabaseUrl: env.supabaseUrl, supabaseKey: env.supabaseKey }).replace(/</g, '\\u003c');
  const html = readFileSync(`${webDist}index.html`, 'utf8').replace('</head>', `<script>window.__VAKWERK__=${config}</script></head>`);

  const server = new Hono();
  server.route('/api', createApp());
  server.all('/api/*', (c) => c.json({ error: 'Niet gevonden' }, 404));
  server.get('/', (c) => c.html(html));
  server.get('/index.html', (c) => c.html(html));
  server.use('/assets/*', serveStatic({ root: webDist, onFound: (_path, c) => c.header('Cache-Control', 'public, max-age=31536000, immutable') }));
  // Service worker en manifest altijd vers ophalen, zodat een nieuwe versie direct bij de gebruiker komt.
  server.use('/*', serveStatic({ root: webDist, onFound: (path, c) => {
    if (/(sw\.js|\.webmanifest)$/.test(path)) c.header('Cache-Control', 'no-cache');
  } }));
  // Alle overige paden zijn routes van de web-app (bijv. /klanten/123).
  server.get('*', (c) => c.html(html));
  return server;
}

serve({ fetch: createServer().fetch, port: env.port }, (info) => {
  console.log(hasWeb ? `Vakwerk op http://localhost:${info.port} (API onder /api)` : `HeadlessERP API op http://localhost:${info.port} (spec: /openapi.json)`);
});
