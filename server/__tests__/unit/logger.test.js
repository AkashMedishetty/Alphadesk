import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { log, logger, LEVELS } from '../../utils/logger.js';

describe('logger', () => {
  let stdoutSpy;
  let stderrSpy;

  beforeEach(() => {
    stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('log()', () => {
    it('produces a structured JSON entry with timestamp, level, and message', () => {
      const entry = log('INFO', { message: 'hello' });
      expect(entry).toMatchObject({
        level: 'INFO',
        message: 'hello',
      });
      expect(entry.timestamp).toBeDefined();
      // ISO 8601 format check
      expect(new Date(entry.timestamp).toISOString()).toBe(entry.timestamp);
    });

    it('includes requestId when provided', () => {
      const entry = log('DEBUG', { message: 'req', requestId: 'abc-123' });
      expect(entry.requestId).toBe('abc-123');
    });

    it('omits requestId when not provided', () => {
      const entry = log('INFO', { message: 'no req' });
      expect(entry).not.toHaveProperty('requestId');
    });

    it('includes extra metadata fields', () => {
      const entry = log('WARN', { message: 'slow', duration: 1200, endpoint: '/api/analyze' });
      expect(entry.metadata).toEqual({ duration: 1200, endpoint: '/api/analyze' });
    });

    it('writes ERROR and WARN to stderr', () => {
      log('ERROR', { message: 'fail' });
      expect(stderrSpy).toHaveBeenCalled();
      expect(stdoutSpy).not.toHaveBeenCalled();

      stderrSpy.mockClear();
      stdoutSpy.mockClear();

      log('WARN', { message: 'caution' });
      expect(stderrSpy).toHaveBeenCalled();
      expect(stdoutSpy).not.toHaveBeenCalled();
    });

    it('writes DEBUG and INFO to stdout', () => {
      log('DEBUG', { message: 'trace' });
      expect(stdoutSpy).toHaveBeenCalled();
      expect(stderrSpy).not.toHaveBeenCalled();

      stdoutSpy.mockClear();
      stderrSpy.mockClear();

      log('INFO', { message: 'info' });
      expect(stdoutSpy).toHaveBeenCalled();
      expect(stderrSpy).not.toHaveBeenCalled();
    });

    it('writes valid JSON to the output stream', () => {
      log('INFO', { message: 'json check' });
      const written = stdoutSpy.mock.calls[0][0];
      const parsed = JSON.parse(written.trim());
      expect(parsed.message).toBe('json check');
    });
  });

  describe('logger convenience methods', () => {
    it('logger.debug writes a DEBUG entry', () => {
      const entry = logger.debug({ message: 'dbg' });
      expect(entry.level).toBe('DEBUG');
    });

    it('logger.info writes an INFO entry', () => {
      const entry = logger.info({ message: 'inf' });
      expect(entry.level).toBe('INFO');
    });

    it('logger.warn writes a WARN entry', () => {
      const entry = logger.warn({ message: 'wrn' });
      expect(entry.level).toBe('WARN');
    });

    it('logger.error writes an ERROR entry', () => {
      const entry = logger.error({ message: 'err' });
      expect(entry.level).toBe('ERROR');
    });

    it('accepts a plain string as shorthand', () => {
      const entry = logger.info('simple message');
      expect(entry.message).toBe('simple message');
      expect(entry.level).toBe('INFO');
    });
  });

  describe('LEVELS', () => {
    it('defines four severity levels in ascending order', () => {
      expect(LEVELS.DEBUG).toBeLessThan(LEVELS.INFO);
      expect(LEVELS.INFO).toBeLessThan(LEVELS.WARN);
      expect(LEVELS.WARN).toBeLessThan(LEVELS.ERROR);
    });
  });
});
