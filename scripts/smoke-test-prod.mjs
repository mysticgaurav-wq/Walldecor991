#!/usr/bin/env node
/**
 * WALLDECOR99 Production Startup & HTTP Smoke Test (Node.js 22+)
 *
 * Verifies the exact Cloud Run production startup path:
 *   NODE_ENV=production PORT=<port> node <entrypoint>
 *
 * Checks:
 *   1. Server starts cleanly with zero SyntaxError/runtime crash and listens on 0.0.0.0:<PORT>
 *   2. GET /api/health returns HTTP 200 with { ok: true, model: ... }
 *   3. GET / returns HTTP 200 HTML containing built production asset links
 *   4. Production static JS/CSS assets + /favicon.svg + /favicon.ico return HTTP 200
 *   5. Unauthorized protected API endpoints return HTTP 401 (never bypassed)
 *   6. Unknown /api/* route returns HTTP 404 JSON (never HTML fallback)
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const entrypointIdx = args.indexOf('--entrypoint');
const entrypoint =
  entrypointIdx >= 0 && args[entrypointIdx + 1]
    ? args[entrypointIdx + 1]
    : 'dist-server/server.js';

const PORT = Number(process.env.SMOKE_TEST_PORT || process.env.PORT || 3000);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const STARTUP_TIMEOUT_MS = 15_000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServerReady(child, logs) {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  const expectedListenText = `WALLDECOR99 server listening on http://0.0.0.0:${PORT} (production)`;

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `Server exited prematurely with code ${child.exitCode}.\n--- STDOUT ---\n${logs.stdout}\n--- STDERR ---\n${logs.stderr}`
      );
    }
    if (logs.stdout.includes(expectedListenText)) {
      return;
    }
    await sleep(100);
  }

  throw new Error(
    `Timed out waiting for "${expectedListenText}" after ${STARTUP_TIMEOUT_MS}ms.\n--- STDOUT ---\n${logs.stdout}\n--- STDERR ---\n${logs.stderr}`
  );
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  const deadline = Date.now() + 5_000;
  while (child.exitCode === null && Date.now() < deadline) {
    await sleep(50);
  }
  if (child.exitCode === null) {
    child.kill('SIGKILL');
  }
}

async function main() {
  const resolvedEntry = path.resolve(process.cwd(), entrypoint);
  assert.equal(
    fs.existsSync(resolvedEntry),
    true,
    `Entrypoint not found: ${resolvedEntry}. Run "npm run build" first.`
  );
  const distIndexPath = path.resolve(process.cwd(), 'dist', 'index.html');
  assert.equal(
    fs.existsSync(distIndexPath),
    true,
    `Built frontend not found: ${distIndexPath}. Run "npm run build" first.`
  );

  console.log(
    `[smoke-test] Node ${process.version} | Starting NODE_ENV=production PORT=${PORT} node ${entrypoint}`
  );

  const logs = { stdout: '', stderr: '' };
  const child = spawn(process.execPath, [entrypoint], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(PORT),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout.on('data', (chunk) => {
    const text = chunk.toString();
    logs.stdout += text;
    process.stdout.write(`[server] ${text}`);
  });
  child.stderr.on('data', (chunk) => {
    const text = chunk.toString();
    logs.stderr += text;
    process.stderr.write(`[server:err] ${text}`);
  });

  try {
    await waitForServerReady(child, logs);
    console.log(`[smoke-test] Verified startup log on 0.0.0.0:${PORT}`);

    // 1. GET /api/health
    const healthRes = await fetch(`${BASE_URL}/api/health`);
    assert.equal(healthRes.status, 200, `Expected 200 on /api/health, got ${healthRes.status}`);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true, 'Expected /api/health ok === true');
    assert.equal(typeof healthJson.model, 'string', 'Expected /api/health model string');
    console.log(`[smoke-test] PASS GET /api/health -> 200 ${JSON.stringify(healthJson)}`);

    // 2. GET / (Homepage)
    const homeRes = await fetch(`${BASE_URL}/`);
    assert.equal(homeRes.status, 200, `Expected 200 on /, got ${homeRes.status}`);
    const homeCt = homeRes.headers.get('content-type') || '';
    assert.match(homeCt, /text\/html/i, `Expected text/html on /, got ${homeCt}`);
    const homeHtml = await homeRes.text();
    assert.match(homeHtml, /<div id="root"><\/div>/i, 'Expected React root mount in / HTML');

    const assetMatches = [
      ...homeHtml.matchAll(/(?:src|href)=["'](\/assets\/[^"']+)["']/g),
    ].map((m) => m[1]);
    assert.ok(
      assetMatches.length >= 2,
      `Expected built JS & CSS assets in index.html, found: ${JSON.stringify(assetMatches)}`
    );
    console.log(
      `[smoke-test] PASS GET / -> 200 (${homeHtml.length} bytes, ${assetMatches.length} built assets)`
    );

    // 3. Production static assets (JS, CSS, favicons) + PDF.js worker (.mjs) MIME check
    const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
    const workerAssetFile = fs
      .readdirSync(distAssetsDir)
      .find((name) => /^pdf\.worker\.min-.*\.mjs$/.test(name));
    assert.ok(
      workerAssetFile,
      'Expected built PDF.js worker asset (dist/assets/pdf.worker.min-*.mjs) to exist'
    );
    const workerAssetPath = `/assets/${workerAssetFile}`;

    const staticPaths = [
      ...new Set([...assetMatches, workerAssetPath, '/favicon.svg', '/favicon.ico']),
    ];
    for (const assetPath of staticPaths) {
      const assetRes = await fetch(`${BASE_URL}${assetPath}`);
      assert.equal(
        assetRes.status,
        200,
        `Expected 200 for static asset ${assetPath}, got ${assetRes.status}`
      );
      const contentType = assetRes.headers.get('content-type') || '';
      if (assetPath.endsWith('.mjs')) {
        assert.match(
          contentType,
          /application\/javascript|text\/javascript/i,
          `Expected JavaScript MIME type for ${assetPath}, got ${contentType}`
        );
      }
      const buf = Buffer.from(await assetRes.arrayBuffer());
      assert.ok(buf.length > 0, `Static asset ${assetPath} returned empty body`);
      console.log(
        `[smoke-test] PASS GET ${assetPath} -> 200 (${buf.length} bytes, ${contentType || 'unknown'})`
      );
    }

    // 4. Unauthorized protected API requests MUST be rejected (HTTP 401)
    const unauthPdfRes = await fetch(`${BASE_URL}/api/gemini/parse-pdf-page`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pageNumber: 1, imageBase64: 'abc', mimeType: 'image/png' }),
    });
    assert.equal(
      unauthPdfRes.status,
      401,
      `Expected 401 for unauthenticated POST /api/gemini/parse-pdf-page, got ${unauthPdfRes.status}`
    );
    const unauthPdfJson = await unauthPdfRes.json();
    assert.equal(typeof unauthPdfJson.error, 'string');
    console.log(
      `[smoke-test] PASS POST /api/gemini/parse-pdf-page (no auth) -> 401 ${JSON.stringify(unauthPdfJson)}`
    );

    const badTokenPdfRes = await fetch(`${BASE_URL}/api/gemini/parse-pdf-page`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer invalid.jwt.token',
      },
      body: JSON.stringify({ pageNumber: 1, imageBase64: 'abc', mimeType: 'image/png' }),
    });
    assert.equal(
      badTokenPdfRes.status,
      401,
      `Expected 401 for invalid Bearer token on POST /api/gemini/parse-pdf-page, got ${badTokenPdfRes.status}`
    );
    console.log(`[smoke-test] PASS POST /api/gemini/parse-pdf-page (invalid token) -> 401`);

    const unauthUploadRes = await fetch(`${BASE_URL}/api/assets/save-extracted-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: 'test', mimeType: 'image/png', imageBase64: 'abc' }),
    });
    assert.equal(
      unauthUploadRes.status,
      401,
      `Expected 401 for unauthenticated POST /api/assets/save-extracted-image, got ${unauthUploadRes.status}`
    );
    console.log(`[smoke-test] PASS POST /api/assets/save-extracted-image (no auth) -> 401`);

    // 5. Unknown API route must return JSON 404 (not SPA HTML)
    const missingApiRes = await fetch(`${BASE_URL}/api/does-not-exist`);
    assert.equal(
      missingApiRes.status,
      404,
      `Expected 404 on unknown /api route, got ${missingApiRes.status}`
    );
    const missingApiJson = await missingApiRes.json();
    assert.equal(typeof missingApiJson.error, 'string');
    console.log(`[smoke-test] PASS GET /api/does-not-exist -> 404 ${JSON.stringify(missingApiJson)}`);

    console.log(`[smoke-test] ALL CHECKS PASSED for ${entrypoint} on 0.0.0.0:${PORT}`);
  } finally {
    await stopChild(child);
  }
}

main().catch((err) => {
  console.error('[smoke-test] FAILED:', err);
  process.exit(1);
});
