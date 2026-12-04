'use strict';

const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const INPUT_DIR = path.join(ROOT, 'Inputs');

// Load the same .env the rest of the project uses.
try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch (err) {
  if (err.code !== 'ENOENT') console.warn(`[env] ${err.message}`);
}

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT) || 3000;
const MODEL = (process.env.MODEL_NAME || '').trim();
const API_KEY = (process.env.API_KEY || 'local').trim() || 'local';
const rawBaseUrl = (process.env.BASE_URL || 'http://127.0.0.1:9931/v1').trim();
const API_ROOT = rawBaseUrl.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
const CHAT_URL = `${API_ROOT}/chat/completions`;
const MODELS_URL = `${API_ROOT}/models`;
const MODEL_TIMEOUT_MS = Number(process.env.MODEL_TIMEOUT_MS) || 120_000;
const MAX_BODY_BYTES = 20 * 1024 * 1024;

const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.ogv', '.ogg', '.mov', '.m4v', '.mkv']);
const CONTENT_TYPES = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/x-m4v',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.ogg': 'video/ogg',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
};

const STATIC_ROUTES = {
  '/': { file: path.join(PUBLIC_DIR, 'index.html'), type: 'text/html; charset=utf-8' },
  '/index.html': { file: path.join(PUBLIC_DIR, 'index.html'), type: 'text/html; charset=utf-8' },
  '/app.js': { file: path.join(PUBLIC_DIR, 'app.js'), type: 'text/javascript; charset=utf-8' },
  '/styles.css': { file: path.join(PUBLIC_DIR, 'styles.css'), type: 'text/css; charset=utf-8' },
};

const ANALYSIS_PROMPT = [
  'Describe the main action in this video frame in one or two short sentences.',
  'Focus on what the people or subjects are doing and on any important objects.',
  'Be concrete. Do not mention image quality, camera movement, or that this is a still frame.',
  'If the frame is blank, dark, or impossible to interpret, reply exactly: "Nothing to analyse."',
].join('\n');

function setCommonHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;

    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        reject(Object.assign(new Error('Request body is too large.'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) return;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error('Request body is not valid JSON.'), { statusCode: 400 }));
      }
    });

    req.on('error', reject);
  });
}

function modelErrorMessage(err) {
  const cause = err && err.cause;
  if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
    return `The model server did not answer in time (${MODEL_TIMEOUT_MS / 1000}s).`;
  }
  if (cause && cause.code === 'ECONNREFUSED') {
    return `The model server is not running at ${API_ROOT}. Start it and try again.`;
  }
  const detail = (cause && (cause.message || cause.code)) || (err && err.message) || 'Unknown error';
  return `Could not reach the model server at ${API_ROOT}. ${detail}`;
}

function extractText(content) {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part.text === 'string') return part.text;
        return '';
      })
      .join('')
      .trim();
  }
  return '';
}

function modelErrorFromResponse(status, raw) {
  let message = '';
  try {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.error) {
      message = typeof parsed.error === 'string' ? parsed.error : parsed.error.message || '';
    } else if (parsed && parsed.message) {
      message = String(parsed.message);
    }
  } catch {
    message = raw;
  }
  message = message.replace(/\s+/g, ' ').trim().slice(0, 600);
  return `Model server error (HTTP ${status})${message ? `: ${message}` : '.'}`;
}

async function handleAnalyze(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, err.statusCode || 400, { error: err.message });
    return;
  }

  if (!MODEL) {
    sendJson(res, 500, { error: 'MODEL_NAME is missing from the .env file.' });
    return;
  }

  const image = body && body.image;
  if (
    typeof image !== 'string' ||
    !/^data:image\/(?:jpeg|jpg|png|webp);base64,[a-z0-9+/=\s]+$/i.test(image) ||
    image.length > MAX_BODY_BYTES
  ) {
    sendJson(res, 400, {
      error: 'The request must include a base64-encoded JPEG, PNG, or WebP image in the "image" field.',
    });
    return;
  }

  const abort = new AbortController();
  const abortOnClose = () => {
    if (!res.writableEnded) abort.abort();
  };
  res.on('close', abortOnClose);

  const timeoutSignal = AbortSignal.timeout(MODEL_TIMEOUT_MS);
  const signal = AbortSignal.any ? AbortSignal.any([timeoutSignal, abort.signal]) : timeoutSignal;
  const startedAt = Date.now();

  try {
    const upstream = await fetch(CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          {
            role: 'system',
            content: 'You are a concise, accurate video scene analyst. Reply with plain text only.',
          },
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: image } },
              { type: 'text', text: ANALYSIS_PROMPT },
            ],
          },
        ],
        temperature: 0.2,
        max_tokens: 180,
        stream: false,
        // LFM3-VL is a reasoning model; disable thinking so the answer lands in
        // message.content instead of being cut off inside reasoning_content.
        chat_template_kwargs: { enable_thinking: false },
      }),
      signal,
    });

    const raw = await upstream.text();

    if (!upstream.ok) {
      sendJson(res, 502, { error: modelErrorFromResponse(upstream.status, raw) });
      return;
    }

    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      sendJson(res, 502, { error: 'The model server returned a response that was not valid JSON.' });
      return;
    }

    const text = extractText(payload?.choices?.[0]?.message?.content);
    if (!text) {
      sendJson(res, 502, { error: 'The model returned an empty observation.' });
      return;
    }

    sendJson(res, 200, {
      text,
      model: payload?.model || MODEL,
      latencyMs: Date.now() - startedAt,
    });
  } catch (err) {
    if (abort.signal.aborted) {
      // The browser paused or left; there is nobody left to answer.
      if (!res.writableEnded) res.end();
      return;
    }
    const timedOut = err && (err.name === 'TimeoutError' || timeoutSignal.aborted);
    sendJson(res, timedOut ? 504 : 502, {
      error: timedOut
        ? `The model took longer than ${Math.round(MODEL_TIMEOUT_MS / 1000)} seconds to respond.`
        : modelErrorMessage(err),
    });
  } finally {
    res.off('close', abortOnClose);
  }
}

async function handleHealth(res) {
  if (!MODEL) {
    sendJson(res, 200, {
      ok: false,
      error: 'MODEL_NAME is missing from the .env file.',
      model: MODEL,
      baseUrl: API_ROOT,
    });
    return;
  }

  const startedAt = Date.now();
  try {
    const upstream = await fetch(MODELS_URL, {
      headers: { Authorization: `Bearer ${API_KEY}` },
      signal: AbortSignal.timeout(3500),
    });
    const raw = await upstream.text();
    let models = [];
    if (upstream.ok) {
      try {
        const payload = JSON.parse(raw);
        models = (payload.data || []).map((item) => item.id).filter(Boolean).slice(0, 20);
      } catch {
        // A reachable server is enough; the model listing is optional.
      }
    }
    sendJson(res, 200, {
      ok: upstream.ok,
      status: upstream.status,
      model: MODEL,
      baseUrl: API_ROOT,
      models,
      latencyMs: Date.now() - startedAt,
      error: upstream.ok ? undefined : modelErrorFromResponse(upstream.status, raw),
    });
  } catch (err) {
    sendJson(res, 200, {
      ok: false,
      model: MODEL,
      baseUrl: API_ROOT,
      latencyMs: Date.now() - startedAt,
      error: modelErrorMessage(err),
    });
  }
}

async function listVideos() {
  await fsp.mkdir(INPUT_DIR, { recursive: true });
  const entries = await fsp.readdir(INPUT_DIR, { withFileTypes: true });
  const videos = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (entry.name.startsWith('.')) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!VIDEO_EXTENSIONS.has(ext)) continue;

    try {
      const stat = await fsp.stat(path.join(INPUT_DIR, entry.name));
      if (!stat.isFile()) continue;
      videos.push({
        name: entry.name,
        ext: ext.slice(1).toUpperCase(),
        size: stat.size,
        modified: stat.mtimeMs,
        url: `/api/video?name=${encodeURIComponent(entry.name)}`,
      });
    } catch {
      // The file disappeared while the folder was being read.
    }
  }

  videos.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  return videos;
}

async function handleVideoList(res) {
  try {
    const videos = await listVideos();
    sendJson(res, 200, {
      videos,
      model: MODEL,
      baseUrl: API_ROOT,
    });
  } catch (err) {
    sendJson(res, 500, { error: `Could not read the Inputs folder: ${err.message}` });
  }
}

async function handleVideo(req, res, url) {
  const name = url.searchParams.get('name') || '';
  const ext = path.extname(name).toLowerCase();

  if (
    !name ||
    name.includes('\0') ||
    path.basename(name) !== name ||
    !VIDEO_EXTENSIONS.has(ext) ||
    (path.sep === '/' ? name.includes('\\') : name.includes('/'))
  ) {
    sendJson(res, 400, { error: 'Invalid video name.' });
    return;
  }

  const filePath = path.join(INPUT_DIR, name);
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(path.resolve(INPUT_DIR) + path.sep)) {
    sendJson(res, 400, { error: 'Invalid video path.' });
    return;
  }

  let stat;
  try {
    stat = await fsp.stat(resolved);
  } catch {
    sendJson(res, 404, { error: 'Video not found.' });
    return;
  }
  if (!stat.isFile()) {
    sendJson(res, 404, { error: 'Video not found.' });
    return;
  }

  const headers = {
    'Content-Type': CONTENT_TYPES[ext] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
    'Last-Modified': stat.mtime.toUTCString(),
  };

  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    let start = null;
    let end = null;

    if (match) {
      start = match[1] === '' ? null : Number(match[1]);
      end = match[2] === '' ? null : Number(match[2]);
    }

    if (!match || (start === null && end === null)) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }

    if (start === null) {
      // Suffix range: bytes=-500 means the final 500 bytes.
      const suffix = Math.min(end, stat.size);
      start = Math.max(0, stat.size - suffix);
      end = stat.size - 1;
    } else {
      if (start >= stat.size) {
        res.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}` });
        res.end();
        return;
      }
      end = end === null ? stat.size - 1 : Math.min(end, stat.size - 1);
    }

    if (start > end) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }

    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    headers['Content-Length'] = end - start + 1;
    res.writeHead(206, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(resolved, { start, end });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
    return;
  }

  headers['Content-Length'] = stat.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(resolved);
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

async function handleStatic(req, res, pathname) {
  const route = STATIC_ROUTES[pathname];
  if (!route) return false;

  let stat;
  try {
    stat = await fsp.stat(route.file);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;

  const headers = {
    'Content-Type': route.type,
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache',
    'Last-Modified': stat.mtime.toUTCString(),
  };
  if (route.type.startsWith('text/html')) {
    headers['Content-Security-Policy'] = [
      "default-src 'self'",
      "img-src 'self' data: blob:",
      "media-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "connect-src 'self'",
      "font-src 'self'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; ');
  }

  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  fs.createReadStream(route.file).pipe(res);
  return true;
}

const server = http.createServer((req, res) => {
  setCommonHeaders(res);

  handle(req, res).catch((err) => {
    console.error('[server]', err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: 'Internal server error.' });
    } else {
      res.destroy();
    }
  });
});

async function handle(req, res) {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const method = req.method || 'GET';

  if (url.pathname === '/api/videos') {
    if (method !== 'GET') {
      res.writeHead(405, { Allow: 'GET' });
      res.end();
      return;
    }
    await handleVideoList(res);
    return;
  }

  if (url.pathname === '/api/video') {
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end();
      return;
    }
    await handleVideo(req, res, url);
    return;
  }

  if (url.pathname === '/api/analyze') {
    if (method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' });
      res.end();
      return;
    }
    await handleAnalyze(req, res);
    return;
  }

  if (url.pathname === '/api/health') {
    if (method !== 'GET') {
      res.writeHead(405, { Allow: 'GET' });
      res.end();
      return;
    }
    await handleHealth(res);
    return;
  }

  if (method === 'GET' || method === 'HEAD') {
    if (await handleStatic(req, res, url.pathname)) return;
  }

  if (url.pathname.startsWith('/api/')) {
    sendJson(res, 404, { error: 'Not found.' });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
}

async function start() {
  await fsp.mkdir(INPUT_DIR, { recursive: true });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use. Set PORT to another value or stop the other server.`);
    } else {
      console.error('[server]', err.message);
    }
    process.exitCode = 1;
  });

  server.listen(PORT, HOST, () => {
    const shownHost = HOST === '0.0.0.0' ? '127.0.0.1' : HOST;
    console.log('');
    console.log('  FrameSight — local video analyst');
    console.log(`  Web app:  http://${shownHost}:${PORT}`);
    console.log(`  Inputs:   ${INPUT_DIR}`);
    console.log(`  Model:    ${MODEL || '(MODEL_NAME missing from .env)'}`);
    console.log(`  Endpoint: ${API_ROOT}`);
    console.log('');
  });
}

process.on('SIGINT', () => {
  console.log('\nStopping FrameSight...');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
});

start().catch((err) => {
  console.error('[server] Failed to start:', err);
  process.exit(1);
});
