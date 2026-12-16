#!/usr/bin/env node
// Runs the TypeScript sources directly — no build step, no native deps (works in Termux, on a Pi, an x86 box).
// Node 22.18+ strips types natively; the station, badge-core and the Pantum driver use only erasable TypeScript.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  process.stderr.write(`Orbit Badge Station needs Node 22.18 or newer (this is ${process.version}).\n`);
  process.exit(1);
}
process.removeAllListeners('warning');
process.on('warning', (w) => {
  if (w.name !== 'ExperimentalWarning') process.stderr.write(`${w.name}: ${w.message}\n`);
});
await import('../src/cli.ts');
