import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(import.meta.dirname, '..', 'src');

describe('isomorphic core', () => {
  const files = readdirSync(SRC).filter((f) => f.endsWith('.ts'));
  it.each(files)('%s uses no Node or DOM APIs', (f) => {
    const src = readFileSync(join(SRC, f), 'utf8');
    expect(src).not.toMatch(/from ['"]node:/);
    expect(src).not.toMatch(/require\(/);
    expect(src).not.toMatch(/\b(document|window|navigator|Buffer|process)\./);
    expect(src).not.toMatch(/from ['"]\.\/node\//);
  });
  it('core index does not re-export node helpers', () => {
    expect(readFileSync(join(SRC, 'index.ts'), 'utf8')).not.toMatch(/from '\.\/node/);
  });
});
