#!/usr/bin/env node
// Runs the hub (tsx watch, port 8787) and the client dev server (Vite, port 5173, proxies /api and /ws)
// side by side, with prefixed output. No dependencies. Ctrl-C stops both.
//
//   npm run dev            # demo data + mock AI unless you set ANTHROPIC_API_KEY
//   ORBIT_DEMO=0 npm run dev
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const env = { ...process.env, ORBIT_DEMO: process.env.ORBIT_DEMO ?? '1' };

const procs = [
  { name: 'hub   ', color: 36, cwd: join(root, 'hub'), args: ['run', 'dev'] },
  { name: 'client', color: 35, cwd: join(root, 'client'), args: ['run', 'dev'] },
].map(({ name, color, cwd, args }) => {
  const p = spawn(npm, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  const tag = `\x1b[${color}m${name}\x1b[0m │ `;
  const pipe = (stream, out) => {
    let buf = '';
    stream.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const l of lines) out.write(tag + l + '\n');
    });
  };
  pipe(p.stdout, process.stdout);
  pipe(p.stderr, process.stderr);
  p.on('exit', (code) => {
    process.stdout.write(`${tag}exited (${code ?? 'signal'})\n`);
    shutdown(code ?? 0);
  });
  return p;
});

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const p of procs) if (p.exitCode === null) p.kill('SIGTERM');
  setTimeout(() => process.exit(code), 500).unref();
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
console.log('Orbit dev: hub on http://localhost:8787 · client on http://localhost:5173 (open this one)');
