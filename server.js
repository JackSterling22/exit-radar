// Local dev server (Vercel uses api/ + public/ directly).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import analyze from './api/analyze.js';
import trending from './api/trending.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };

function wrap(res) {
  res.status = c => { res.statusCode = c; return res; };
  res.json = obj => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(obj)); };
  return res;
}

const port = process.env.PORT || 3000;
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  req.query = Object.fromEntries(url.searchParams);
  if (url.pathname === '/api/analyze') return analyze(req, wrap(res));
  if (url.pathname === '/api/trending') return trending(req, wrap(res));
  const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
  if (file.startsWith(root) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    res.setHeader('content-type', types[path.extname(file)] || 'application/octet-stream');
    return fs.createReadStream(file).pipe(res);
  }
  res.statusCode = 404; res.end('Not found');
}).listen(port, () => console.log('Exit Radar at http://localhost:' + port));
