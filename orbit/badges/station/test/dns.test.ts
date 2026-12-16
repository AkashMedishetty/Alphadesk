import { createSocket } from 'node:dgram';
import { describe, expect, it } from 'vitest';
import { buildQuery, decodeDns, DnsParseError, type DnsRecord, encodeDns, RR, txtToMap } from '../src/printers/dns.ts';
import { browseIppPrinters, printersFromRecords } from '../src/printers/mdns.ts';
import { PORTS } from './helpers.ts';

const INSTANCE = 'Pantum BP2310W Series._ipp._tcp.local';
const RECORDS: { answers: DnsRecord[]; additionals: DnsRecord[] } = {
  answers: [{ name: '_ipp._tcp.local', rrtype: RR.PTR, ttl: 4500, data: { type: 'PTR', target: INSTANCE } }],
  additionals: [
    { name: INSTANCE, rrtype: RR.SRV, ttl: 120, cacheFlush: true, data: { type: 'SRV', priority: 0, weight: 0, port: 631, target: 'PANTUM-1A2B.local' } },
    {
      name: INSTANCE,
      rrtype: RR.TXT,
      ttl: 4500,
      cacheFlush: true,
      data: { type: 'TXT', entries: ['txtvers=1', 'rp=ipp/print', 'ty=Pantum BP2310W Series', 'pdl=application/octet-stream,image/urf,image/pwg-raster', 'URF=W8,SRGB24,RS300-600', 'Color=F'] },
    },
    { name: 'PANTUM-1A2B.local', rrtype: RR.A, ttl: 120, cacheFlush: true, data: { type: 'A', address: '192.168.1.50' } },
    { name: 'PANTUM-1A2B.local', rrtype: RR.AAAA, ttl: 120, data: { type: 'AAAA', address: 'fe80::1:2' } },
  ],
};

describe('DNS codec', () => {
  it('encodes a PTR query with the QU bit', () => {
    const q = buildQuery(['_ipp._tcp.local', '_ipps._tcp.local']);
    const m = decodeDns(q);
    expect(m.flags).toBe(0);
    expect(m.questions).toEqual([
      { name: '_ipp._tcp.local', type: RR.PTR, unicastResponse: true },
      { name: '_ipps._tcp.local', type: RR.PTR, unicastResponse: true },
    ]);
    // header + exact wire bytes of the first name
    expect([...q.subarray(0, 12)]).toEqual([0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0]);
    expect(Buffer.from(q.subarray(12, 12 + 17)).toString('latin1')).toBe('\x04_ipp\x04_tcp\x05local\x00');
  });

  it('round-trips PTR / SRV / TXT / A / AAAA records', () => {
    const bytes = encodeDns({ id: 0, flags: 0x8400, ...RECORDS });
    const m = decodeDns(bytes);
    expect(m.flags).toBe(0x8400);
    expect(m.answers).toEqual(RECORDS.answers.map((r) => ({ ...r, cacheFlush: false })));
    expect(m.additionals[0]).toEqual(RECORDS.additionals[0]);
    expect(m.additionals[1]!.data).toEqual(RECORDS.additionals[1]!.data);
    expect(m.additionals[2]!.data).toEqual({ type: 'A', address: '192.168.1.50' });
    expect(m.additionals[3]!.data).toEqual({ type: 'AAAA', address: 'fe80:0:0:0:0:0:1:2' });
    expect(encodeDns(m)).toEqual(bytes);
  });

  it('follows compression pointers', () => {
    // answer: PTR _ipp._tcp.local → "Lab._ipp._tcp.local" written as "Lab" + pointer to offset 12
    const head = [0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 0];
    const name = [4, ...Buffer.from('_ipp'), 4, ...Buffer.from('_tcp'), 5, ...Buffer.from('local'), 0]; // at 12
    const rr = [0xc0, 12, 0, 12, 0, 1, 0, 0, 0x11, 0x94]; // name ptr, type PTR, class IN, ttl 4500
    const rdata = [3, ...Buffer.from('Lab'), 0xc0, 12];
    const pkt = Uint8Array.from([...head, ...name.map(() => 0).slice(0, 0), ...name, ...rr, 0, rdata.length, ...rdata]);
    // the "name" bytes sit at offset 12 but the header says 0 questions — valid: pointers may target any offset
    const m = decodeDns(pkt.slice(0, 12).length ? Uint8Array.from([...head.slice(0, 12), ...name, ...rr, 0, rdata.length, ...rdata]) : pkt);
    expect(m.answers[0]).toMatchObject({ name: '_ipp._tcp.local', data: { type: 'PTR', target: 'Lab._ipp._tcp.local' } });
  });

  it('rejects malformed messages', () => {
    expect(() => decodeDns(new Uint8Array(5))).toThrow(DnsParseError);
    const loop = Uint8Array.from([0, 0, 0x84, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0xc0, 12, 0, 12, 0, 1]);
    expect(() => decodeDns(loop)).toThrow(DnsParseError);
    const trunc = encodeDns({ id: 0, flags: 0x8400, ...RECORDS }).slice(0, 60);
    expect(() => decodeDns(trunc)).toThrow(DnsParseError);
  });

  it('parses TXT key/values (lower-cased keys, first wins)', () => {
    expect(txtToMap(['rp=ipp/print', 'TY=Pantum', 'flag', 'rp=other'])).toEqual({ rp: 'ipp/print', ty: 'Pantum', flag: '' });
  });
});

describe('mDNS printer discovery', () => {
  it('builds printer URIs from records', () => {
    const p = printersFromRecords([...RECORDS.answers, ...RECORDS.additionals]);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({
      name: 'Pantum BP2310W Series',
      uri: 'ipp://192.168.1.50:631/ipp/print',
      makeAndModel: 'Pantum BP2310W Series',
      driverless: true,
      secure: false,
    });
  });

  it('prefers ipp over ipps for the same printer', () => {
    const ipps = INSTANCE.replace('_ipp.', '_ipps.');
    const recs: DnsRecord[] = [
      ...RECORDS.answers,
      ...RECORDS.additionals,
      { name: '_ipps._tcp.local', rrtype: RR.PTR, ttl: 1, data: { type: 'PTR', target: ipps } },
      { name: ipps, rrtype: RR.SRV, ttl: 1, data: { type: 'SRV', priority: 0, weight: 0, port: 443, target: 'PANTUM-1A2B.local' } },
    ];
    const p = printersFromRecords(recs);
    expect(p).toHaveLength(1);
    expect(p[0]!.uri.startsWith('ipp://')).toBe(true);
  });

  it('browses over UDP and collects responses within the timeout', async () => {
    const responder = createSocket('udp4');
    let queries = 0;
    responder.on('message', (msg, rinfo) => {
      const q = decodeDns(new Uint8Array(msg));
      if (q.questions.some((x) => x.name === '_ipp._tcp.local' && x.type === RR.PTR)) {
        queries++;
        responder.send(encodeDns({ id: 0, flags: 0x8400, ...RECORDS }), rinfo.port, rinfo.address);
        responder.send(Buffer.from('garbage'), rinfo.port, rinfo.address); // must be ignored
      }
    });
    await new Promise<void>((r) => responder.bind(PORTS.mdns, '127.0.0.1', () => r()));
    try {
      const t0 = Date.now();
      const found = await browseIppPrinters({ address: '127.0.0.1', port: PORTS.mdns, timeoutMs: 400, resendMs: 150 });
      expect(Date.now() - t0).toBeGreaterThanOrEqual(380);
      expect(queries).toBeGreaterThanOrEqual(1);
      expect(found.map((f) => f.uri)).toEqual(['ipp://192.168.1.50:631/ipp/print']);
    } finally {
      responder.close();
    }
  });

  it('returns an empty list when nobody answers', async () => {
    expect(await browseIppPrinters({ address: '127.0.0.1', port: PORTS.mdns, timeoutMs: 150 })).toEqual([]);
  });
});
