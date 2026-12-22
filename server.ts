import {reviewCategory} from './src/utils/reviewCategories.ts';
import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AuthorizedActor } from './server/firebaseAuthz.ts';
import {
  AuthzError,
  authorizePrivilegedRequest,
  createSlidingWindowRateLimiter,
  isCategoryAuthorized,
} from './server/firebaseAuthz.ts';
import {
  GEMINI_PDF_PARSER_MODEL,
  normalizeCategoryId,
  parseCataloguePageWithGemini,
  resolveSafeExtractedImagePath,
  validateExtractedImageBuffer,
} from './server/geminiPdfParser.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT =
  path.basename(__dirname) === 'dist-server'
    ? path.resolve(__dirname, '..')
    : __dirname;
const PORT = Number(process.env.PORT || 3000);
const IS_PROD =
  process.env.NODE_ENV === 'production' || path.basename(__dirname) === 'dist-server';

function resolveWritableExtractedDir(): string {
  const preferred = path.resolve(APP_ROOT, 'public', 'images', 'extracted');
  try {
    fs.mkdirSync(preferred, { recursive: true });
    return preferred;
  } catch {
    const fallback = path.join(os.tmpdir(), 'walldecor99-extracted');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

const EXTRACTED_IMAGES_DIR = resolveWritableExtractedDir();

const geminiRateLimiter = createSlidingWindowRateLimiter({
  maxRequests: 30,
  windowMs: 60_000,
});

const assetUploadRateLimiter = createSlidingWindowRateLimiter({
  maxRequests: 60,
  windowMs: 60_000,
});

function classifyGeminiHttpError(err: unknown): { status: number; message: string } {
  const customStatus =
    err && typeof err === 'object' && 'statusCode' in err && typeof (err as { statusCode?: unknown }).statusCode === 'number'
      ? (err as { statusCode: number }).statusCode
      : null;

  const rawMsg = err instanceof Error ? err.message : String(err);
  const lower = rawMsg.toLowerCase();

  if (customStatus) {
    return { status: customStatus, message: rawMsg };
  }
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      message: 'Gemini API key was rejected. Please verify GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message: 'Gemini API rate limit or quota reached. Please wait a moment and retry.',
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 404,
      message: `Requested Gemini model (${GEMINI_PDF_PARSER_MODEL}) was unavailable. Please retry shortly.`,
    };
  }
  return {
    status: 500,
    message: rawMsg || 'Unexpected server error while parsing PDF page with Gemini.',
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Serve extracted PDF swatch & room preview images immediately in dev and prod
  app.use(
    '/images/extracted',
    express.static(EXTRACTED_IMAGES_DIR, {
      maxAge: '7d',
      fallthrough: true,
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    })
  );

  // JSON parser scoped to /api routes with generous cap for rendered PDF page PNG/JPEG base64
  app.use('/api', express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
      model: GEMINI_PDF_PARSER_MODEL,
    });
  });

  // Protected Gemini multimodal PDF page parser endpoint (Admin or Active Staff + Category Check)
  app.post('/api/gemini/parse-pdf-page', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const context =
      body && typeof body === 'object' && body.context && typeof body.context === 'object'
        ? (body.context as Record<string, string | undefined>)
        : undefined;
    const requestedCategoryId =
      typeof context?.defaultCategoryId === 'string' && context.defaultCategoryId.trim()
        ? normalizeCategoryId(context.defaultCategoryId)
        : undefined;

    let actor: AuthorizedActor;
    try {
      actor = await authorizePrivilegedRequest(req.headers.authorization, {
        requiredCategoryId: requestedCategoryId,
        smartReview: context?.mode === 'v12-review',
        requireExplicitCategoryForScopedStaff: true,
      });
    } catch (authErr) {
      const status = authErr instanceof AuthzError ? authErr.statusCode : 401;
      const msg = authErr instanceof Error ? authErr.message : 'Unauthorized request.';
      res.status(status).json({ error: msg });
      return;
    }

    if (context?.mode === 'v12-review') {
      const category = reviewCategory(context.defaultCategoryId);
      if (!category) {
        res.status(400).json({error:'Unsupported Smart Review category.'});
        return;
      }
      context.defaultCategoryId = category;
    }
    const rateCheck = geminiRateLimiter.check(actor.uid);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
      res.status(429).json({
        error: `Rate limit reached. Retry after ${rateCheck.retryAfterSeconds}s.`,
      });
      return;
    }

    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }

    const pageNumber = Number(body.pageNumber);
    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType : '';
    const pageText = typeof body.pageText === 'string' ? body.pageText : '';

    if (!Number.isFinite(pageNumber) || pageNumber < 1 || pageNumber > 5000) {
      res.status(400).json({ error: 'Invalid pageNumber (must be between 1 and 5000).' });
      return;
    }
    if (!imageBase64 || !mimeType) {
      res.status(400).json({ error: 'Both imageBase64 and mimeType are required.' });
      return;
    }

    try {
      const result = await parseCataloguePageWithGemini({
        pageNumber,
        imageBase64,
        mimeType,
        pageText,
        context,
      });

      // Enforce staff category restrictions on extracted product items as well
      if (actor.role === 'staff' && actor.assignedCategories.length > 0) {
        result.products = result.products.filter((item) =>
          isCategoryAuthorized(actor, item.categoryId, true, context?.mode === 'v12-review')
        );
      }

      res.json(result);
    } catch (err) {
      const { status, message } = classifyGeminiHttpError(err);
      res.status(status).json({ error: message });
    }
  });

  // Protected extracted image asset persistence endpoint (Admin or Active Staff + Category Check)
  app.post('/api/assets/save-extracted-image', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const requestedCategoryId =
      typeof body?.categoryId === 'string' && body.categoryId.trim()
        ? normalizeCategoryId(body.categoryId)
        : undefined;

    let actor: AuthorizedActor;
    try {
      actor = await authorizePrivilegedRequest(req.headers.authorization, {
        requiredCategoryId: requestedCategoryId,
        requireExplicitCategoryForScopedStaff: true,
      });
    } catch (authErr) {
      const status = authErr instanceof AuthzError ? authErr.statusCode : 401;
      const msg = authErr instanceof Error ? authErr.message : 'Unauthorized request.';
      res.status(status).json({ error: msg });
      return;
    }

    const rateCheck = assetUploadRateLimiter.check(actor.uid);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
      res.status(429).json({
        error: `Upload rate limit reached. Retry after ${rateCheck.retryAfterSeconds}s.`,
      });
      return;
    }

    const slug = typeof body?.slug === 'string' ? body.slug : 'design';
    const mimeType = typeof body?.mimeType === 'string' ? body.mimeType : '';
    const imageBase64 = typeof body?.imageBase64 === 'string' ? body.imageBase64 : '';

    if (!imageBase64 || imageBase64.length > 7 * 1024 * 1024) {
      res.status(400).json({ error: 'Invalid or oversized image payload (max 5 MB decoded).' });
      return;
    }

    try {
      const buffer = Buffer.from(imageBase64, 'base64');
      const check = validateExtractedImageBuffer(buffer, mimeType);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }

      const target = resolveSafeExtractedImagePath(EXTRACTED_IMAGES_DIR, slug, check.ext);
      await fs.promises.writeFile(target.fullPath, buffer);
      res.json({ url: target.publicUrl });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save extracted image.';
      res.status(500).json({ error: msg });
    }
  });

  // Reject unknown API routes with JSON 404 instead of falling through to SPA index.html
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Mount Vite dev server in development or static dist/ bundle in production
  if (!IS_PROD) {
    const isHostedPreview =
      process.env.DISABLE_HMR === 'true' ||
      Boolean(process.env.K_SERVICE) ||
      Boolean(process.env.APP_URL && process.env.APP_URL.includes('.run.app'));
    const hmrEnabled = process.env.FORCE_HMR === 'true' ? true : !isHostedPreview;
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrEnabled,
        ws: hmrEnabled ? undefined : false,
        watch: hmrEnabled ? {} : null,
      },
      appType: 'spa',
    });
    if (!hmrEnabled) {
      // In AI Studio / Cloud Run hosted preview, Vite still injects /@vite/client
      // even with server.hmr: false & server.ws: false, which triggers a failing
      // ws://localhost:24678 connection. Serve a lightweight no-op HMR shim only
      // when HMR is disabled so CSS injection works without opening WebSockets.
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(`const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url.startsWith('.') && !url.startsWith('/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://localhost');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + hash;
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(APP_ROOT, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.mjs')) {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          }
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
          res.setHeader('X-Content-Type-Options', 'nosniff');
        },
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`WALLDECOR99 server listening on http://0.0.0.0:${PORT} (${IS_PROD ? 'production' : 'development'})`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start WALLDECOR99 server:', err);
  process.exit(1);
});
