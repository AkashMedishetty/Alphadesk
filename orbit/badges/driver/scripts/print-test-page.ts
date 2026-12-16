/**
 * Prints (or writes to a file) the built-in test page through /dev/usb/lp* on Linux.
 *
 *   npx tsx scripts/print-test-page.ts --list
 *   npx tsx scripts/print-test-page.ts --out /tmp/test.prn --size A4           # dry run, decode-check
 *   npx tsx scripts/print-test-page.ts --device /dev/usb/lp0 --size A4 --media Plain
 *   npx tsx scripts/print-test-page.ts --device /dev/usb/lp0 --size A6 --media Thick --darkness 4
 */
import { writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { decodePantumJob, encodePantumJob, makeTestPage, type MediaType } from '../src/index.ts';
import { listUsbLpPrinters, UsbLpTransport } from '../src/transport/node-lp.ts';

const args = process.argv.slice(2);
const arg = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};

if (args.includes('--list')) {
  console.log(JSON.stringify(await listUsbLpPrinters(), null, 2));
  process.exit(0);
}

const size = arg('--size') ?? 'A4';
const custom = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)mm$/.exec(size);
const pageSize = custom ? { widthMm: Number(custom[1]), heightMm: Number(custom[2]) } : size;
const opts = {
  pageSize,
  mediaType: (arg('--media') ?? 'Plain') as MediaType,
  darkness: Number(arg('--darkness') ?? 2) as 0 | 2 | 4,
  copies: Number(arg('--copies') ?? 1),
  jobOwner: hostname(),
};
const job = encodePantumJob([makeTestPage(pageSize)], opts);
const check = decodePantumJob(job, { bitmaps: false });
console.log(`encoded ${job.length} bytes, ${check.pages.length} page(s), raster ${check.pages[0]!.width}x${check.pages[0]!.height}`);

const out = arg('--out');
if (out) {
  writeFileSync(out, job);
  console.log(`wrote ${out}`);
} else {
  const t = arg('--device') ? await UsbLpTransport.open(arg('--device')!) : await UsbLpTransport.openFirstPantum();
  console.log(`printer: ${t.path} — ${(await t.deviceId()) ?? 'no IEEE-1284 id'}`);
  await t.write(job, (s, n) => process.stdout.write(`\rsent ${s}/${n}`));
  await t.close();
  console.log('\ndone');
}
