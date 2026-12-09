/**
 * Keeps the inventory server running.
 *
 * Spawns src/server.js and restarts it if it exits. Output is appended to
 * data/server.log so the process can run hidden (e.g. from a scheduled task).
 *
 *   node scripts/supervisor.js
 */
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = resolve(root, 'data');
mkdirSync(dataDir, { recursive: true });

const logStream = createWriteStream(resolve(dataDir, 'server.log'), { flags: 'a' });

function log(message) {
  logStream.write(`[${new Date().toISOString()}] ${message}\n`);
}

let child = null;
let stopping = false;
let attempts = 0;
let quickFailures = 0;

function start() {
  attempts += 1;
  const startedAt = Date.now();
  log(`starting server (attempt ${attempts})`);

  child = spawn(process.execPath, ['src/server.js'], {
    cwd: root,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout.pipe(logStream, { end: false });
  child.stderr.pipe(logStream, { end: false });

  child.on('error', (error) => {
    log(`failed to spawn server: ${error.message}`);
  });

  child.on('exit', (code, signal) => {
    if (stopping) {
      log('supervisor stopped');
      process.exit(0);
    }

    const uptime = Date.now() - startedAt;
    quickFailures = uptime < 3000 ? quickFailures + 1 : 0;
    const delay = quickFailures >= 5 ? 10000 : 1500;

    log(`server exited (code=${code}, signal=${signal}) after ${uptime}ms; restarting in ${delay}ms`);
    setTimeout(start, delay);
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopping = true;
    child?.kill();
  });
}

log('supervisor started');
start();
