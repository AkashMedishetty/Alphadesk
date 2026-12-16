import { describe, expect, it } from 'vitest';
import { WedgeDetector, codeFromScan, isTextTarget } from '../src/lib/wedge.ts';

function feed(d: WedgeDetector, text: string, gap: number, start = 0, target?: unknown) {
  let t = start;
  const clock = { now: () => t };
  const consumed: boolean[] = [];
  for (const ch of text) {
    consumed.push(d.handle({ key: ch === '\n' ? 'Enter' : ch, target }));
    t += gap;
    clock.now();
  }
  return consumed;
}

describe('WedgeDetector', () => {
  it('emits a fast burst ending in Enter', () => {
    let t = 0;
    const got: string[] = [];
    const d = new WedgeDetector({ onScan: (c) => got.push(c), now: () => t });
    for (const ch of 'ORB-00042') {
      d.handle({ key: ch });
      t += 8;
    }
    expect(d.handle({ key: 'Enter' })).toBe(true);
    expect(got).toEqual(['ORB-00042']);
  });

  it('ignores human typing speed', () => {
    let t = 0;
    const got: string[] = [];
    const d = new WedgeDetector({ onScan: (c) => got.push(c), now: () => t });
    for (const ch of 'hello') {
      d.handle({ key: ch });
      t += 140;
    }
    d.handle({ key: 'Enter' });
    expect(got).toEqual([]);
  });

  it('ignores keys typed into text fields', () => {
    let t = 0;
    const got: string[] = [];
    const d = new WedgeDetector({ onScan: (c) => got.push(c), now: () => t });
    const input = { tagName: 'INPUT', type: 'search' };
    for (const ch of 'ORB-1234') {
      expect(d.handle({ key: ch, target: input })).toBe(false);
      t += 5;
    }
    d.handle({ key: 'Enter', target: input });
    expect(got).toEqual([]);
  });

  it('resets on a long gap and on modifier combos; ignores short codes', () => {
    let t = 0;
    const got: string[] = [];
    const d = new WedgeDetector({ onScan: (c) => got.push(c), now: () => t, minLength: 4 });
    for (const ch of 'AB') {
      d.handle({ key: ch });
      t += 5;
    }
    t += 500; // pause
    for (const ch of 'CDEFG') {
      d.handle({ key: ch });
      t += 5;
    }
    d.handle({ key: 'Enter' });
    expect(got).toEqual(['CDEFG']);
    for (const ch of 'XYZ') {
      d.handle({ key: ch });
      t += 5;
    }
    d.handle({ key: 'Enter' });
    expect(got).toEqual(['CDEFG']); // too short
    d.handle({ key: 'a' });
    d.handle({ key: 'v', ctrlKey: true });
    d.handle({ key: 'Enter' });
    expect(got).toEqual(['CDEFG']);
    // Shift between characters (uppercase from a scanner) is fine
    for (const k of ['Shift', 'Q', 'Shift', 'R', '1', '2', 'Tab']) {
      d.handle({ key: k });
      t += 4;
    }
    expect(got).toEqual(['CDEFG', 'QR12']);
  });

  it('isTextTarget', () => {
    expect(isTextTarget({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(isTextTarget({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isTextTarget({ tagName: 'INPUT', type: 'text', readOnly: true })).toBe(false);
    expect(isTextTarget({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTextTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isTextTarget({ tagName: 'BUTTON' })).toBe(false);
    expect(isTextTarget(null)).toBe(false);
  });
  void feed;
});

describe('codeFromScan', () => {
  it('handles bare codes, deep links and JSON', () => {
    expect(codeFromScan(' ORB-00042 ')).toBe('ORB-00042');
    expect(codeFromScan('http://10.0.0.2:7300/#/print?code=ORB-7&template=a6-portrait')).toBe('ORB-7');
    expect(codeFromScan('https://reg.example.com/a/REG%2D9001')).toBe('REG-9001');
    expect(codeFromScan('{"code":"X-1","name":"A"}')).toBe('X-1');
    expect(codeFromScan('{"ticket":123}')).toBe('123');
    expect(codeFromScan('')).toBe('');
  });
});
