export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

export interface Logger {
  debug(message: string): void;
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  child(prefix: string): Logger;
}

export interface LoggerOptions {
  level?: LogLevel;
  prefix?: string;
  sinkInfo?: (message: string) => void;
  sinkError?: (message: string) => void;
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const level = options.level ?? 'info';
  const threshold = LEVEL_ORDER[level];
  const prefix = options.prefix ?? '';
  const sinkInfo = options.sinkInfo ?? ((message: string) => process.stdout.write(`${message}\n`));
  const sinkError = options.sinkError ?? ((message: string) => process.stderr.write(`${message}\n`));

  const format = (message: string) => (prefix ? `${prefix} ${message}` : message);

  return {
    debug(message) {
      if (LEVEL_ORDER.debug >= threshold) {
        sinkInfo(format(message));
      }
    },
    info(message) {
      if (LEVEL_ORDER.info >= threshold) {
        sinkInfo(format(message));
      }
    },
    warn(message) {
      if (LEVEL_ORDER.warn >= threshold) {
        sinkError(format(`WARN ${message}`));
      }
    },
    error(message) {
      if (LEVEL_ORDER.error >= threshold) {
        sinkError(format(`ERROR ${message}`));
      }
    },
    child(childPrefix) {
      return createLogger({
        level,
        prefix: prefix ? `${prefix} ${childPrefix}` : childPrefix,
        sinkInfo,
        sinkError,
      });
    },
  };
}
