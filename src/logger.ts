/**
 * @file logger.ts
 * @desc Injectable, level-gated logging for samlify. The fork has no logging
 * facility of its own (a handful of bare `console.*` calls), so this module
 * adds a duck-typed `Logger` contract plus a dependency-free console fallback.
 * Consumers inject their own structured logger (e.g. winston) via
 * {@link setLogger}; standalone users raise verbosity via {@link setLogLevel}
 * or the `SAMLFY_LOG_LEVEL` environment variable.
 */

/** Log severity, least to most verbose. */
export type LogLevel = 'silent' | 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';

/**
 * Duck-typed logger interface. Only `error` and `warn` are required so a
 * minimal `{ error, warn }` object qualifies; higher levels degrade to the
 * first available method. Mirrors the shape of the app's winston logger.
 */
export interface Logger {
  fatal?(...args: unknown[]): void;
  error(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  info?(...args: unknown[]): void;
  debug?(...args: unknown[]): void;
  trace?(...args: unknown[]): void;
  /** Optional short-circuit guard so callers can skip building a payload. */
  isLevelEnabled?(level: string): boolean;
}

/** Per-component logger returned by {@link createLogger}. */
export interface ComponentLogger {
  fatal(...args: unknown[]): void;
  error(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  info(...args: unknown[]): void;
  debug(...args: unknown[]): void;
  trace(...args: unknown[]): void;
  isLevelEnabled(level: LogLevel): boolean;
}

/** Numeric severity ordering; `silent` ranks below every real level. */
const RANK: Record<LogLevel, number> = {
  silent: 0,
  fatal: 1,
  error: 2,
  warn: 3,
  info: 4,
  debug: 5,
  trace: 6,
};

/** Ordered fallback chain: degrade a level to the first method a logger has. */
const FALLBACK: Record<LogLevel, LogLevel[]> = {
  silent: [],
  fatal: ['fatal', 'error'],
  error: ['error'],
  warn: ['warn', 'error'],
  info: ['info', 'warn', 'error'],
  debug: ['debug', 'info', 'warn', 'error'],
  trace: ['trace', 'debug', 'info', 'warn', 'error'],
};

const VALID_LEVELS: readonly LogLevel[] = ['silent', 'fatal', 'error', 'warn', 'info', 'debug', 'trace'];

function isLogLevel(value: string | undefined): value is LogLevel {
  return (VALID_LEVELS as readonly string[]).includes(value ?? '');
}

/** Injected logger; `null` means "use the built-in console logger". */
let injectedLogger: Logger | null = null;

/** Explicit level for the console logger; `null` means "not yet resolved". */
let explicitConsoleLevel: LogLevel | null = null;

/** `SAMLFY_LOG_LEVEL`, read once at first use (matches the plan's D3). */
let envLevel: LogLevel | undefined;

function resolveConsoleLevel(): LogLevel {
  if (explicitConsoleLevel !== null) {
    return explicitConsoleLevel;
  }
  if (envLevel === undefined) {
    envLevel = isLogLevel(process.env.SAMLFY_LOG_LEVEL) ? process.env.SAMLFY_LOG_LEVEL : 'warn';
  }
  return envLevel;
}

/**
 * The built-in console logger. Level `warn` by default (preserving the fork's
 * historical output), overridable via `SAMLFY_LOG_LEVEL` or {@link setLogLevel}.
 * Methods resolve the global `console` at call time so test spies that swap
 * `console.warn`/`console.error` still intercept output.
 */
function buildConsoleLogger(): Logger {
  const enabled = (level: LogLevel): boolean => RANK[level] <= RANK[resolveConsoleLevel()];
  return {
    fatal: (...args: unknown[]) => {
      if (enabled('fatal')) {
        console.error(...args);
      }
    },
    error: (...args: unknown[]) => {
      if (enabled('error')) {
        console.error(...args);
      }
    },
    warn: (...args: unknown[]) => {
      if (enabled('warn')) {
        console.warn(...args);
      }
    },
    info: (...args: unknown[]) => {
      if (enabled('info')) {
        console.info(...args);
      }
    },
    debug: (...args: unknown[]) => {
      if (enabled('debug')) {
        console.debug(...args);
      }
    },
    trace: (...args: unknown[]) => {
      if (enabled('trace')) {
        console.debug(...args);
      }
    },
    isLevelEnabled: (level: string) => isLogLevel(level) && enabled(level),
  };
}

let defaultLogger: Logger | undefined;

function effectiveLogger(): Logger {
  return injectedLogger ?? (defaultLogger ??= buildConsoleLogger());
}

/**
 * Inject (or clear) the logger samlify emits through. Pass `null` to restore
 * the built-in console logger. Safe under ESM: the singleton has no dual
 * package hazard.
 *
 * @param logger a {@link Logger}-shaped object, or `null`
 */
export function setLogger(logger: Logger | null): void {
  injectedLogger = logger;
}

/**
 * Set the built-in console logger's verbosity. Only affects the fallback
 * logger; an injected logger governs its own level. `setLogLevel` wins over
 * `SAMLFY_LOG_LEVEL`.
 *
 * @param level target severity (`silent` disables all output)
 */
export function setLogLevel(level: LogLevel): void {
  explicitConsoleLevel = isLogLevel(level) ? level : 'warn';
}

/** Resolve the method name a requested level degrades to on a logger. */
function resolveMethod(logger: Logger, level: LogLevel): LogLevel | undefined {
  return FALLBACK[level].find(candidate => typeof (logger as unknown as Record<string, unknown>)[candidate] === 'function');
}

/**
 * Build the per-component logger for a source module. Each event is prefixed
 * with `[samlify/<component>]`; the injected logger is expected to be
 * prefixless so the fork owns the full prefix (plan decision D5).
 *
 * @param component source module name (e.g. `flow`, `binding-post`)
 */
export function createLogger(component: string): ComponentLogger {
  const prefix = `[samlify/${component}]`;

  const isLevelEnabled = (level: LogLevel): boolean => {
    const logger = effectiveLogger();
    const target = resolveMethod(logger, level);
    if (target === undefined) {
      return false;
    }
    return typeof logger.isLevelEnabled === 'function' ? logger.isLevelEnabled(target) : true;
  };

  const emit = (level: LogLevel, args: unknown[]): void => {
    if (!isLevelEnabled(level)) {
      return;
    }
    const logger = effectiveLogger();
    const target = resolveMethod(logger, level);
    if (target === undefined) {
      return;
    }
    const method = (logger as unknown as Record<string, (...a: unknown[]) => void>)[target];
    if (typeof method !== 'function') {
      return;
    }
    const prefixed = args.length > 0 && typeof args[0] === 'string'
      ? [`${prefix} ${args[0]}`, ...args.slice(1)]
      : [prefix, ...args];
    method(...prefixed);
  };

  return {
    fatal: (...args: unknown[]) => emit('fatal', args),
    error: (...args: unknown[]) => emit('error', args),
    warn: (...args: unknown[]) => emit('warn', args),
    info: (...args: unknown[]) => emit('info', args),
    debug: (...args: unknown[]) => emit('debug', args),
    trace: (...args: unknown[]) => emit('trace', args),
    isLevelEnabled,
  };
}
