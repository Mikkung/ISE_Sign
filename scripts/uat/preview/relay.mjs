import http from 'node:http';
import { pipeline } from 'node:stream';

const preview = new URL(process.env.PREVIEW_ORIGIN);
const student = 'student-preview@example.invalid';
const signedStorage = /^\/storage\/v1\/object\/(?:upload\/)?sign\/project-documents\//;
const authMethods = new Map([
  ['/auth/v1/token', 'POST'],
  ['/auth/v1/user', 'GET'],
  ['/auth/v1/logout', 'POST']
]);

http.createServer(async (req, res) => {
  res.setHeader('X-ISE-Preview', '1');
  if (!req.url.startsWith('/') || req.url.startsWith('//')) {
    res.writeHead(400);
    return res.end('Invalid request target');
  }
  const url = new URL(req.url, preview);
  if (url.pathname === '/__preview/student-code' && req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    try {
      const inbox = await fetch('http://127.0.0.1:57324/api/v1/messages').then(r => r.json());
      const item = inbox.messages?.find(m => m.To?.some(t => t.Address === student));
      if (item) {
        const message = await fetch('http://127.0.0.1:57324/api/v1/message/' + encodeURIComponent(item.ID)).then(r => r.json());
        const code = (message.Text + ' ' + message.HTML).match(/verification code is\s+(\d{6})\b/i)?.[1];
        if (code) return res.end(code + '\n');
      }
      res.statusCode = 404;
      return res.end('Request a verification code in ISE Sign, then refresh this page.\n');
    } catch {
      res.statusCode = 502;
      return res.end('Local test inbox unavailable.\n');
    }
  }
  const isBackend = /^\/(auth|storage|rest)\/v1(?:\/|$)/.test(url.pathname);
  const allowedStorage = signedStorage.test(url.pathname) &&
    ((url.pathname.startsWith('/storage/v1/object/upload/') && req.method === 'PUT') ||
    (url.pathname.startsWith('/storage/v1/object/sign/') && ['GET', 'HEAD'].includes(req.method)));
  if (isBackend && !allowedStorage && authMethods.get(url.pathname) !== req.method) {
    res.statusCode = 404;
    return res.end('Not found');
  }
  const port = isBackend ? 57321 : 3070;
  const headers = { ...req.headers, host: isBackend ? '127.0.0.1:57321' : preview.host };
  delete headers.connection;
  if (isBackend) {
    delete headers.cookie;
    delete headers['x-forwarded-host'];
    delete headers['x-forwarded-proto'];
  } else {
    headers['x-forwarded-host'] = preview.host;
    headers['x-forwarded-proto'] = 'https';
  }
  const upstream = http.request({ hostname: '127.0.0.1', port, path: url.pathname + url.search, method: req.method, headers }, response => {
    if (res.destroyed) {
      response.destroy();
      return;
    }
    res.writeHead(response.statusCode, response.headers);
    pipeline(response, res, () => {});
  });
  res.on('close', () => {
    if (!res.writableFinished) upstream.destroy();
  });
  upstream.on('error', () => {
    if (res.destroyed) return;
    if (!res.headersSent) res.writeHead(502);
    res.end('ISE Sign preview upstream unavailable');
  });
  pipeline(req, upstream, () => {});
}).listen(3000, '0.0.0.0');
