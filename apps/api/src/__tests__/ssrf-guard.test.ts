import dns from 'node:dns';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertPublicHttpUrl,
  fetchPublicText,
  isPrivateOrReservedIp,
} from '../services/external/ssrf-guard.js';
import { extractUrlsFromText } from '../services/external/url-extract.js';

const BLOCKED_ADDRESSES = [
  // IPv4
  '0.0.0.0', '10.0.0.5', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1',
  '192.0.0.1', '192.0.2.1', '192.88.99.1', '192.168.1.10', '198.18.0.1', '198.51.100.1',
  '203.0.113.1', '224.0.0.1', '240.0.0.1', '255.255.255.255',
  // IPv6
  '::', '::1', 'fc00::1', 'fd00::1', 'fe80::1', 'fe90::1', 'febf::1', 'fec0::1', 'ff02::1',
  '100::1', '2001:db8::1', '3fff::1',
  // IPv4 carried inside IPv6: mapped (both spellings), compatible, NAT64, Teredo, 6to4
  '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '::ffff:a00:5', '::7f00:1',
  '64:ff9b::7f00:1', '64:ff9b::a9fe:a9fe', '64:ff9b::1', '64:ff9b::', '64:ff9b:1::1', '2001::1', '2002:7f00:1::',
];
const PUBLIC_ADDRESSES = [
  '8.8.8.8', '1.1.1.1', '100.63.0.1', '172.32.0.1', '198.20.0.1',
  // NAT64 of 8.8.8.8: what an IPv6-only network returns for an IPv4-only site
  '64:ff9b::808:808',
  '2606:4700:4700::1111', '2001:4860:4860::8888', '2a00:1450:4009::200e',
];

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  addresses: dns.LookupAddress[]
) => void;

/** Answers each DNS question for the process with the next address given. */
function answerDnsWith(...answers: string[]): { count: () => number } {
  let asked = 0;
  const next = (): dns.LookupAddress[] => {
    const address = answers[Math.min(asked, answers.length - 1)] ?? '';
    asked += 1;
    return [{ address, family: address.includes(':') ? 6 : 4 }];
  };
  vi.spyOn(dns, 'lookup').mockImplementation(((
    _host: string,
    _options: dns.LookupOptions,
    callback: LookupCallback
  ) => callback(null, next())) as never);
  vi.spyOn(dns.promises, 'lookup').mockImplementation((async () => next()) as never);
  return { count: () => asked };
}

describe('SSRF address rules', () => {
  it.each(BLOCKED_ADDRESSES)('blocks %s', (ip) => {
    expect(isPrivateOrReservedIp(ip)).toBe(true);
  });

  it.each(PUBLIC_ADDRESSES)('allows %s', (ip) => {
    expect(isPrivateOrReservedIp(ip)).toBe(false);
  });

  it.each([
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:a9fe:a9fe]/latest/meta-data',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://localhost./',
    'http://app.localhost/',
  ])('rejects the URL %s', async (url) => {
    await expect(assertPublicHttpUrl(url)).rejects.toThrow();
  });
});

describe('fetchPublicText', () => {
  let server: http.Server;
  let port: number;
  let hits: string[];

  beforeEach(async () => {
    hits = [];
    server = http.createServer((req, res) => {
      hits.push(req.url ?? '');
      if (req.url === '/gzip') {
        res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' });
        res.end(zlib.gzipSync('compressed text'));
      } else if (req.url === '/bomb') {
        res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' });
        res.end(zlib.gzipSync(Buffer.alloc(20 * 1024 * 1024, 'a')));
      } else if (req.url === '/to-metadata') {
        res.writeHead(302, { location: 'http://[::ffff:a9fe:a9fe]/latest' });
        res.end();
      } else {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('server text');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  /** Stands in for the public internet: sends the request to the test server. */
  function routeRequestsToTestServer(): void {
    const original = http.request.bind(http);
    vi.spyOn(http, 'request').mockImplementation(((
      url: URL,
      options: http.RequestOptions,
      callback: (res: http.IncomingMessage) => void
    ) =>
      original(
        `http://127.0.0.1:${port}${url.pathname}`,
        { ...options, lookup: undefined },
        callback
      )) as never);
  }

  it('never reaches a loopback server through an IPv4-mapped address', async () => {
    await expect(
      fetchPublicText(`http://[::ffff:127.0.0.1]:${port}/`, AbortSignal.timeout(3_000))
    ).rejects.toThrow(/private or reserved/i);
    expect(hits).toEqual([]);
  });

  it('does not connect when DNS changes to a private address after the check', async () => {
    answerDnsWith('93.184.216.34', '127.0.0.1');
    await fetchPublicText(
      `http://rebind.example:${port}/`,
      AbortSignal.timeout(500)
    ).catch(() => undefined);
    expect(hits).toEqual([]);
  });

  it('refuses a hostname that resolves to a private address, asking DNS once', async () => {
    const lookups = answerDnsWith('127.0.0.1');
    await expect(
      fetchPublicText(`http://internal.example:${port}/`, AbortSignal.timeout(3_000))
    ).rejects.toThrow(/private or reserved/i);
    expect(hits).toEqual([]);
    expect(lookups.count()).toBe(1);
  });

  it('checks redirect targets', async () => {
    routeRequestsToTestServer();
    await expect(
      fetchPublicText('http://site.example/to-metadata', AbortSignal.timeout(3_000))
    ).rejects.toThrow(/private or reserved/i);
    expect(hits).toEqual(['/to-metadata']);
  });

  it('reads plain and compressed pages', async () => {
    routeRequestsToTestServer();
    const signal = AbortSignal.timeout(3_000);
    await expect(fetchPublicText('http://site.example/', signal)).resolves.toMatchObject({
      finalUrl: 'http://site.example/',
      contentType: 'text/plain',
      text: 'server text',
    });
    await expect(fetchPublicText('http://site.example/gzip', signal)).resolves.toMatchObject({
      text: 'compressed text',
    });
  });

  it('stops at 2 MB of decompressed text', async () => {
    routeRequestsToTestServer();
    const page = await fetchPublicText('http://site.example/bomb', AbortSignal.timeout(3_000));
    expect(page.text.length).toBeLessThanOrEqual(2 * 1024 * 1024);
  });
});

describe('links pasted in a question', () => {
  it('uses the same address rules', () => {
    expect(extractUrlsFromText('see http://[::ffff:7f00:1]/x and http://198.18.0.1/')).toEqual([]);
  });

  it('keeps public hostnames that merely start like a private IPv6 range', () => {
    expect(extractUrlsFromText('see https://fcbarcelona.com/ and https://fda.gov/')).toEqual([
      'https://fcbarcelona.com/',
      'https://fda.gov/',
    ]);
  });
});
