// Executed by Node during build; not a browser/Vitest suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mcpClientMetadata, mcpClientMetadataPlugin, mcpConnectorConfiguration, mcpConnectorHeaders } from './mcp-client-metadata.mjs';

const extension = `https://${'a'.repeat(32)}.chromiumapp.org/mcp`;
const environment = {
  PALLADIN_MCP_CLIENT_ID_URL: 'https://panel.example.test/oauth/mcp/client.json',
  PALLADIN_MCP_CLIENT_NAME: 'Example',
  PALLADIN_MCP_CONNECTOR_ORIGIN: 'https://connector.example.test',
  PALLADIN_MCP_EXTENSION_REDIRECTS: extension,
  PALLADIN_MCP_MOBILE_REDIRECT: 'https://panel.example.test/oauth/mcp/callback',
};

test('fresh clones publish no MCP client identity', () => {
  assert.equal(mcpClientMetadata({}), null);
  const emitted = [];
  mcpClientMetadataPlugin({}).generateBundle.call({ emitFile: (file) => emitted.push(file) });
  assert.deepEqual(emitted, []);
});

test('lists every client redirect, the web and mobile ones on the panel origin', () => {
  const document = mcpClientMetadata(environment);
  assert.equal(document.client_id, environment.PALLADIN_MCP_CLIENT_ID_URL);
  assert.deepEqual(document.redirect_uris, [
    'https://panel.example.test/oauth/mcp/web-callback', extension, 'https://panel.example.test/oauth/mcp/callback',
    'http://127.0.0.1/callback', 'http://127.0.0.1:47632/callback',
  ]);
  assert.equal(document.token_endpoint_auth_method, 'none');
  const emitted = [];
  mcpClientMetadataPlugin(environment).generateBundle.call({ emitFile: (file) => emitted.push(file) });
  assert.deepEqual(emitted.map((file) => file.fileName), ['oauth/mcp/client.json']);
});

test('each client redirect is optional, the runtime callbacks are always listed', () => {
  const required = { PALLADIN_MCP_CLIENT_ID_URL: environment.PALLADIN_MCP_CLIENT_ID_URL, PALLADIN_MCP_CLIENT_NAME: 'Example' };
  for (const key of ['PALLADIN_MCP_CONNECTOR_ORIGIN', 'PALLADIN_MCP_EXTENSION_REDIRECTS', 'PALLADIN_MCP_MOBILE_REDIRECT']) {
    const { redirect_uris: redirects } = mcpClientMetadata({ ...required, [key]: environment[key] });
    assert.equal(redirects.length, 3, key);
    assert.deepEqual(redirects.slice(1), ['http://127.0.0.1/callback', 'http://127.0.0.1:47632/callback']);
  }
  assert.deepEqual(mcpClientMetadata({ ...environment, PALLADIN_MCP_CONNECTOR_ORIGIN: '' }).redirect_uris, [
    extension, 'https://panel.example.test/oauth/mcp/callback', 'http://127.0.0.1/callback', 'http://127.0.0.1:47632/callback',
  ]);
});

test('partial or malformed configuration fails the build', () => {
  assert.throws(() => mcpClientMetadata({ PALLADIN_MCP_CLIENT_ID_URL: environment.PALLADIN_MCP_CLIENT_ID_URL }));
  assert.throws(() => mcpClientMetadata({ PALLADIN_MCP_MOBILE_REDIRECT: environment.PALLADIN_MCP_MOBILE_REDIRECT }));
  assert.throws(() => mcpClientMetadata({ PALLADIN_MCP_CLIENT_ID_URL: environment.PALLADIN_MCP_CLIENT_ID_URL, PALLADIN_MCP_CLIENT_NAME: 'Example' }));
  assert.throws(() => mcpClientMetadata({ ...environment, PALLADIN_MCP_CLIENT_NAME: '' }));
  for (const [key, value] of [
    ['PALLADIN_MCP_CLIENT_ID_URL', 'http://panel.example.test/oauth/mcp/client.json'],
    ['PALLADIN_MCP_CLIENT_ID_URL', 'https://panel.example.test/client.json'],
    ['PALLADIN_MCP_MOBILE_REDIRECT', 'https://other.example.test/oauth/mcp/callback'],
    ['PALLADIN_MCP_MOBILE_REDIRECT', 'https://panel.example.test/oauth/mcp/callback?next=1'],
    ['PALLADIN_MCP_MOBILE_REDIRECT', 'http://panel.example.test/oauth/mcp/callback'],
    ['PALLADIN_MCP_CONNECTOR_ORIGIN', 'https://connector.example.test/path'],
    ['PALLADIN_MCP_EXTENSION_REDIRECTS', 'https://evil.example.test/mcp'],
    ['PALLADIN_MCP_EXTENSION_REDIRECTS', `${extension},${extension}`],
  ]) assert.throws(() => mcpClientMetadata({ ...environment, [key]: value }), undefined, `${key}=${value}`);
});

test('the mobile callback is an inert page that only drops the code, never the SPA', async () => {
  const page = await readFile(new URL('../public/oauth/mcp/callback.html', import.meta.url), 'utf8');
  assert.deepEqual(page.match(/<script[^>]*>/g), ['<script src="/oauth/mcp/callback.js">']);
  assert.doesNotMatch(page, /<link|<img|<form|http/i);
  assert.match(page, /name="referrer" content="no-referrer"/);
  const script = await readFile(new URL('../public/oauth/mcp/callback.js', import.meta.url), 'utf8');
  assert.equal(script.split('\n').filter((line) => line && !line.startsWith('//')).join('\n'), "history.replaceState(null, '', location.pathname)");
  const headers = await readFile(new URL('../public/_headers', import.meta.url), 'utf8');
  assert.match(headers, /\/oauth\/mcp\/callback\n  Cache-Control: no-store\n  Content-Security-Policy: default-src 'none'; script-src 'self';/);
  let middleware;
  mcpClientMetadataPlugin({}).configureServer({ middlewares: { use: (value) => { middleware = value; } } });
  const request = { url: '/oauth/mcp/callback?code=synthetic&state=synthetic' };
  middleware(request, {}, () => undefined);
  assert.equal(request.url, '/oauth/mcp/callback.html');
});

test('the connector serves only the panel, on an origin of its own', () => {
  assert.equal(mcpConnectorConfiguration({}), null);
  assert.equal(mcpConnectorConfiguration({ ...environment, PALLADIN_MCP_CONNECTOR_ORIGIN: '' }), null);
  assert.deepEqual(mcpConnectorConfiguration(environment), {
    connectorOrigin: 'https://connector.example.test', panelOrigin: 'https://panel.example.test',
    clientMetadataUrl: environment.PALLADIN_MCP_CLIENT_ID_URL, clientName: 'Example', tunnelUrl: null,
  });
  assert.throws(() => mcpConnectorConfiguration({ ...environment, PALLADIN_MCP_CONNECTOR_ORIGIN: 'https://panel.example.test' }));
  const headers = mcpConnectorHeaders({ panelOrigin: 'https://panel.example.test', tunnelUrl: null });
  assert.match(headers, /frame-ancestors https:\/\/panel\.example\.test;/);
  assert.match(headers, /default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' https:;/);
});

test('with a blind tunnel the connector reaches only the tunnel origin', () => {
  const tunnel = { ...environment, PALLADIN_MCP_TUNNEL_URL: 'wss://tunnel.example.test/v1' };
  assert.equal(mcpConnectorConfiguration(tunnel).tunnelUrl, 'wss://tunnel.example.test/v1');
  const headers = mcpConnectorHeaders(mcpConnectorConfiguration(tunnel));
  assert.match(headers, /connect-src 'self' wss:\/\/tunnel\.example\.test;/);
  assert.doesNotMatch(headers, /connect-src[^;]*https:/);
  assert.equal(mcpConnectorConfiguration({ ...environment, PALLADIN_MCP_TUNNEL_URL: 'ws://127.0.0.1:8787/v1' }).tunnelUrl, 'ws://127.0.0.1:8787/v1');
  for (const value of ['https://tunnel.example.test/v1', 'ws://tunnel.example.test/v1', 'wss://tunnel.example.test/', 'wss://user@tunnel.example.test/v1', 'wss://tunnel.example.test/v1?x=1', 'wss://*.example.test/v1', 'wss://*/v1', 'wss://tunnel.*.test/v1']) {
    assert.throws(() => mcpConnectorConfiguration({ ...environment, PALLADIN_MCP_TUNNEL_URL: value }), value);
  }
});

test('the web sign-in window only hands the answer to the panel and drops it, never the SPA', async () => {
  const page = await readFile(new URL('../public/oauth/mcp/web-callback.html', import.meta.url), 'utf8');
  assert.deepEqual(page.match(/<script[^>]*>/g), ['<script src="/oauth/mcp/web-callback.js">']);
  assert.doesNotMatch(page, /<link|<img|<form|http/i);
  const script = await readFile(new URL('../public/oauth/mcp/web-callback.js', import.meta.url), 'utf8');
  const headers = await readFile(new URL('../public/_headers', import.meta.url), 'utf8');
  assert.match(script, /^window\.opener = null$/m);
  assert.match(script, /new BroadcastChannel\('palladin-mcp-web-callback'\)/);
  assert.match(script, /history\.replaceState\(null, '', location\.pathname\)/);
  assert.doesNotMatch(script, /fetch|XMLHttpRequest|postMessage\(.*opener|localStorage|sessionStorage/);
  // It never acts on the answer: no parameter is read, and the address is cleared before the answer leaves the page.
  assert.doesNotMatch(script, /searchParams|URLSearchParams|\.get\(|location\.(search|hash)\s*[^|)\s]/);
  assert.ok(script.indexOf('history.replaceState') < script.indexOf('postMessage'));
  const mobile = headers.match(/\/oauth\/mcp\/callback\n  Cache-Control: no-store\n  Content-Security-Policy: ([^\n]*)/)[1];
  const web = headers.match(/\/oauth\/mcp\/web-callback\n  Cache-Control: no-store\n  Content-Security-Policy: ([^\n]*)/)[1];
  assert.equal(web, mobile);
  assert.match(headers, /\/oauth\/mcp\/web-callback\n  Cache-Control: no-store\n  Content-Security-Policy: default-src 'none'; script-src 'self';/);
  let middleware;
  mcpClientMetadataPlugin({}).configureServer({ middlewares: { use: (value) => { middleware = value; } } });
  const request = { url: '/oauth/mcp/web-callback?code=synthetic&state=synthetic' };
  middleware(request, {}, () => undefined);
  assert.equal(request.url, '/oauth/mcp/web-callback.html');
});
