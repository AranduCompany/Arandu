import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';

const db = process.argv[2];
if (!db || !['localhost', '127.0.0.1'].includes(new URL(db).hostname)) throw Error('Disposable local database required.');
const psql = async query => (await promisify(execFile)('psql', [
  db, '-XqAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-c', query
], { timeout: 15000 })).stdout.trim();
const fixture = readFileSync(new URL('./financial-lab-scenarios.sql', import.meta.url), 'utf8');
const setup = fixture.slice(fixture.indexOf('insert into auth.users'), fixture.indexOf('set local role service_role'));
const actor = '21000000-0000-4000-8000-000000000001';
const org = '21000000-0000-4000-8000-000000000011';
const inputs = `'{"principal":100.01,"monthlyRatePct":0,"termMonths":2,"system":"sac"}'`;
await psql(setup);
try {
  const scenario = await psql(`set role service_role; select fin_lab_scenario_command('${actor}','${org}',null,null,'create','Corrida','',${inputs},null) #>> '{scenario,id}';`);
  assert.match(scenario, /^[a-f0-9-]{36}$/);
  const results = await Promise.allSettled(['A', 'B'].map(label => psql(`
    begin;
    set local role service_role;
    select fin_lab_scenario_command('${actor}','${org}','${scenario}',1,'revise','Corrida','${label}',${inputs},null) #>> '{version,version}';
    commit;
  `)));
  const winning = results.filter(result => result.status === 'fulfilled');
  const losing = results.filter(result => result.status === 'rejected');
  assert.deepEqual(winning.map(result => result.value), ['2']);
  assert.equal(losing.length, 1);
  assert.match(losing[0].reason.stderr, /40001: scenario changed/);
  assert.equal(await psql(`select count(*) from fin_lab_scenario_versions where scenario_id='${scenario}'`), '2');
} finally {
  await psql(`
    delete from fin_lab_scenario_versions where organization_id='${org}';
    delete from fin_lab_scenarios where organization_id='${org}';
    delete from fin_members where organization_id in ('${org}','21000000-0000-4000-8000-000000000012');
    delete from fin_organizations where id in ('${org}','21000000-0000-4000-8000-000000000012');
    delete from auth.users where id in ('${actor}','21000000-0000-4000-8000-000000000002','21000000-0000-4000-8000-000000000003');
  `);
}
