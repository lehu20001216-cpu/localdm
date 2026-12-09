import http from 'node:http';
import net from 'node:net';

function parseArgs(argv) {
  const out = {
    port: 8082,
    backend: 'http://127.0.0.1:5188',
    expo: 'http://127.0.0.1:8081',
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (!v) continue;
    if (k === '--port') {
      const p = Number.parseInt(v, 10);
      if (Number.isInteger(p) && p >= 1024 && p <= 65535) out.port = p;
      i++;
    } else if (k === '--backend') {
      out.backend = v;
      i++;
    } else if (k === '--expo') {
      out.expo = v;
      i++;
    }
  }
  return out;
}

function assertLoopbackHttp(raw, label) {
  const u = new URL(raw);
  if (u.protocol !== 'http:') throw new Error(`${label} 仅支持 http://`);
  const host = u.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]') {
    throw new Error(`${label} 仅允许本机回环地址: ${raw}`);
  }
  return u;
}

const args = parseArgs(process.argv.slice(2));
const backendUrl = assertLoopbackHttp(args.backend, '--backend');
const expoUrl = assertLoopbackHttp(args.expo, '--expo');
const backendPort = Number(backendUrl.port || 80);
const expoPort = Number(expoUrl.port || 80);

function proxyHttp(req, res, targetUrl, isTabletApi) {
  const parsed = new URL(req.url || '/', `http://127.0.0.1:${args.port}`);
  const headers = { ...req.headers };
  delete headers.host;

  let stripCookies = false;
  if (isTabletApi) {
    const devDevice = parsed.searchParams.get('__dm_dev_device');
    const devSecret = parsed.searchParams.get('__dm_dev_secret');
    if (devDevice) {
      headers['x-localdm-device'] = devDevice;
      if (devSecret) headers['x-localdm-secret'] = devSecret;
      parsed.searchParams.delete('__dm_dev_device');
      parsed.searchParams.delete('__dm_dev_secret');
      stripCookies = true;
    } else if (headers['x-localdm-device']) {
      stripCookies = true;
    }
    if (stripCookies) {
      delete headers.cookie;
    }
  }

  const upstreamPath = `${parsed.pathname}${parsed.search}`;
  const upReq = http.request(
    {
      hostname: targetUrl.hostname,
      port: targetUrl === backendUrl ? backendPort : expoPort,
      method: req.method,
      path: upstreamPath,
      headers,
    },
    (upRes) => {
      const respHeaders = { ...upRes.headers };
      if (stripCookies) {
        delete respHeaders['set-cookie'];
      }
      res.writeHead(upRes.statusCode ?? 502, respHeaders);
      upRes.pipe(res);
    },
  );

  upReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
    }
    res.end(JSON.stringify({ ok: false, error: 'SIL proxy upstream unavailable', detail: err.message }));
  });

  req.on('aborted', () => upReq.destroy());
  res.on('close', () => {
    if (!res.writableEnded) upReq.destroy();
  });

  req.pipe(upReq);
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/__dm_sil_config.json') {
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    });
    res.end(
      JSON.stringify({
        devProxy: true,
        backend: backendUrl.origin,
        expo: expoUrl.origin,
      }),
    );
    return;
  }

  const isTabletApi = urlPath === '/tablet' || urlPath.startsWith('/tablet/');
  proxyHttp(req, res, isTabletApi ? backendUrl : expoUrl, isTabletApi);
});

server.on('upgrade', (req, socket, head) => {
  const upstream = net.connect(expoPort, expoUrl.hostname, () => {
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i];
      const val = req.rawHeaders[i + 1];
      if (name.toLowerCase() === 'host') {
        lines.push(`Host: ${expoUrl.host}`);
      } else {
        lines.push(`${name}: ${val}`);
      }
    }
    lines.push('', '');
    upstream.write(lines.join('\r\n'));
    if (head && head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });

  const cleanup = () => {
    upstream.destroy();
    socket.destroy();
  };
  upstream.on('error', cleanup);
  socket.on('error', cleanup);
});

server.listen(args.port, '127.0.0.1', () => {
  console.log(`[sil-dev-proxy] listening on http://127.0.0.1:${args.port} -> backend=${backendUrl.origin}, expo=${expoUrl.origin}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 500).unref();
  });
}
