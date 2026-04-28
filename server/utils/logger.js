// Structured logging utility with severity levels and request ID tracing
// Validates: Requirements 10.2, 17.4

const LEVELS = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3,
};

// Default minimum level; override via LOG_LEVEL env var
const minLevel = LEVELS[process.env.LOG_LEVEL?.toUpperCase()] ?? LEVELS.DEBUG;

/**
 * Format a structured log entry and write it to stdout/stderr.
 * Each entry includes: timestamp, level, requestId (if available), message, and optional metadata.
 */
function log(level, { message, requestId, ...metadata }) {
  if (LEVELS[level] == null || LEVELS[level] < minLevel) return;

  const entry = {
    timestamp: new Date().toISOString(),
    level,
    ...(requestId ? { requestId } : {}),
    message: message ?? '',
    ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
  };

  const line = JSON.stringify(entry);

  if (level === 'ERROR' || level === 'WARN') {
    process.stderr.write(line + '\n');
  } else {
    process.stdout.write(line + '\n');
  }

  return entry;
}

const logger = {
  debug: (meta) => log('DEBUG', typeof meta === 'string' ? { message: meta } : meta),
  info: (meta) => log('INFO', typeof meta === 'string' ? { message: meta } : meta),
  warn: (meta) => log('WARN', typeof meta === 'string' ? { message: meta } : meta),
  error: (meta) => log('ERROR', typeof meta === 'string' ? { message: meta } : meta),
};

export { logger, log, LEVELS };
export default logger;
