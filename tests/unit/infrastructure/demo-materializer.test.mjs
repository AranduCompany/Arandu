import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyTarget } from '../../../scripts/ci-demo/materialize-identities.mjs';
const env={ARANDU_ENV:'demo',ARANDU_DEMO_CONFIRM:'local',ARANDU_DEMO_IMPORT_TARGET:'disposable-local',SUPABASE_URL:'https://localhost:8443',ARANDU_DEMO_APP_URL:'https://localhost:4443',ARANDU_DEMO_REST_URL:'http://127.0.0.1:3000'};
function containers(){return Object.fromEntries(['db','auth','rest','storage'].map(s=>[s,{Config:{Labels:{'com.docker.compose.project':'arandu-pilot-local','com.docker.compose.service':s},Env:s==='db'?[]:[`${s==='auth'?'GOTRUE_DB_DATABASE_URL':s==='rest'?'PGRST_DB_URI':'DATABASE_URL'}=postgres://user:password@db:5432/postgres`]},State:{Running:true},NetworkSettings:{Networks:{'arandu-pilot-local_default':{IPAddress:'172.19.0.2',Aliases:['db']}},Ports:{'9999/tcp':[{HostPort:'9999',HostIp:'0.0.0.0'}]}}}]));}
test('materializador aceita somente stack local com identidades coerentes',()=>{assert.match(verifyTarget(env,containers()),/^[a-f0-9]{64}$/);});
test('recusa destinos remotos, endpoint diferente, serviço ou banco divergente',()=>{
 assert.throws(()=>verifyTarget({...env,SUPABASE_URL:'https://example.supabase.co'},containers()));
 assert.throws(()=>verifyTarget({...env,ARANDU_DEMO_APP_URL:'https://localhost:4444'},containers()));
 for(const mutation of [c=>c.db.Config.Labels['com.docker.compose.project']='other',c=>c.auth.Config.Env=['GOTRUE_DB_DATABASE_URL=postgres://u:p@evil:5432/postgres'],c=>delete c.rest.NetworkSettings.Networks['arandu-pilot-local_default'],c=>c.auth.NetworkSettings.Ports['9999/tcp'][0].HostPort='9998']) {const c=containers();mutation(c);assert.throws(()=>verifyTarget(env,c));}
});
