// Checks that a program that never finishes is stopped, and that a large result is cut short.
import assert from 'node:assert/strict';
import { connect } from './mcp-client.mjs';

const server = await connect(process.argv[2] || 'http://127.0.0.1:8788', '/codemode');
try {
  const large = await server.callText('code', { code: 'async () => ({ text: "x".repeat(100000) })' });
  assert.ok(large.length < 30_000 && large.includes('TRUNCATED'));
  console.log('Large result: cut short.');
  const endless = await server.callText('code', { code: 'async () => { await new Promise(() => {}); return 1; }' });
  assert.match(endless, /time|error|hang|never/i);
  console.log(`Endless program: stopped. ${endless.slice(0, 120)}`);
} finally {
  await server.close();
}
