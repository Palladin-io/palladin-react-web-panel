const configurationKeys = [
  'PALLADIN_MCP_CLIENT_ID_URL', 'PALLADIN_MCP_CLIENT_NAME', 'PALLADIN_MCP_CONNECTOR_ORIGIN',
  'PALLADIN_MCP_EXTENSION_REDIRECTS', 'PALLADIN_MCP_MOBILE_REDIRECT',
];
const DOCUMENT_PATH = '/oauth/mcp/client.json';
export const MCP_MOBILE_CALLBACK_PATH = '/oauth/mcp/callback';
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
      ...(connector ? [`${connector.origin}/callback`] : []), ...extensions, ...(mobile ? [mobile.href] : []), ...RUNTIME_REDIRECTS,
    ],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  };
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
        if (path === MCP_MOBILE_CALLBACK_PATH) request.url = `${MCP_MOBILE_CALLBACK_PATH}.html`;
        next();
      });
    },
  };
}
