import dns from 'node:dns';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { pipeline, type Readable } from 'node:stream';
import zlib from 'node:zlib';

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
]);

const MAX_REDIRECTS = 3;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

/** IPv4 ranges that are not public internet (IANA special-purpose registry). */
const NON_PUBLIC_IPV4: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3], // multicast and reserved
];

/** Ranges inside global unicast space that tunnel to IPv4 or are reserved. */
const NON_PUBLIC_IPV6: readonly (readonly [string, number])[] = [
  ['2001::', 23], // Teredo and other protocol assignments
  ['2001:db8::', 32],
  ['2002::', 16], // 6to4
  ['3fff::', 20],
];

const blockedIpv4 = new net.BlockList();
for (const [network, prefix] of NON_PUBLIC_IPV4) {
  blockedIpv4.addSubnet(network, prefix, 'ipv4');
}
const blockedIpv6 = new net.BlockList();
for (const [network, prefix] of NON_PUBLIC_IPV6) {
  blockedIpv6.addSubnet(network, prefix, 'ipv6');
}
// Public IPv6 is allocated only from here. Allowing this one range, instead of
// listing bad ones, also rules out every way to write an IPv4 address in IPv6.
const globalUnicastIpv6 = new net.BlockList();
globalUnicastIpv6.addSubnet('2000::', 3, 'ipv6');

// IPv6-only networks reach an IPv4 site through an address in this range.
const nat64 = new net.BlockList();
nat64.addSubnet('64:ff9b::', 96, 'ipv6');

/** The IPv4 address a NAT64 address leads to, held in its last 32 bits. */
function ipv4OfNat64(ip: string): string {
  // The URL parser gives one fixed spelling, such as [64:ff9b::808:808].
  const groups = new URL(`http://[${ip}]/`).hostname
    .slice('[64:ff9b::'.length, -1)
    .split(':')
    .map((group) => Number.parseInt(group || '0', 16));
  const low = groups.at(-1) ?? 0;
  const high = groups.at(-2) ?? 0;
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return blockedIpv4.check(ip, 'ipv4');
  if (version === 6) {
    if (nat64.check(ip, 'ipv6')) {
      return blockedIpv4.check(ipv4OfNat64(ip), 'ipv4');
    }
    return !globalUnicastIpv6.check(ip, 'ipv6') || blockedIpv6.check(ip, 'ipv6');
  }
  return true;
}

const PRIVATE_RESOLUTION_ERROR =
  'URL resolves to a private or reserved network address';

/** Checks everything that can be known about a URL without asking DNS. */
function parsePublicHttpUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are allowed');
  }
  const host = hostOf(parsed);
  if (
    !host ||
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Local or internal hostnames are not allowed');
  }
  if (net.isIP(host) !== 0 && isPrivateOrReservedIp(host)) {
    throw new Error('Private or reserved IP addresses are not allowed');
  }
  return parsed;
}

/** The hostname without IPv6 brackets or the trailing dot of a full name. */
function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
}

/** True when a URL can be offered for reading, before any DNS lookup. */
export function isPublicHttpUrl(rawUrl: string): boolean {
  try {
    parsePublicHttpUrl(rawUrl);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates that a URL is a public `http://` or `https://` address and that its
 * DNS records are public. Use it only for URLs handed to an outside service;
 * our own requests go through `fetchPublicText`, which checks the address it
 * actually connects to.
 */
export async function assertPublicHttpUrl(rawUrl: string): Promise<URL> {
  const parsed = parsePublicHttpUrl(rawUrl);
  const host = hostOf(parsed);
  if (net.isIP(host) !== 0) {
    return parsed;
  }
  const records = await dns.promises.lookup(host, { all: true });
  if (records.length === 0) {
    throw new Error('Could not resolve hostname');
  }
  if (records.some((record) => isPrivateOrReservedIp(record.address))) {
    throw new Error(PRIVATE_RESOLUTION_ERROR);
  }
  return parsed;
}

/**
 * DNS lookup for the socket itself. The addresses checked here are the ones
 * the socket connects to, so a name cannot change its answer in between
 * (DNS rebinding).
 */
const lookupPublicAddress: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) {
      callback(error, '');
      return;
    }
    const [first] = addresses;
    if (!first || addresses.some(({ address }) => isPrivateOrReservedIp(address))) {
      callback(new Error(PRIVATE_RESOLUTION_ERROR), '');
      return;
    }
    if (options.all) {
      callback(null, addresses);
    } else {
      callback(null, first.address, first.family);
    }
  });
};

// Connections are reused per host, and each was checked when it was opened.
const httpAgent = new http.Agent({ keepAlive: true });
const httpsAgent = new https.Agent({ keepAlive: true });

/** `fetch` cannot take a lookup function, so this uses Node's HTTP client. */
function requestPublicUrl(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const isHttps = url.protocol === 'https:';
    const client = isHttps ? https : http;
    client
      .request(
        url,
        {
          method: 'GET',
          signal,
          agent: isHttps ? httpsAgent : httpAgent,
          lookup: lookupPublicAddress,
          headers: {
            'User-Agent': 'GroundlyBot/1.0 (+https://groundly.app)',
            Accept: 'text/html, text/markdown, text/plain;q=0.9, */*;q=0.1',
            'Accept-Encoding': 'gzip, deflate, br',
          },
        },
        resolve
      )
      .on('error', reject)
      .end();
  });
}

function decodedBody(response: IncomingMessage): Readable {
  const encoding = response.headers['content-encoding']?.trim().toLowerCase();
  if (!encoding || encoding === 'identity') return response;
  const decoder =
    encoding === 'gzip' || encoding === 'x-gzip'
      ? zlib.createGunzip()
      : encoding === 'deflate'
        ? zlib.createInflate()
        : encoding === 'br'
          ? zlib.createBrotliDecompress()
          : null;
  if (!decoder) {
    response.destroy();
    throw new Error(`Unsupported content encoding: ${encoding}`);
  }
  // A failure on either side destroys the decoder, which the reader sees.
  return pipeline(response, decoder, () => undefined);
}

/** Reads at most `MAX_RESPONSE_BYTES`, counted after decompression. */
async function readLimited(body: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of body as AsyncIterable<Buffer>) {
    if (totalBytes + chunk.byteLength > MAX_RESPONSE_BYTES) {
      break; // Leaving the loop destroys the stream.
    }
    totalBytes += chunk.byteLength;
    chunks.push(chunk);
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks));
}

/**
 * Fetches a public URL. Every hop, redirects included, is checked, and the
 * connection itself can only be made to a public address.
 */
export async function fetchPublicText(
  rawUrl: string,
  signal: AbortSignal
): Promise<{ finalUrl: string; contentType: string; text: string }> {
  let url = parsePublicHttpUrl(rawUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await requestPublicUrl(url, signal);
    const status = response.statusCode ?? 0;
    const { location } = response.headers;

    if (status >= 300 && status < 400 && location) {
      response.destroy();
      url = parsePublicHttpUrl(new URL(location, url).toString());
      continue;
    }
    if (status < 200 || status >= 300) {
      response.destroy();
      throw new Error(`HTTP ${status} fetching ${url}`);
    }
    if (Number(response.headers['content-length'] ?? 0) > MAX_RESPONSE_BYTES) {
      response.destroy();
      throw new Error('Page exceeds maximum fetch size (2 MB)');
    }
    return {
      finalUrl: url.toString(),
      contentType: response.headers['content-type'] ?? 'text/plain',
      text: await readLimited(decodedBody(response)),
    };
  }

  throw new Error('Too many redirects');
}
