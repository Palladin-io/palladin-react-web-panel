const configurationKeys = [
  'PALLADIN_MCP_CLIENT_ID_URL', 'PALLADIN_MCP_CLIENT_NAME', 'PALLADIN_MCP_CONNECTOR_ORIGIN',
  'PALLADIN_MCP_EXTENSION_REDIRECTS', 'PALLADIN_MCP_MOBILE_REDIRECT',
];
const DOCUMENT_PATH = '/oauth/mcp/client.json';
export const MCP_MOBILE_CALLBACK_PATH = '/oauth/mcp/callback';
// The web sign-in returns to the panel's own origin; the connector only exchanges the code.
export const MCP_WEB_CALLBACK_PATH = '/oauth/mcp/web-callback';
// The runtime tries the fixed port first; draft CIMD matches redirects exactly.
const RUNTIME_REDIRECTS = ['http://127.0.0.1/callback', 'http://127.0.0.1:47632/callback'];

function httpsUrl(value, path) {
  let url;
  try { url = new URL(value); } catch { return null; }
  const exact = url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
    && url.href === `${url.origin}${path ?? '/'}`;
  return exact ? url : null;
}

/**
 * The OAuth Client ID Metadata Document of Palladin's MCP clients, or null when this deployment has none. The document
 * address and client name are required; each client redirect is optional, but at least one must be set.
 */
export function mcpClientMetadata(environment) {
  const values = configurationKeys.map((key) => environment[key]?.trim() ?? '');
  if (!values.some(Boolean)) return null;
  const [clientIdUrl, clientName, connectorOrigin, extensionList, mobileRedirect] = values;
  if (!clientIdUrl || !clientName || !(connectorOrigin || extensionList || mobileRedirect)) {
    throw new Error('MCP client metadata needs its address, its name and at least one client redirect');
  }
  const clientId = httpsUrl(clientIdUrl, DOCUMENT_PATH);
  const connector = connectorOrigin ? httpsUrl(connectorOrigin) : undefined;
  const mobile = mobileRedirect ? httpsUrl(mobileRedirect, MCP_MOBILE_CALLBACK_PATH) : undefined;
  const extensions = extensionList ? extensionList.split(',').map((value) => value.trim()) : [];
  if (!clientId || connector === null || mobile === null || (mobile && mobile.origin !== clientId.origin)
    || clientName.length > 100 || /\p{Cc}/u.test(clientName)
    || !extensions.every((value) => /^https:\/\/[a-p]{32}\.chromiumapp\.org\/mcp$/.test(value))
    || new Set(extensions).size !== extensions.length) {
    throw new Error('Invalid MCP client metadata configuration');
  }
  return {
    client_id: clientId.href,
    client_name: clientName,
    client_uri: clientId.origin,
    redirect_uris: [
      ...(connector ? [`${clientId.origin}${MCP_WEB_CALLBACK_PATH}`] : []), ...extensions, ...(mobile ? [mobile.href] : []), ...RUNTIME_REDIRECTS,
    ],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  };
}

/**
 * What the web panel and the connector page need, or null without a connector: the connector's origin (framed by the
 * panel), the panel's origin (the only one the connector serves) and the identity the connector signs in with.
 */
export function mcpConnectorConfiguration(environment) {
  const metadata = mcpClientMetadata(environment);
  const connector = environment.PALLADIN_MCP_CONNECTOR_ORIGIN?.trim();
  if (!metadata || !connector) return null;
  const panelOrigin = new URL(metadata.client_id).origin;
  const connectorOrigin = new URL(connector).origin;
  if (connectorOrigin === panelOrigin) throw new Error('The MCP connector needs an origin of its own');
  const tunnelUrl = mcpTunnelUrl(environment.PALLADIN_MCP_TUNNEL_URL?.trim() ?? '');
  return { connectorOrigin, panelOrigin, clientMetadataUrl: metadata.client_id, clientName: metadata.client_name, tunnelUrl };
}

/**
 * The blind tunnel endpoint (contract CVT-865 §14), or null without one: `wss://<host>/v1`, or `ws:` on a loopback
 * host for local development only.
 */
function mcpTunnelUrl(value) {
  if (!value) return null;
  let url;
  try { url = new URL(value); } catch { url = null; }
  const loopback = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  // A CSP source with a wildcard host would allow more than the tunnel; only one exact host name passes.
  const exactHost = url && (url.hostname === '[::1]' || /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(url.hostname));
  if (!url || !exactHost || !(url.protocol === 'wss:' || (url.protocol === 'ws:' && loopback)) || url.username || url.password
    || url.search || url.hash || url.pathname !== '/v1') {
    throw new Error('PALLADIN_MCP_TUNNEL_URL must be wss://<host>/v1');
  }
  return url.href;
}

/**
 * The connector's headers: only the panel may frame it. With a tunnel it reaches nothing but the tunnel's exact
 * origin; without one it may contact any `https:` server directly, where CORS allows.
 */
export function mcpConnectorHeaders({ panelOrigin, tunnelUrl }) {
  const upstream = tunnelUrl ? new URL(tunnelUrl).origin : 'https:';
  return [
    '/*',
    `  Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' ${upstream}; frame-ancestors ${panelOrigin}; base-uri 'none'; form-action 'none'`,
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: no-referrer',
    '  Strict-Transport-Security: max-age=63072000; includeSubDomains; preload',
    '  Permissions-Policy: geolocation=(), microphone=(), camera=()',
    '  Cache-Control: no-cache',
    '',
  ].join('\n');
}

export function mcpClientMetadataPlugin(environment) {
  const metadata = mcpClientMetadata(environment);
  const document = metadata ? JSON.stringify(metadata) : null;
  return {
    name: 'mcp-client-metadata',
    generateBundle() {
      if (document) this.emitFile({ type: 'asset', fileName: DOCUMENT_PATH.slice(1), source: document });
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split('?')[0];
        if (path === DOCUMENT_PATH && document) {
          response.setHeader('Content-Type', 'application/json');
          response.end(document);
          return;
        }
        // As in deployment: the panel never starts here, so it cannot read or send the code.
        if (path === MCP_MOBILE_CALLBACK_PATH || path === MCP_WEB_CALLBACK_PATH) request.url = `${path}.html`;
        next();
      });
    },
  };
}
