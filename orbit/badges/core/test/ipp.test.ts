import { describe, expect, it } from 'vitest';
import {
  type IppMessage,
  IppOp,
  attr,
  attrValues,
  decodeIpp,
  encodeIpp,
  findAttr,
  simplifyAttributes,
  statusName,
  isSuccess,
  IppParseError,
} from '../src/ipp.ts';
import { ippUriToHttp, toIppUri } from '../src/ipp-client.ts';

describe('IPP codec', () => {
  it('roundtrips every value tag, multi-values and nested collections', () => {
    const date = new Date(Date.UTC(2026, 2, 14, 9, 30, 15, 700));
    const msg: IppMessage = {
      version: [2, 0],
      code: IppOp.PrintJob,
      requestId: 42,
      groups: [
        {
          tag: 'operation',
          attributes: [
            attr.charset('attributes-charset', 'utf-8'),
            attr.naturalLanguage('attributes-natural-language', 'en'),
            attr.uri('printer-uri', 'ipp://10.0.0.5/ipp/print'),
            attr.name('requesting-user-name', 'kiosk-1'),
            attr.name('job-name', 'Badge — Zoë Ñúñez'),
            attr.mimeMediaType('document-format', 'image/pwg-raster'),
            attr.keyword('requested-attributes', 'printer-state', 'marker-levels', 'media-col-database'),
          ],
        },
        {
          tag: 'job',
          attributes: [
            attr.integer('copies', 2),
            attr.enum('print-quality', 4),
            attr.boolean('flag', true, false),
            attr.resolution('printer-resolution', [300, 300], [600, 1200, 3]),
            attr.range('copies-supported', [1, 99]),
            attr.dateTime('date-time-at-creation', date),
            attr.octetString('opaque', new Uint8Array([0, 1, 2, 255])),
            attr.text('job-message', 'hello'),
            { name: 'job-name-lang', tag: 'nameWithLanguage', values: [{ kind: 'lang', lang: 'hi', value: 'नमस्ते' }] },
            attr.uriScheme('scheme', 'ipp', 'ipps'),
            attr.noValue('nothing'),
            attr.collection('media-col', [
              attr.collection('media-size', [attr.integer('x-dimension', 10500), attr.integer('y-dimension', 14800)]),
              attr.keyword('media-type', 'cardstock'),
              attr.integer('media-top-margin', 400, 500),
            ]),
            attr.collection(
              'media-col-database',
              [attr.keyword('media-size-name', 'iso_a4_210x297mm')],
              [attr.keyword('media-size-name', 'iso_a6_105x148mm')],
            ),
          ],
        },
      ],
      data: new Uint8Array([1, 2, 3, 4, 5]),
    };
    const bytes = encodeIpp(msg);
    const back = decodeIpp(bytes);
    expect(back.version).toEqual([2, 0]);
    expect(back.code).toBe(IppOp.PrintJob);
    expect(back.requestId).toBe(42);
    expect(Array.from(back.data!)).toEqual([1, 2, 3, 4, 5]);
    expect(back.groups.map((g) => g.tag)).toEqual(['operation', 'job']);
    // structural equality (Uint8Array/Date compared by value)
    expect(JSON.parse(JSON.stringify(back.groups, (_, v) => (v instanceof Uint8Array ? Array.from(v) : v)))).toEqual(
      JSON.parse(JSON.stringify(msg.groups, (_, v) => (v instanceof Uint8Array ? Array.from(v) : v))),
    );
    // re-encoding is byte-identical
    expect(Buffer.from(encodeIpp(back)).equals(Buffer.from(bytes))).toBe(true);
    const job = simplifyAttributes(back.groups[1]!.attributes);
    expect(job['media-col']).toEqual({
      'media-size': { 'x-dimension': 10500, 'y-dimension': 14800 },
      'media-type': 'cardstock',
      'media-top-margin': [400, 500],
    });
    expect(job['media-col-database']).toEqual([{ 'media-size-name': 'iso_a4_210x297mm' }, { 'media-size-name': 'iso_a6_105x148mm' }]);
    expect(job['job-name-lang']).toBe('नमस्ते');
    expect((job['date-time-at-creation'] as Date).toISOString()).toBe(date.toISOString());
    expect(attrValues(back, 'requested-attributes')).toHaveLength(3);
    expect(findAttr(back, 'copies', 'operation')).toBeUndefined();
  });

  it('encodes the exact RFC 8010 wire format', () => {
    const bytes = encodeIpp({
      version: [1, 1],
      code: IppOp.GetPrinterAttributes,
      requestId: 1,
      groups: [{ tag: 'operation', attributes: [attr.charset('attributes-charset', 'utf-8'), attr.integer('n', -2)] }],
    });
    const hex = Buffer.from(bytes).toString('hex');
    expect(hex).toBe(
      '0101' + '000b' + '00000001' + '01' +
        '47' + '0012' + Buffer.from('attributes-charset').toString('hex') + '0005' + Buffer.from('utf-8').toString('hex') +
        '21' + '0001' + '6e' + '0004' + 'fffffffe' +
        '03',
    );
  });

  it('decodes a printer response with multiple groups and out-of-band values', () => {
    const resp = encodeIpp({
      version: [2, 0],
      code: 0x0001,
      requestId: 9,
      groups: [
        { tag: 'operation', attributes: [attr.charset('attributes-charset', 'utf-8')] },
        { tag: 'unsupported', attributes: [attr.unsupported('foo')] },
        { tag: 'job', attributes: [attr.integer('job-id', 7)] },
        { tag: 'job', attributes: [attr.integer('job-id', 8)] },
      ],
    });
    const m = decodeIpp(resp);
    expect(m.groups.map((g) => g.tag)).toEqual(['operation', 'unsupported', 'job', 'job']);
    expect(m.groups[1]!.attributes[0]!.tag).toBe('unsupported');
    expect(isSuccess(m.code)).toBe(true);
    expect(statusName(m.code)).toBe('successful-ok-ignored-or-substituted-attributes');
    expect(statusName(0x0507)).toBe('server-error-busy');
  });

  it('throws on malformed messages', () => {
    expect(() => decodeIpp(new Uint8Array([1, 1, 0, 0]))).toThrow(IppParseError);
    const ok = encodeIpp({ version: [1, 1], code: 0, requestId: 1, groups: [{ tag: 'operation', attributes: [attr.integer('a', 1)] }] });
    expect(() => decodeIpp(ok.subarray(0, ok.length - 3))).toThrow(IppParseError);
    expect(() => decodeIpp(ok.subarray(0, ok.length - 1))).toThrow(/end-of-attributes/);
  });
});

describe('printer URIs', () => {
  it('maps ipp:// to http://host:631', () => {
    expect(ippUriToHttp('ipp://192.168.1.50/ipp/print')).toBe('http://192.168.1.50:631/ipp/print');
    expect(ippUriToHttp('ipp://printer.local:8631/ipp/print')).toBe('http://printer.local:8631/ipp/print');
    expect(ippUriToHttp('ipps://p.local/ipp/print')).toBe('https://p.local:631/ipp/print');
    expect(ippUriToHttp('http://127.0.0.1:7390/ipp/print')).toBe('http://127.0.0.1:7390/ipp/print');
    expect(ippUriToHttp('ipp://10.0.0.9')).toBe('http://10.0.0.9:631/ipp/print');
    expect(toIppUri('http://127.0.0.1:7390/ipp/print')).toBe('ipp://127.0.0.1:7390/ipp/print');
    expect(() => ippUriToHttp('lpd://x')).toThrow();
  });
});
