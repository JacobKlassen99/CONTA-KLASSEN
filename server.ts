import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_ACTIONS = new Set([
  'health',
  'auth.status',
  'auth.login',
  'auth.session',
  'auth.logout',
  'auth.changePin',
  'app.bootstrap',
  'config.get',
  'config.update',
  'gestiones.list',
  'gestiones.select',
  'cuentas.list',
  'cuentas.get',
  'cuentas.create',
  'cuentas.update',
  'cuentas.delete',
  'cuentas.favorite',
  'cuentas.reorder',
  'tc.get',
  'tc.history',
  'contabilidad.list',
  'contabilidad.get',
  'contabilidad.preview',
  'contabilidad.create',
  'contabilidad.update',
  'contabilidad.delete',
  'contabilidad.duplicate',
  'historico.preview',
  'historico.update',
  'historico.delete',
  'reportes.resultados',
  'reportes.balance',
  'reportes.mayor',
  'reportes.comprobacion',
  'reportes.mensuales',
  'iglesia.summary',
  'iglesia.obligations',
  'iglesia.list',
  'iglesia.pay',
  'conciliacion.list',
  'conciliacion.get',
  'conciliacion.create',
  'conciliacion.verify',
  'conciliacion.close',
  'plantillas.save',
  'plantillas.delete',
  'recurrentes.list',
  'recurrentes.create',
  'recurrentes.generate',
  'recurrentes.status',
  'pendientes.update',
  'pendientes.confirm',
  'pendientes.confirmAll',
  'pendientes.skip',
  'sync.manifest',
  'sync.snapshot',
  'sync.changes',
]);

const COOKIE_NAME = 'ck_session';
const UPSTREAM_TIMEOUT_MS = 25000;

function parseCookies(cookieHeader?: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function isAllowedGasUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return host === 'script.google.com' || host.endsWith('.googleusercontent.com') || host.endsWith('.google.com');
  } catch {
    return false;
  }
}

function buildCookieHeader(token: string | null): string {
  if (!token) {
    return `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=0`;
  }
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=2592000`;
}

function extractTokenFromResponse(parsed: Record<string, unknown>): string | null {
  if (typeof parsed.token === 'string' && parsed.token.trim()) {
    return parsed.token.trim();
  }
  const data = parsed.data as Record<string, unknown> | undefined;
  if (data && typeof data === 'object') {
    if (typeof data.token === 'string' && data.token.trim()) {
      return data.token.trim();
    }
    const session = data.session as Record<string, unknown> | undefined;
    if (session && typeof session === 'object' && typeof session.token === 'string' && session.token.trim()) {
      return session.token.trim();
    }
  }
  return null;
}

function normalizeUpstreamResponse(parsed: Record<string, unknown>): Record<string, unknown> {
  if (parsed.ok === true) {
    return parsed;
  }
  const rawError = parsed.error;
  let message = 'Error en la respuesta del backend.';
  let code = typeof parsed.code === 'string' ? parsed.code : undefined;

  if (typeof rawError === 'string' && rawError.trim()) {
    message = rawError.trim();
  } else if (rawError && typeof rawError === 'object') {
    const errObj = rawError as Record<string, unknown>;
    if (typeof errObj.message === 'string' && errObj.message.trim()) {
      message = errObj.message.trim();
    }
    if (typeof errObj.code === 'string' && errObj.code.trim()) {
      code = errObj.code.trim();
    }
  }

  return {
    ok: false,
    error: message,
    ...(code ? { code } : {}),
    version: typeof parsed.version === 'string' ? parsed.version : null,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  app.post('/api/backend', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');

    if (req.get('X-Requested-With') !== 'ContaKlassen') {
      res.status(403).json({ ok: false, error: 'Origen de solicitud no permitido.', code: 'FORBIDDEN_ORIGIN', version: null });
      return;
    }

    const gasUrl = process.env.GAS_URL?.trim();
    const apiKey = process.env.CK_API_KEY?.trim();

    if (!gasUrl) {
      res.status(503).json({
        ok: false,
        error: 'Falta configurar la variable de entorno del servidor GAS_URL.',
        code: 'MISSING_GAS_URL',
        version: null,
      });
      return;
    }

    if (!apiKey) {
      res.status(503).json({
        ok: false,
        error: 'Falta configurar la variable secreta CK_API_KEY en el servidor.',
        code: 'MISSING_API_KEY',
        version: null,
      });
      return;
    }

    if (!isAllowedGasUrl(gasUrl)) {
      res.status(500).json({
        ok: false,
        error: 'La URL configurada en GAS_URL no es un destino HTTPS válido de Google Apps Script.',
        code: 'INVALID_BACKEND_URL',
        version: null,
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      action?: unknown;
      payload?: unknown;
      token?: unknown;
    };

    const action = typeof body.action === 'string' ? body.action.trim() : '';
    if (!action || !ALLOWED_ACTIONS.has(action)) {
      res.status(400).json({ ok: false, error: 'Acción no permitida o inválida.', code: 'INVALID_ACTION', version: null });
      return;
    }

    const cookies = parseCookies(req.headers.cookie);
    const incomingToken =
      typeof body.token === 'string' && body.token.trim().length > 0
        ? body.token.trim()
        : cookies[COOKIE_NAME] || null;

    const payload =
      body.payload !== undefined && body.payload !== null && typeof body.payload === 'object'
        ? body.payload
        : {};

    try {
      const upstreamResponse = await fetch(gasUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          apiKey,
          action,
          payload,
          token: incomingToken,
        }),
        redirect: 'follow',
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });

      const rawText = await upstreamResponse.text();
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        res.status(502).json({
          ok: false,
          error: 'El backend de Google Apps Script devolvió una respuesta que no es JSON válido.',
          code: 'INVALID_UPSTREAM_RESPONSE',
          version: null,
        });
        return;
      }

      const normalized = normalizeUpstreamResponse(parsed);

      if (action === 'auth.login' && normalized.ok === true) {
        const sessionToken = extractTokenFromResponse(parsed);
        if (sessionToken) {
          res.setHeader('Set-Cookie', buildCookieHeader(sessionToken));
        }
      } else if (action === 'auth.logout') {
        res.setHeader('Set-Cookie', buildCookieHeader(null));
      } else if (action === 'auth.session' && normalized.ok === false) {
        res.setHeader('Set-Cookie', buildCookieHeader(null));
      }

      res.status(upstreamResponse.ok ? 200 : upstreamResponse.status).json(normalized);
    } catch (err) {
      const isTimeout = err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError');
      res.status(isTimeout ? 504 : 502).json({
        ok: false,
        error: isTimeout
          ? 'El backend de Google Apps Script tardó demasiado en responder. Intente nuevamente.'
          : 'No se pudo establecer conexión con el backend de Google Apps Script.',
        code: isTimeout ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNREACHABLE',
        version: null,
      });
    }
  });

  app.all('/api/backend', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(405).json({ ok: false, error: 'Method not allowed', version: null });
  });

  const httpServer = http.createServer(app);
  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`CONTA KLASSEN server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
