import { publicAddress, webhookUrl } from './signals';

describe('Адрес вебхука', () => {
  it.each([
    'http://example.org',
    'https://localhost',
    'https://127.0.0.1',
    'https://2130706433',
    'https://[::1]',
    'https://example.org:8443',
    'https://test@example.org',
    'file:///tmp/file',
  ])('отклоняет %s', (url) => expect(() => webhookUrl(url)).toThrow());
  it.each([
    '127.0.0.1',
    '10.1.1.1',
    '0.0.0.0',
    '169.254.169.254',
    '168.63.129.16',
    '100.64.0.1',
    '172.16.0.1',
    '192.168.0.1',
    '::1',
    '::ffff:127.0.0.1',
    '192.0.2.1',
    '224.0.0.1',
  ])('блокирует непубличный адрес %s', (ip) =>
    expect(publicAddress(ip)).toBe(false),
  );
  it('допускает публичное назначение', () => {
    expect(webhookUrl('https://agent.example.org/hooks/alfy').pathname).toBe(
      '/hooks/alfy',
    );
    expect(publicAddress('1.1.1.1')).toBe(true);
  });
});
