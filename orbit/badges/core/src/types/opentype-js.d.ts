// Minimal ambient types for the parts of opentype.js 2.x that badge-core uses.
// (Kept local so core does not pull DOM lib types in via @types/opentype.js.)
declare module 'opentype.js' {
  export interface OtPathCommand {
    type: 'M' | 'L' | 'Q' | 'C' | 'Z';
    x?: number;
    y?: number;
    x1?: number;
    y1?: number;
    x2?: number;
    y2?: number;
  }
  export interface OtPath {
    commands: OtPathCommand[];
  }
  export interface OtGlyph {
    index: number;
    name?: string | null;
    unicode?: number;
    advanceWidth?: number;
    getPath(x?: number, y?: number, fontSize?: number): OtPath;
  }
  export interface OtFont {
    unitsPerEm: number;
    ascender: number;
    descender: number;
    names: Record<string, Record<string, string> | undefined>;
    tables: Record<string, any>;
    glyphs: { length: number; get(index: number): OtGlyph };
    position: {
      getDefaultScriptName(): string;
      getKerningTables(script: string, language?: string): unknown;
      getKerningValue(tables: unknown, left: number, right: number): number;
    };
    charToGlyphIndex(c: string): number;
    stringToGlyphs(s: string, options?: Record<string, unknown>): OtGlyph[];
    getKerningValue(left: OtGlyph | number, right: OtGlyph | number): number;
  }
  export function parse(buffer: ArrayBuffer, options?: Record<string, unknown>): OtFont;
  const _default: { parse: typeof parse };
  export default _default;
}
