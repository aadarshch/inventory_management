import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Load .env (if present) BEFORE any module reads process.env.
const envFile = resolve(process.cwd(), '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { createApp } = await import('./app.js');
const { db } = await import('./db.js');

const port = Number(process.env.PORT ?? 3000);
const app = createApp();

const server = app.listen(port, () => {
  console.log(`Inventory API listening on http://localhost:${port}/api`);
});

function shutdown(signal) {
  console.log(`\n${signal} received, shutting down...`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
