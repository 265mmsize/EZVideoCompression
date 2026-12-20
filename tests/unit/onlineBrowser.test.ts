import { onlineBrowserCommandSchema } from '../../src/shared/onlineBrowserSchema';
import { expect, it } from 'vitest';
import { onlineUrl, ONLINE_SERVICES } from '../../src/shared/onlineBrowser';

it('accepts official services and public HTTPS links without credentials', () => {
  for (const service of ONLINE_SERVICES) expect(onlineUrl(service.url)).toBe(service.url);
  expect(
    onlineUrl('https://accounts.google.com/signin?continue=https%3A%2F%2Fyoutube.com'),
  ).not.toBeNull();
});
it.each([
  'file:///C:/secret',
  'javascript:alert(1)',
  'data:text/html,test',
  'vslim-media://file/secret',
  'http://youtube.com/',
  'https://localhost/',
  'https://localhost./',
  'https://nas.local./',
  'https://server.local/',
  'https://nas.internal/',
  'https://192.168.1.200/',
  'https://127.1/',
  'https://[::1]/',
  'https://user:pass@youtube.com/',
  'https://youtube.com:32400/',
  'https://nas/',
  'https://2130706433/',
])('rejects unsafe navigation %s', (url) => {
  expect(onlineUrl(url)).toBeNull();
});
it('requires a page lease and bounded geometry for native view commands', () => {
  const valid = {
    action: 'open',
    lease: '9b95d0f0-82c5-42b0-83c4-cd370891ba73',
    url: ONLINE_SERVICES[0].url,
    bounds: { x: 20, y: 100, width: 800, height: 500 },
  };
  expect(onlineBrowserCommandSchema.safeParse(valid).success).toBe(true);
  expect(
    onlineBrowserCommandSchema.safeParse({ ...valid, bounds: { ...valid.bounds, x: -1 } }).success,
  ).toBe(false);
  expect(onlineBrowserCommandSchema.safeParse({ ...valid, lease: 'old' }).success).toBe(false);
  expect(onlineBrowserCommandSchema.safeParse({ ...valid, url: 'file:///C:/secret' }).success).toBe(
    false,
  );
});
