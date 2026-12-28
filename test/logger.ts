import { afterEach, describe, expect, test, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as esaml2 from '../index';
import {
  createLogger,
  setLogger,
  setLogLevel,
  type Logger,
  type LogLevel,
} from '../src/logger';

const idpMetaXml = fs.readFileSync('./test/misc/idpmeta.xml');
const spMetaXml = fs.readFileSync('./test/misc/spmeta.xml');

/** A logger that records every level into a flat list of `[level, ...args]`. */
function recordingLogger(): { logger: Logger; calls: Array<{ level: string; args: unknown[] }> } {
  const calls: Array<{ level: string; args: unknown[] }> = [];
  const logger: Logger = {
    fatal: (...args) => calls.push({ level: 'fatal', args }),
    error: (...args) => calls.push({ level: 'error', args }),
    warn: (...args) => calls.push({ level: 'warn', args }),
    info: (...args) => calls.push({ level: 'info', args }),
    debug: (...args) => calls.push({ level: 'debug', args }),
    trace: (...args) => calls.push({ level: 'trace', args }),
  };
  return { logger, calls };
}

afterEach(() => {
  // Restore the defaults so tests can't leak state into each other.
  setLogger(null);
  setLogLevel('warn');
  delete process.env.SAMLFY_LOG_LEVEL;
});

describe('createLogger — level gating and prefix', () => {
  test('default console logger is silent below warn', () => {
    const spy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const log = createLogger('unit');
    log.info('not emitted');
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  test('warn is emitted by default', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = createLogger('unit');
    log.warn('emitted');
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('[samlify/unit] emitted'));
    spy.mockRestore();
  });

  test('messages carry the [samlify/<component>] prefix', () => {
    const rec = recordingLogger();
    setLogger(rec.logger);
    createLogger('flow').debug('dispatch');
    expect(rec.calls[0].args[0]).toContain('[samlify/flow] dispatch');
  });

  test('non-string first argument still gets a prefixed placeholder', () => {
    const rec = recordingLogger();
    setLogger(rec.logger);
    createLogger('libsaml').error(new Error('boom'));
    expect(rec.calls[0].args[0]).toBe('[samlify/libsaml]');
    expect(rec.calls[0].args[1]).toBeInstanceOf(Error);
  });
});

describe('setLogLevel', () => {
  test('debug enables debug output', () => {
    const spy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    setLogLevel('debug');
    createLogger('unit').debug('now visible');
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('[samlify/unit] now visible'));
    spy.mockRestore();
  });

  test('silent disables even warn output', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    setLogLevel('silent');
    createLogger('unit').warn('suppressed');
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  test('invalid level falls back to warn', () => {
    const spy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    setLogLevel('bogus' as LogLevel);
    createLogger('unit').debug('suppressed');
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('missing-level degradation', () => {
  test('info degrades to warn when info/debug/trace are absent', () => {
    const calls: unknown[][] = [];
    const logger: Logger = {
      error: (...args) => calls.push(args),
      warn: (...args) => calls.push(args),
    };
    setLogger(logger);
    createLogger('x').info('degraded');
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toContain('[samlify/x] degraded');
  });

  test('trace degrades to debug, then info, then warn', () => {
    const calls: unknown[][] = [];
    const logger: Logger = {
      error: (...args) => calls.push(args),
      warn: (...args) => calls.push(args),
    };
    setLogger(logger);
    createLogger('x').trace('deep-degraded');
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toContain('deep-degraded');
  });
});

describe('isLevelEnabled short-circuit', () => {
  test('does not invoke a method when the logger reports the level disabled', () => {
    const warn = vi.fn();
    const logger: Logger = {
      error: () => {},
      warn,
      isLevelEnabled: () => false,
    };
    setLogger(logger);
    createLogger('x').warn('skipped');
    expect(warn).not.toHaveBeenCalled();
  });

  test('component logger mirrors the injected isLevelEnabled', () => {
    const logger: Logger = {
      error: () => {},
      warn: () => {},
      isLevelEnabled: (level: string) => level === 'warn',
    };
    setLogger(logger);
    const log = createLogger('x');
    expect(log.isLevelEnabled('warn')).toBe(true);
    expect(log.isLevelEnabled('error')).toBe(false);
  });
});

describe('SAMLFY_LOG_LEVEL env fallback', () => {
  test('raises the console logger verbosity when read before first use', async () => {
    vi.resetModules();
    process.env.SAMLFY_LOG_LEVEL = 'debug';
    const mod = await import('../src/logger');
    const spy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    try {
      mod.setLogger(null);
      mod.createLogger('env').debug('from env');
      expect(spy).toHaveBeenCalledWith(expect.stringContaining('from env'));
    } finally {
      spy.mockRestore();
    }
  });
});

describe('PII discipline', () => {
  test('source tree logger calls never reference keys or user identifiers (D6)', () => {
    const forbiddenTokens = ['privateKey', 'user.email', 'logoutNameID', '.nameID', '.nameId'];
    // Raw SAML content variables must only ever be referenced via `.length`.
    const rawContent = /\b(samlContent|xmlString|rawSaml(?:Response|Request)?)\b(?!\.length)/;
    const violations: string[] = [];

    const files = fs.readdirSync(path.join(process.cwd(), 'src'), { recursive: true, encoding: 'utf8' })
      .filter((file: string) => file.endsWith('.ts'));

    for (const file of files) {
      const lines = fs.readFileSync(path.join(process.cwd(), 'src', file), 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (!line.includes('logger.')) {
          return;
        }
        if (forbiddenTokens.some(token => line.includes(token)) || rawContent.test(line)) {
          violations.push(`${file}:${index + 1}`);
        }
      });
    }

    expect(violations).toEqual([]);
  });

  test('login response logging never emits the user email or attribute values', async () => {
    const { IdentityProvider: identityProvider, ServiceProvider: serviceProvider } = esaml2;
    const idp = identityProvider({
      privateKey: fs.readFileSync('./test/key/idp/privkey.pem'),
      privateKeyPass: 'q9ALNhGT5EhfcRmp8Pg7e9zTQeP2x1bW',
      metadata: idpMetaXml,
    });
    const sp = serviceProvider({
      privateKey: fs.readFileSync('./test/key/sp/privkey.pem'),
      privateKeyPass: 'VHOSp5RUiBcrsjrcAuXFwU1NKCkGA8px',
      metadata: spMetaXml,
    });

    const rec = recordingLogger();
    setLogger(rec.logger);

    const secretEmail = 's3cr3t-user@example.com';
    await idp.createLoginResponse(sp, {} as never, 'post', { email: secretEmail });

    const joined = JSON.stringify(rec.calls);
    expect(joined).not.toContain(secretEmail);
  });
});
