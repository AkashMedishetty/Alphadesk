import { describe, expect, it } from 'vitest';
import { type IppAttribute, attr } from '../src/ipp.ts';
import {
  chooseFormat,
  mediaColAttr,
  mediaSupported,
  parseMediaName,
  parsePrinterStatus,
  parseStateReason,
  parseUrfSupported,
} from '../src/printer.ts';
import { simplifyAttributes } from '../src/ipp.ts';

const fmt = (...f: string[]) => attr.mimeMediaType('document-format-supported', 'application/octet-stream', ...f);
const pwgRes = (...d: number[]) => attr.resolution('pwg-raster-document-resolution-supported', ...d.map((x) => [x, x] as [number, number]));
const urf = (...k: string[]) => attr.keyword('urf-supported', ...k);

describe('chooseFormat', () => {
  it('prefers PWG at 300 dpi when both are offered', () => {
    const a = [fmt('image/pwg-raster', 'image/urf'), pwgRes(300, 600), urf('V1.4', 'W8', 'RS300-600')];
    expect(chooseFormat(a)).toMatchObject({ format: 'image/pwg-raster', dpi: 300 });
  });
  it('uses URF at 300 when PWG only offers 600', () => {
    const a = [fmt('image/pwg-raster', 'image/urf'), pwgRes(600), urf('W8', 'RS300-600')];
    expect(chooseFormat(a)).toMatchObject({ format: 'image/urf', dpi: 300 });
  });
  it('falls back to PWG 600 when that is all there is', () => {
    expect(chooseFormat([fmt('image/pwg-raster'), pwgRes(600)])).toMatchObject({ format: 'image/pwg-raster', dpi: 600 });
  });
  it('URF-only printers (AirPrint) work', () => {
    expect(chooseFormat([fmt('image/urf'), urf('V1.4', 'CP1', 'W8', 'RS600')])).toMatchObject({ format: 'image/urf', dpi: 600 });
  });
  it('picks the smallest resolution above the preferred one, else the largest', () => {
    expect(chooseFormat([fmt('image/pwg-raster'), pwgRes(203, 406, 812)])).toMatchObject({ dpi: 406 });
    expect(chooseFormat([fmt('image/pwg-raster'), pwgRes(150, 203)])).toMatchObject({ dpi: 203 });
    expect(chooseFormat([fmt('image/pwg-raster'), pwgRes(300, 600)], { preferDpi: 600 })).toMatchObject({ dpi: 600 });
  });
  it('assumes 300 dpi if the resolution attribute is missing', () => {
    expect(chooseFormat([fmt('image/pwg-raster')])).toMatchObject({ format: 'image/pwg-raster', dpi: 300 });
  });
  it('honours an explicit format preference', () => {
    const a = [fmt('image/pwg-raster', 'image/urf'), pwgRes(300), urf('W8', 'RS300')];
    expect(chooseFormat(a, { prefer: 'image/urf' })).toMatchObject({ format: 'image/urf', dpi: 300 });
  });
  it('ignores URF without a usable colour space and throws when nothing fits', () => {
    expect(() => chooseFormat([fmt('image/urf'), urf('V1.4', 'CP255', 'RS600')])).toThrow(/neither/);
    expect(() => chooseFormat([fmt('application/pdf', 'image/jpeg')])).toThrow(/application\/pdf/);
  });
  it('parses urf-supported keywords', () => {
    expect(parseUrfSupported(['V1.4', 'CP1', 'W8', 'SRGB24', 'RS300-600', 'DM3', 'PQ3-4-5'])).toEqual({
      resolutions: [300, 600],
      gray8: true,
      rgb24: true,
      duplex: true,
      qualities: [3, 4, 5],
    });
  });
});

describe('printer status', () => {
  const base = (over: IppAttribute[] = []): IppAttribute[] => [
    attr.enum('printer-state', 3),
    attr.keyword('printer-state-reasons', 'none'),
    attr.boolean('printer-is-accepting-jobs', true),
    attr.text('printer-make-and-model', 'Pantum BP2310 Series'),
    attr.text('marker-names', 'Black Toner'),
    attr.keyword('marker-types', 'toner'),
    attr.name('marker-colors', '#000000'),
    attr.integer('marker-levels', 64),
    attr.integer('marker-low-levels', 10),
    attr.integer('marker-high-levels', 100),
    attr.keyword('media-supported', 'iso_a4_210x297mm', 'iso_a6_105x148mm', 'custom_min_76.2x116mm', 'custom_max_216x356mm'),
    attr.keyword('media-ready', 'iso_a4_210x297mm'),
    ...over,
  ];
  const withOverride = (name: string, a: IppAttribute) => base().map((x) => (x.name === name ? a : x));

  it('ready printer with toner', () => {
    const s = parsePrinterStatus(base());
    expect(s).toMatchObject({ state: 'idle', summary: 'Ready', tonerPercent: 64, tonerLow: false, hasError: false, makeAndModel: 'Pantum BP2310 Series' });
    expect(s.markers[0]).toMatchObject({ name: 'Black Toner', level: 64, low: false });
    expect(s.mediaReady).toEqual(['iso_a4_210x297mm']);
  });
  it('out of paper', () => {
    const s = parsePrinterStatus(
      withOverride('printer-state-reasons', attr.keyword('printer-state-reasons', 'media-empty-error', 'media-needed-error')).map((x) =>
        x.name === 'printer-state' ? attr.enum('printer-state', 5) : x,
      ),
    );
    expect(s).toMatchObject({ state: 'stopped', mediaEmpty: true, hasError: true, summary: 'Out of paper' });
  });
  it('toner low via reason or level', () => {
    expect(parsePrinterStatus(withOverride('marker-levels', attr.integer('marker-levels', 8)))).toMatchObject({ tonerLow: true, summary: 'Toner low (8%)' });
    expect(parsePrinterStatus(withOverride('printer-state-reasons', attr.keyword('printer-state-reasons', 'toner-low-warning')))).toMatchObject({
      tonerLow: true,
      hasError: false,
    });
  });
  it('jam / door / unknown markers', () => {
    expect(parsePrinterStatus(withOverride('printer-state-reasons', attr.keyword('printer-state-reasons', 'media-jam-error'))).summary).toBe('Paper jam');
    expect(parsePrinterStatus(withOverride('printer-state-reasons', attr.keyword('printer-state-reasons', 'door-open-report'))).doorOpen).toBe(true);
    expect(parsePrinterStatus(withOverride('marker-levels', attr.integer('marker-levels', -1))).tonerPercent).toBeNull();
  });
  it('state reason severities', () => {
    expect(parseStateReason('toner-low-warning')).toEqual({ keyword: 'toner-low', severity: 'warning', raw: 'toner-low-warning' });
    expect(parseStateReason('paused')).toMatchObject({ severity: 'error' });
  });
  it('margins from media-col-database and from *-margin-supported', () => {
    const db = attr.collection(
      'media-col-database',
      [attr.integer('media-top-margin', 500), attr.integer('media-bottom-margin', 423), attr.integer('media-left-margin', 423), attr.integer('media-right-margin', 423)],
      [attr.integer('media-top-margin', 423), attr.integer('media-bottom-margin', 423), attr.integer('media-left-margin', 300), attr.integer('media-right-margin', 423)],
    );
    expect(parsePrinterStatus(base([db])).marginsMm).toEqual({ top: 4.23, bottom: 4.23, left: 3, right: 4.23 });
    expect(parsePrinterStatus(base([attr.integer('media-top-margin-supported', 0, 420), attr.integer('media-bottom-margin-supported', 420), attr.integer('media-left-margin-supported', 420), attr.integer('media-right-margin-supported', 420)])).marginsMm).toEqual({
      top: 0,
      bottom: 4.2,
      left: 4.2,
      right: 4.2,
    });
    expect(parsePrinterStatus(base()).marginsMm).toBeNull();
  });
});

describe('media helpers', () => {
  it('parses PWG media names', () => {
    expect(parseMediaName('iso_a6_105x148mm')).toEqual({ width: 105, height: 148 });
    expect(parseMediaName('na_letter_8.5x11in')).toEqual({ width: 215.9, height: 279.4 });
    expect(parseMediaName('weird')).toBeNull();
  });
  it('checks media support by name, size and custom range', () => {
    const s = { mediaSupported: ['iso_a4_210x297mm', 'custom_min_76.2x116mm', 'custom_max_216x356mm'] };
    expect(mediaSupported(s, 'iso_a4_210x297mm')).toBe(true);
    expect(mediaSupported(s, 'iso_a6_105x148mm')).toBe(true); // via custom range
    expect(mediaSupported(s, 'om_small_50x50mm')).toBe(false);
    expect(mediaSupported({ mediaSupported: ['iso_a4_210x297mm'] }, 'om_a4ish_210.5x297mm')).toBe(true);
    expect(mediaSupported({ mediaSupported: [] }, 'iso_a6_105x148mm')).toBe(true);
  });
  it('builds media-col in hundredths of mm', () => {
    const c = mediaColAttr({ width: 105, height: 148 }, { mediaType: 'cardstock', marginsMm: 0 });
    expect(simplifyAttributes([c])['media-col']).toEqual({
      'media-size': { 'x-dimension': 10500, 'y-dimension': 14800 },
      'media-type': 'cardstock',
      'media-top-margin': 0,
      'media-right-margin': 0,
      'media-bottom-margin': 0,
      'media-left-margin': 0,
    });
  });
});
