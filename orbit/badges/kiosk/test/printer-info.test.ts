import { describe, expect, it } from 'vitest';
import { parseDeviceId, driverlessHint, pageSizeChoices, suggestSyntheticMediaType, validateProfile, lpOptions, blankProfile, extraOptions, darknessKey } from '../src/lib/printer-info.ts';
import { BP2310_OPTIONS } from '../src/mock/data.ts';

describe('printer info', () => {
  it('parses IEEE-1284 device IDs incl. long keys', () => {
    expect(parseDeviceId('MFG:Pantum;CMD:GDI,PJL;MDL:BP2310 Series;CLS:PRINTER;')).toEqual({ MFG: 'Pantum', CMD: 'GDI,PJL', MDL: 'BP2310 Series', CLS: 'PRINTER' });
    expect(parseDeviceId('MANUFACTURER:HP;COMMAND SET:PCL,PDF,PWGRaster,URF;MODEL:M110w;')).toMatchObject({ MFG: 'HP', CMD: 'PCL,PDF,PWGRaster,URF', MDL: 'M110w' });
    expect(parseDeviceId(undefined)).toEqual({});
  });

  it('tells whether a printer can work driverless', () => {
    const pantum = driverlessHint('MFG:Pantum;CMD:GDI,PJL;MDL:BP2310 Series;');
    expect(pantum.driverless).toBe(false);
    expect(pantum.note).toMatch(/Pantum’s own driver/);
    const hp = driverlessHint('MFG:HP;CMD:PCL,PDF,PWGRaster,URF;MDL:M110w;');
    expect(hp.driverless).toBe(true);
    expect(hp.formats).toEqual(expect.arrayContaining(['PWG Raster', 'Apple Raster (URF)', 'PDF']));
    expect(driverlessHint('MFG:X;CMD:PCL5e;').driverless).toBe(false);
    expect(driverlessHint('').note).toMatch(/No IEEE-1284/);
  });

  it('derives choices from the BP2310 PPD options', () => {
    expect(pageSizeChoices(BP2310_OPTIONS)).toEqual(['A4', 'A5', 'A6', 'B5', 'Letter', 'Legal', 'Custom']);
    expect(suggestSyntheticMediaType(BP2310_OPTIONS)).toBe('Label');
    expect(darknessKey(BP2310_OPTIONS)).toBe('TonerDarkness');
    expect(extraOptions(BP2310_OPTIONS).map((o) => o.key)).toEqual(['TonerSave']);
  });

  it('validates profiles against the driver', () => {
    const p = { ...blankProfile(), name: 'Synthetic', mediaType: 'Label', inputSlot: 'Manual' };
    expect(validateProfile(p, BP2310_OPTIONS)).toEqual([]);
    const bad = { ...p, name: ' ', mediaType: 'Glossy', pageSize: 'Custom', customWmm: 20, customHmm: 400, offsetXmm: 12, driverOptions: { TonerSave: 'Maybe' } };
    const errs = validateProfile(bad, BP2310_OPTIONS);
    expect(errs.join('\n')).toMatch(/name/);
    expect(errs.join('\n')).toMatch(/Custom width/);
    expect(errs.join('\n')).toMatch(/Custom height/);
    expect(errs.join('\n')).toMatch(/offsets/);
    expect(errs.join('\n')).toMatch(/Glossy/);
    expect(errs.join('\n')).toMatch(/Toner Save/);
  });

  it('builds the lp -o list (always no scaling)', () => {
    const p = { ...blankProfile(), name: 'x', pageSize: 'Custom', customWmm: 98, customHmm: 138, mediaType: 'Label', inputSlot: 'Manual', darkness: '4', resolution: '600dpi', driverOptions: { TonerSave: 'Off' } };
    expect(lpOptions(p, BP2310_OPTIONS)).toEqual([
      'PageSize=Custom.98x138mm',
      'MediaType=Label',
      'InputSlot=Manual',
      'Resolution=600dpi',
      'TonerDarkness=4',
      'TonerSave=Off',
      'fit-to-page=false',
      'scaling=100',
    ]);
  });
});
