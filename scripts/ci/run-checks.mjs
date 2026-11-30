// Executa um script npm composto só por `cmd && cmd && npm run x` em paralelo.
// A cobertura é exatamente a da cadeia serial: o script é expandido
// recursivamente até comandos-folha, duplicatas exatas rodam uma vez e
// qualquer folha que não seja `node scripts/*.mjs` (ou uma expansão vazia)
// reprova antes de executar. Saída de cada folha é bufferizada e impressa em
// bloco; falha de qualquer folha reprova o conjunto (nenhuma é ignorada).
//
// Uso: node scripts/ci/run-checks.mjs <script-npm> [--jobs=N] [--list]
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const LEAF = /^node scripts\/[\w./-]+\.mjs(?: [\w=.:-]+)*$/;

export function expandScript(scripts, name, seen = []) {
  if (seen.includes(name)) throw Error(`ciclo em npm run ${[...seen, name].join(' → ')}`);
  const body = scripts[name];
  if (typeof body !== 'string' || !body.trim()) throw Error(`script npm ausente ou vazio: ${name}`);
  const leaves = [];
  for (const raw of body.split('&&')) {
    const part = raw.trim();
    const nested = part.match(/^npm run ([\w:.-]+)$/);
    if (nested) leaves.push(...expandScript(scripts, nested[1], [...seen, name]));
    else if (LEAF.test(part) && !part.startsWith('node scripts/ci/run-checks.mjs')) leaves.push(part);
    else throw Error(`comando não paralelizável em ${name}: ${part}`);
  }
  return leaves;
}

export function plan(scripts, name) {
  const leaves = [...new Set(expandScript(scripts, name))];
  if (!leaves.length) throw Error(`seleção vazia para ${name}`);
  return leaves;
}

function run(command) {
  return new Promise((resolve) => {
    const started = Date.now();
    const [bin, ...args] = command.split(' ');
    const child = spawn(bin === 'node' ? process.execPath : bin, args, { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('error', (error) => resolve({ command, code: -1, output: output + String(error), ms: Date.now() - started }));
    child.on('close', (code, signal) => resolve({ command, code: code ?? (signal ? 1 : 0), output, ms: Date.now() - started }));
  });
}

export async function runAll(commands, jobs) {
  const queue = [...commands];
  const results = [];
  const worker = async () => {
    while (queue.length) {
      const result = await run(queue.shift());
      results.push(result);
      if (result.code !== 0) process.stdout.write(`\n✗ ${result.command} (${result.ms} ms)\n${result.output}\n`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs, commands.length)) }, worker));
  return results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const name = process.argv[2];
  if (!name) { console.error('uso: run-checks.mjs <script-npm> [--jobs=N] [--list]'); process.exit(2); }
  const jobsArg = process.argv.find((arg) => arg.startsWith('--jobs='));
  const jobs = jobsArg ? Number(jobsArg.slice(7)) : Number(process.env.CHECK_JOBS) || os.availableParallelism();
  if (!Number.isInteger(jobs) || jobs < 1) { console.error('--jobs inválido'); process.exit(2); }
  const scripts = JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts;
  const commands = plan(scripts, name);
  if (process.argv.includes('--list')) { console.log(commands.join('\n')); process.exit(0); }
  const started = Date.now();
  const results = await runAll(commands, jobs);
  const failed = results.filter((row) => row.code !== 0);
  if (results.length !== commands.length) { console.error('execução incompleta'); process.exit(1); }
  const slowest = [...results].sort((a, b) => b.ms - a.ms).slice(0, 3).map((row) => `${row.command.replace('node scripts/', '')} ${row.ms} ms`);
  console.log(`run-checks ${name}: ${results.length - failed.length}/${results.length} aprovados em ${Date.now() - started} ms (${jobs} em paralelo; mais lentos: ${slowest.join(', ')})`);
  if (failed.length) { console.error(`reprovados: ${failed.map((row) => row.command).join(', ')}`); process.exit(1); }
}
