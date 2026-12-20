import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import { Logger } from '../../src/main/platform/logger';

let directory = '';
afterEach(() => {
  vi.restoreAllMocks();
  if (directory) fs.rmSync(directory, { recursive: true, force: true });
});
it('keeps file logging alive after a console pipe fails asynchronously', async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'videoslim-logger-'));
  let writes = 0;
  const output = new Writable({
    write(_chunk, _encoding, done) {
      writes++;
      done(Object.assign(new Error('closed pipe'), { code: 'EPIPE' }));
    },
  });
  const logger = new Logger(directory, { echoToConsole: true, consoleOutput: output });
  logger.info('before failure');
  await new Promise<void>((resolve) => setImmediate(resolve));
  logger.info('after failure');
  expect(writes).toBe(1);
  expect(fs.readFileSync(logger.filePath, 'utf8')).toContain('after failure');
});
it('does not throw when console output fails synchronously', () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'videoslim-logger-'));
  const output = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  vi.spyOn(output, 'write').mockImplementation(() => {
    throw Object.assign(new Error('closed'), { code: 'EPIPE' });
  });
  vi.spyOn(console, 'log').mockImplementation(() => {
    throw Object.assign(new Error('closed'), { code: 'EPIPE' });
  });
  const logger = new Logger(directory, { echoToConsole: true, consoleOutput: output });
  expect(() => logger.info('survives')).not.toThrow();
  expect(fs.readFileSync(logger.filePath, 'utf8')).toContain('survives');
});
