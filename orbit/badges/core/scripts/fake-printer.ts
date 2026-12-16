/**
 * Run a virtual Pantum BP2310 (IPP Everywhere / AirPrint) that saves every printed page as PNG.
 *   npx tsx scripts/fake-printer.ts [--port 7391] [--formats pwg|urf|both] [--out ./virtual-printer]
 */
import { FakeIppPrinter, type FakeFormats } from '../src/node/fake-printer.ts';

const args = process.argv.slice(2);
const arg = (name: string, def: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : def;
};
const printer = await FakeIppPrinter.start({
  port: Number(arg('port', '7391')),
  host: arg('host', '127.0.0.1'),
  formats: arg('formats', 'both') as FakeFormats,
  outDir: arg('out', './virtual-printer'),
  processingMs: Number(arg('processing-ms', '1500')),
  tonerPerPage: 0.05,
  log: (m) => console.log(`[virtual-printer] ${m}`),
});
console.log(`Virtual printer ready: ${printer.uri}  (status page: http://${printer.host}:${printer.port}/)`);
const stop = async () => {
  await printer.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
