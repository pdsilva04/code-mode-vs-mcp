import http from 'node:http';

export function startProxy(targetBase, port = 8791) {
  const target = new URL(targetBase);
  let records = [];
  const server = http.createServer(async (req, res) => {
    const started = performance.now();
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url || '/', target);
    const headers = { ...req.headers, host: target.host };
    delete headers['content-length'];
    if (body.length) headers['content-length'] = String(body.length);
    if (headers.origin) headers.origin = target.origin;
    try {
      const upstream = await fetch(url, { method: req.method, headers, body: body.length ? body : undefined });
      const buf = Buffer.from(await upstream.arrayBuffer());
      let method = null;
      let tool = null;
      try {
        const parsed = JSON.parse(body.toString('utf8'));
        method = parsed.method ?? null;
        tool = parsed.params?.name ?? null;
      } catch {}
      if (method === 'tools/call') {
        records.push({
          tool,
          status: upstream.status,
          client_ms: Math.round((performance.now() - started) * 100) / 100,
          server_timing: upstream.headers.get('server-timing'),
          upstream_requests: Number(upstream.headers.get('x-upstream-requests') || 0),
          tool_calls: Number(upstream.headers.get('x-tool-calls') || 0),
          intermediate_bytes: Number(upstream.headers.get('x-intermediate-bytes') || 0),
          response_bytes: buf.length,
          result_bytes: resultBytes(buf),
        });
      }
      const outHeaders = {};
      upstream.headers.forEach((value, key) => {
        if (!['content-encoding', 'transfer-encoding', 'content-length'].includes(key)) outHeaders[key] = value;
      });
      res.writeHead(upstream.status, outHeaders);
      res.end(buf);
    } catch (error) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: String(error.message || error) }));
    }
  });
  return new Promise((resolve, reject) => {
    server.listen(port, '127.0.0.1', () => {
      resolve({
        port,
        reset() { records = []; },
        snapshot() { return records.slice(); },
        close() {
          server.closeAllConnections?.();
          return new Promise(done => server.close(() => done()));
        },
      });
    });
    server.on('error', reject);
  });
}

function resultBytes(buf) {
  const text = buf.toString('utf8');
  const dataLines = text.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trim());
  const payloads = dataLines.length ? dataLines : [text];
  let total = 0;
  for (const payload of payloads) {
    try {
      const json = JSON.parse(payload);
      const content = json.result?.content;
      if (Array.isArray(content)) {
        for (const part of content) if (typeof part.text === 'string') total += Buffer.byteLength(part.text, 'utf8');
      }
    } catch {}
  }
  return total;
}
