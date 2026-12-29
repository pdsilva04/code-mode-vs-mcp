// Replays every saved Code Mode program on the recorded data, without a model,
// and marks the runs where the Code Mode library cut a result short.
import fs from 'node:fs';
import { connect } from '../scripts/mcp-client.mjs';

const base = process.env.FIXTURE_URL || 'http://127.0.0.1:8788';
const file = new URL('./results/comparison.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const runs = data.runs.filter(r => r.endpoint === '/codemode' && r.status === 'ok');
const server = await connect(base, '/codemode?brief=0');
for (const run of runs) {
  let bytes = 0;
  run.results_truncated = 0;
  for (const code of run.generated_code) {
    const text = await server.callText('code', { code });
    bytes += Buffer.byteLength(text);
    if (text.includes('--- TRUNCATED ---')) run.results_truncated++;
  }
  if (Math.abs(bytes - run.returned_bytes) > run.returned_bytes * 0.1) console.log(`${run.id}: replay returned ${bytes} bytes, the run returned ${run.returned_bytes}`);
}
await server.close();
fs.writeFileSync(file, JSON.stringify(data, null, 1) + '\n');
const cut = runs.filter(r => r.results_truncated);
console.log(`${cut.length} of ${runs.length} Code Mode runs had a result cut short.`);
for (const r of cut) console.log(`${r.id}: ${r.results_truncated} of ${r.generated_code.length}`);
