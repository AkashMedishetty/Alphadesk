#!/usr/bin/env node
// Runs the TypeScript sources directly (Node >= 22.18 strips types natively; no build step, no native deps).
process.removeAllListeners('warning');
process.on('warning', (w) => {
  if (w.name !== 'ExperimentalWarning') process.stderr.write(`${w.name}: ${w.message}\n`);
});
await import('../src/cli.ts');
