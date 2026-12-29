import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export async function connect(base, endpoint = '/mcp') {
  const client = new Client({ name: 'local-check', version: '0.1.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(endpoint, base)));
  return {
    async callText(name, args = {}) {
      const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 });
      return (result.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
    },
    close: () => client.close(),
  };
}
