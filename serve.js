// Zero-dependency static server for local development.
// Usage: node serve.js  (PORT env var optional, default 5173; HOST default 127.0.0.1)
import http from 'node:http';
import { createHandler } from './serve-handler.js';

const PORT = Number(process.env.PORT) || 5173;
const HOST = process.env.HOST || '127.0.0.1';

http.createServer(createHandler(process.cwd())).listen(PORT, HOST, () => {
  console.log(`Vibes dev server: http://${HOST}:${PORT}/  (Ctrl+C to stop)`);
});
