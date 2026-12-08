// ARA-40 · Corrida entre a decisão convencional (fin_record_decision_v2 direta) e a decisão da mesa
// (fin_negotiation_decide_corporate), em sessões PostgreSQL independentes. Nos dois sentidos: exatamente uma
// decisão, rodada e RFQ coerentes (decided), um único evento 'decided', sem deadlock.
import assert from 'node:assert/strict';
import { spawn, execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const db = process.argv[2];
if (!db) throw new Error('Disposable database URL required');
const sql = (query) => execFileSync('psql', [db, '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', query], { encoding: 'utf8', timeout: 20000 }).trim();
const children = new Set();
function connection() {
  const child = spawn('psql', [db, '-XAtq', '-v', 'ON_ERROR_STOP=1'], { stdio: ['pipe', 'pipe', 'pipe'] });
  children.add(child);
  const lines = []; let pending = null; let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (pending && line === pending.marker) { const p = pending; pending = null; clearTimeout(p.timer); p.resolve(lines.splice(0)); } else lines.push(line);
  });
  const rejectPending = (error) => { if (pending) { const p = pending; pending = null; clearTimeout(p.timer); p.reject(error); } };
  child.on('exit', (code, signal) => { children.delete(child); rejectPending(new Error(`psql exit ${code}, signal ${signal}: ${stderr}`)); });
  return {
    query(query) {
      assert.equal(pending, null);
      return new Promise((resolve, reject) => {
        const marker = randomUUID();
        const timer = setTimeout(() => { rejectPending(new Error('psql query deadline exceeded')); child.kill('SIGTERM'); }, 15000);
        pending = { marker, resolve, reject, timer };
        child.stdin.write(`${query}\nselect '${marker}';\n`);
      });
    },
    close() { if (!child.stdin.destroyed) child.stdin.end('rollback;\n'); },
  };
}
async function worker(query, name) {
  const result = promisify(execFile)('psql', [db, '-XAtq', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { env: { ...process.env, PGAPPNAME: name }, timeout: 20000, killSignal: 'SIGTERM' });
  children.add(result.child);
  result.child.stdin.end(query);
  try { return await result; } finally { children.delete(result.child); }
}
async function expectLock(name) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const observed = await promisify(execFile)('psql', [db, '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', `select exists(select 1 from pg_stat_activity where application_name='${name}' and wait_event_type='Lock')`], { timeout: 10000 });
    if (observed.stdout.trim() === 't') return;
  }
  throw new Error(`No deterministic lock wait observed for ${name}`);
}

// Cenário confirmado (commit): rodada fechada e vinculada, aprovação concedida. Reaproveita a preparação do teste adversarial.
const source = readFileSync(new URL('./financial-negotiation-decision-bypass.sql', import.meta.url), 'utf8');
const base = source.split('-- 5) Versão incompatível')[0].split('\n').filter((l) => !l.startsWith('\\o')).join('\n');
function universe(prefix) {
  // Substitui apenas o texto original: o prefixo aleatório pode terminar em "cd".
  const body = base.replace(/00000000(?=-0000-4000-8000-000000ab0c)|cd(?=-)/g, prefix);
  const file = `${body}\nreset role;\ncommit;\n`;
  execFileSync('psql', [db, '-Xq', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { input: file, encoding: 'utf8', timeout: 60000, stdio: ['pipe', 'pipe', 'inherit'] });
  const id = (n) => `${prefix}-0000-4000-8000-000000ab0c${n}`;
  const rfq = id('31'); const providerA = id('21'); const decider = id('03');
  const round = sql(`select id from public.fin_negotiation_rounds where rfq_id='${rfq}'`);
  const proposal = sql(`select p.id from public.fin_proposals p where p.rfq_id='${rfq}' and p.provider_id='${providerA}'`);
  return { rfq, providerA, decider, round, proposal };
}
const as = (u) => `set local role authenticated; select set_config('request.jwt.claim.sub','${u}',true);`;
const direct = (u) => `${as(u.decider)} select public.fin_record_decision_v2('${u.rfq}','${u.proposal}',2,'{}','direta');`;
const viaTable = (u, cmd) => `${as(u.decider)} select public.fin_negotiation_decide_corporate('${u.round}','${u.providerA}','{}','mesa',null,'${cmd}');`;
function assertConsistent(u, label) {
  assert.equal(sql(`select count(*) from public.fin_decisions where rfq_id='${u.rfq}'`), '1', `${label}: exatamente uma decisão`);
  assert.equal(sql(`select state from public.fin_negotiation_rounds where id='${u.round}'`), 'decided', `${label}: rodada decidida`);
  assert.equal(sql(`select status from public.fin_rfqs where id='${u.rfq}'`), 'decided', `${label}: RFQ decidida`);
  assert.equal(sql(`select count(*) from public.fin_negotiation_events where round_id='${u.round}' and type='decided'`), '1', `${label}: um único evento decided`);
}

const holder = connection();
const deadlocksBefore = Number(sql('select deadlocks from pg_stat_database where datname=current_database()'));
try {
  // Sentido 1: a decisão convencional segura os locks; a decisão da mesa espera e depois é recusada.
  const a = universe(randomUUID().slice(0, 8));
  await holder.query(`begin; ${direct(a)}`);
  const nameA = `race-table-${a.round.slice(0, 8)}`;
  const actionA = worker(`begin; ${viaTable(a, 'race-1')} commit;`, nameA).then((result) => ({ result }), (error) => ({ error }));
  await expectLock(nameA); await holder.query('commit;');
  const outA = await actionA;
  assert(outA.error, 'a decisão da mesa não pode repetir a decisão já gravada');
  assert.match(outA.error.stderr, /only a closed round can be decided|decision already recorded|invalid state/);
  assertConsistent(a, 'convencional primeiro');

  // Sentido 2: a decisão da mesa segura os locks; a decisão convencional espera e depois é recusada.
  const b = universe(randomUUID().slice(0, 8));
  await holder.query(`begin; ${viaTable(b, 'race-2')}`);
  const nameB = `race-direct-${b.round.slice(0, 8)}`;
  const actionB = worker(`begin; ${direct(b)} commit;`, nameB).then((result) => ({ result }), (error) => ({ error }));
  await expectLock(nameB); await holder.query('commit;');
  const outB = await actionB;
  assert(outB.error, 'a decisão convencional não pode repetir a decisão da mesa');
  assert.match(outB.error.stderr, /invalid state|decision already recorded/);
  assertConsistent(b, 'mesa primeiro');

  const deadlocksAfter = Number(sql('select deadlocks from pg_stat_database where datname=current_database()'));
  assert.equal(deadlocksAfter, deadlocksBefore, 'sem deadlock entre a decisão convencional e a da mesa');
  console.log('negotiation decision race: uma decisão por RFQ, rodada e RFQ coerentes, sem deadlock nos dois sentidos.');
} finally {
  holder.close();
  for (const child of children) child.kill('SIGTERM');
}
