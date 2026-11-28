import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyFirebaseIdToken } from './server/firebaseTokenVerifier.ts';
import {
  GEMINI_PDF_PARSER_MODEL,
  parseCataloguePageWithGemini,
  resolveSafeExtractedImagePath,
  validateExtractedImageBuffer,
} from './server/geminiPdfParser.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const EXTRACTED_IMAGES_DIR = path.resolve(__dirname, 'public', 'images', 'extracted');
fs.mkdirSync(EXTRACTED_IMAGES_DIR, { recursive: true });

function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue || typeof headerValue !== 'string') return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(headerValue.trim());
  return match ? match[1] : null;
}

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

  // Protected Gemini multimodal PDF page parser endpoint
  app.post('/api/gemini/parse-pdf-page', async (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Sign in to Admin Studio first.' });
      return;
    }

    try {
      await verifyFirebaseIdToken(token);
    } catch (authErr) {
      const msg = authErr instanceof Error ? authErr.message : 'Invalid session token.';
      res.status(401).json({ error: msg });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }

    const pageNumber = Number(body.pageNumber);
    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType : '';
    const pageText = typeof body.pageText === 'string' ? body.pageText : '';
    const context =
      body.context && typeof body.context === 'object'
        ? (body.context as Record<string, string | undefined>)
        : undefined;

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
      res.json(result);
    } catch (err) {
      const { status, message } = classifyGeminiHttpError(err);
      res.status(status).json({ error: message });
    }
  });

  // Protected extracted image asset persistence endpoint (fallback when Firebase Storage bucket requires billing)
  app.post('/api/assets/save-extracted-image', async (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Sign in to Admin Studio first.' });
      return;
    }

    try {
      await verifyFirebaseIdToken(token);
    } catch (authErr) {
      const msg = authErr instanceof Error ? authErr.message : 'Invalid session token.';
      res.status(401).json({ error: msg });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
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

  // Mount Vite dev server in development or static dist/ bundle in production
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`WALLDECOR99 server listening on http://0.0.0.0:${PORT} (${IS_PROD ? 'production' : 'development'})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start WALLDECOR99 server:', err);
  process.exit(1);
});
