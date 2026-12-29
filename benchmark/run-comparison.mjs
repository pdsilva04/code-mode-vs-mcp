// Runs every question on both endpoints with each model, using recorded data.
// Usage: node benchmark/run-comparison.mjs [--workers=4] [--limit=N]
// Needs `pnpm dev` running and the Cursor Agent CLI signed in. It uses your Cursor allowance.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startProxy } from './metrics-proxy.mjs';
import { COMPANIES, QUESTIONS, REFERENCE_DATE, promptFor } from './questions.mjs';
import { extractJson, score } from './score.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(root, '..');
const arg = (name, fallback) => Number(process.argv.find(a => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback);
const WORKERS = arg('workers', 4);
const LIMIT = arg('limit', Infinity);
const MODELS = (process.env.MODELS || 'composer-2.5,claude-sonnet-5-thinking-high').split(',');
const ENDPOINTS = ['/mcp', '/codemode'];
const REPEATS = { one: 1, all: 3 };
const TIMEOUT = 300_000;
const base = process.env.FIXTURE_URL || 'http://127.0.0.1:8788';
const outFile = path.join(root, 'results', 'comparison.json');
const reference = JSON.parse(fs.readFileSync(path.join(root, 'reference.json'), 'utf8'));

function findCli() {
  if (process.env.CURSOR_AGENT) return process.env.CURSOR_AGENT;
  const dir = path.join(process.env.APPDATA || '', 'Cursor/User/globalStorage/anysphere.cursor-agent-worker/agent-cli/.local/share/cursor-agent/versions');
  const version = fs.existsSync(dir) ? fs.readdirSync(dir).sort().at(-1) : null;
  if (!version) throw new Error('Cursor Agent CLI not found. Set CURSOR_AGENT to its path.');
  return path.join(dir, version, 'cursor-agent.ps1');
}
const cli = findCli();

function runCli(args, cwd) {
  return new Promise(resolve => {
    const env = { ...process.env };
    delete env.AGENT_CLI_CREDENTIAL_STORE;
    const [command, prefix] = cli.endsWith('.ps1')
      ? ['powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', cli]] : [cli, []];
    const child = spawn(command, [...prefix, ...args], { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timed_out = false;
    const timer = setTimeout(() => {
      timed_out = true;
      if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill();
    }, TIMEOUT);
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr, timed_out }); });
  });
}

function parse(stdout) {
  const events = stdout.split(/\r?\n/).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
  const result = events.findLast(e => e.type === 'result');
  let spill_reads = 0;
  const other_tools = [], code = [];
  for (const e of events.filter(e => e.type === 'tool_call' && e.subtype === 'completed')) {
    const kind = Object.keys(e.tool_call || {})[0] || 'unknown';
    if (kind === 'mcpToolCall') {
      const c = e.tool_call.mcpToolCall.args?.args?.code;
      if (typeof c === 'string') code.push(c);
    } else if (kind === 'getMcpToolsToolCall') continue;
    // The client saves a large tool result to a file and the model reads it back.
    else if (/[\\/]agent-tools[\\/]/i.test(e.tool_call[kind]?.args?.path || '')) spill_reads++;
    else other_tools.push(kind);
  }
  return { result, answer: typeof result?.result === 'string' ? result.result : '', spill_reads, other_tools, code,
    model_calls: new Set(events.map(e => e.model_call_id).filter(Boolean)).size };
}

const saved = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : { runs: [] };
Object.assign(saved, {
  reference_date: REFERENCE_DATE, client: 'Cursor Agent CLI', client_version: path.basename(path.dirname(cli)),
  models: MODELS, companies: COMPANIES, workers: WORKERS,
});
const save = () => { fs.mkdirSync(path.dirname(outFile), { recursive: true }); fs.writeFileSync(outFile, JSON.stringify(saved, null, 1) + '\n'); };

// Each pair runs both endpoints back to back on one worker; the order alternates.
const pairs = [];
for (let repeat = 1; repeat <= Math.max(...Object.values(REPEATS)); repeat++) {
  for (const q of QUESTIONS) for (const [i, company] of (q.scope === 'one' ? COMPANIES : [null]).entries()) {
    if (repeat > REPEATS[q.scope]) continue;
    for (const [j, model] of MODELS.entries()) {
      const order = (repeat + i + j + QUESTIONS.indexOf(q)) % 2 ? ENDPOINTS : [...ENDPOINTS].reverse();
      pairs.push(order.map(endpoint => ({ id: [q.id, company?.number ?? 'all', model, endpoint, repeat].join('|'), q, company, model, endpoint, repeat })));
    }
  }
}
const done = new Set(saved.runs.filter(r => r.status === 'ok').map(r => r.id));
const queue = pairs.filter(p => p.some(t => !done.has(t.id))).slice(0, LIMIT);
console.log(`${queue.length} pairs to run with ${WORKERS} workers.`);

async function worker(n) {
  const setup = {};
  for (const [i, endpoint] of ENDPOINTS.entries()) {
    const workspace = path.join(project, '.cache', 'benchmark', `w${n}-${endpoint.slice(1)}`);
    fs.mkdirSync(path.join(workspace, '.cursor'), { recursive: true });
    if (!fs.existsSync(path.join(workspace, '.git'))) execFileSync('git', ['init', '-q'], { cwd: workspace });
    const proxy = await startProxy(base, 8800 + n * 10 + i);
    fs.writeFileSync(path.join(workspace, '.cursor', 'mcp.json'), JSON.stringify({
      mcpServers: { 'uk-sme': { url: `http://127.0.0.1:${proxy.port}${endpoint}?brief=0` } },
    }));
    const enabled = await runCli(['mcp', 'enable', 'uk-sme'], workspace);
    if (enabled.code !== 0) throw new Error(`Could not enable the MCP server: ${(enabled.stderr || enabled.stdout).slice(0, 300)}`);
    setup[endpoint] = { workspace, proxy };
  }
  for (let pair; (pair = queue.shift());) for (const t of pair) {
    if (done.has(t.id)) continue;
    const { workspace, proxy } = setup[t.endpoint];
    proxy.reset();
    const started = Date.now();
    const out = await runCli(['-p', '--output-format', 'stream-json', '--model', t.model, '--mode', 'ask',
      '--approve-mcps', '--trust', '--force', '--workspace', workspace, promptFor(t.q, t.company)], workspace);
    const elapsed_ms = Date.now() - started;
    const p = parse(out.stdout);
    const calls = proxy.snapshot();
    const json = extractJson(p.answer);
    const expected = t.company ? reference.companies[t.company.number][t.q.id] : reference[t.q.id];
    const sum = k => calls.reduce((a, c) => a + (c[k] || 0), 0);
    const u = p.result?.usage;
    const ok = out.code === 0 && p.answer && !p.result?.is_error;
    const run = {
      id: t.id, question: t.q.id, company: t.company?.number ?? null, model: t.model, endpoint: t.endpoint, repeat: t.repeat,
      status: !ok ? 'error' : p.other_tools.length ? 'other_tools_used' : 'ok',
      error: ok ? undefined : (out.timed_out ? 'timed out' : (out.stderr || p.answer || 'no answer').slice(0, 300)),
      elapsed_ms, model_calls: p.model_calls,
      external_calls: calls.length, internal_calls: t.endpoint === '/codemode' ? sum('tool_calls') : null,
      returned_bytes: sum('result_bytes'), intermediate_bytes: t.endpoint === '/codemode' ? sum('intermediate_bytes') : null,
      spill_reads: p.spill_reads, other_tools: p.other_tools,
      tokens: u ? {
        uncached_input: u.inputTokens ?? 0, cache_read: u.cacheReadTokens ?? 0, cache_write: u.cacheWriteTokens ?? 0,
        total_input: (u.inputTokens ?? 0) + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0), output: u.outputTokens ?? 0,
      } : null,
      answered_in_shape: !!json, score: score(t.q.id, expected, json), generated_code: p.code, answer: p.answer,
    };
    saved.runs = [...saved.runs.filter(r => r.id !== t.id), run];
    save();
    console.log(`${saved.runs.length} ${t.id} ${run.status} ${Math.round(elapsed_ms / 1000)}s in=${run.tokens?.total_input} out=${run.tokens?.output} ✓${run.score.correct} ✗${run.score.incorrect} –${run.score.missing}`);
  }
  for (const { proxy } of Object.values(setup)) await proxy.close();
}
await Promise.all(Array.from({ length: Math.min(WORKERS, queue.length) }, (_, n) => worker(n)));
saved.finished_at = new Date().toISOString();
save();
console.log('done');
process.exit(0);
