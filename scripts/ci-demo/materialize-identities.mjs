#!/usr/bin/env node
// Isolated experimental component: create the canonical baseline identities through
// GoTrue, verify them in the bound disposable database, and remove them again.
// No financial records, fabricated audit events, or production data are created.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import * as data from '../demo/dataset.mjs';
import { buildManifest, MANIFEST_PATH } from '../demo/dataset-manifest.mjs';
import { planImport } from '../../lib/demo/dataset-importer.mjs';
import { localViolations } from './assert-local.mjs';
import { EXPECTED_SCHEMA_VERSION } from '../../lib/finance/pilot-doctor.mjs';
import { supabaseApiKeyHeaders } from '../../lib/supabase-api-headers.mjs';

const PROJECT = 'arandu-pilot-local';
const name = service => `${PROJECT}-${service}-1`;
const fail = message => { throw Error(message); };
export function verifyTarget(env, containers) {
  const plan = planImport({data:{...data},env,manifest:JSON.parse(fs.readFileSync(MANIFEST_PATH,'utf8')),current:buildManifest()});
  if (!plan.ok || localViolations(env).length) fail('materializer_target_or_dataset_invalid');
  if (env.SUPABASE_URL !== 'https://localhost:8443' || env.ARANDU_DEMO_APP_URL !== 'https://localhost:4443' ||
      env.ARANDU_DEMO_REST_URL !== 'http://127.0.0.1:3000') fail('materializer_endpoint_mismatch');
  for (const service of ['db','auth','rest','storage']) {
    const c=containers[service];
    if (!c || c.Config?.Labels?.['com.docker.compose.project']!==PROJECT ||
        c.Config?.Labels?.['com.docker.compose.service']!==service || !c.State?.Running) fail('materializer_container_mismatch');
  }
  const db=containers.db.NetworkSettings.Networks[`${PROJECT}_default`];
  if (!db?.IPAddress || !db.Aliases?.includes('db')) fail('materializer_db_network_invalid');
  for (const service of ['auth','rest','storage']) {
    const c=containers[service];
    if (!c.NetworkSettings.Networks[`${PROJECT}_default`]?.IPAddress) fail('materializer_network_mismatch');
    const settings=Object.fromEntries((c.Config.Env||[]).map(x=>{const i=x.indexOf('=');return [x.slice(0,i),x.slice(i+1)];}));
    const varName=service==='auth'?'GOTRUE_DB_DATABASE_URL':service==='rest'?'PGRST_DB_URI':'DATABASE_URL';
    let url; try { url=new URL(settings[varName]); } catch { fail('materializer_database_url_invalid'); }
    if (url.hostname!=='db' || url.port!=='5432' || url.pathname!=='/postgres') fail('materializer_database_binding_invalid');
  }
  const port=containers.auth.NetworkSettings.Ports?.['9999/tcp'];
  if (!Array.isArray(port) || !port.some(p=>p.HostPort==='9999' && ['0.0.0.0','127.0.0.1','::'].includes(p.HostIp))) fail('materializer_auth_port_invalid');
  return plan.digest;
}
const inspect = s => JSON.parse(execFileSync('docker',['inspect',name(s)],{encoding:'utf8'}))[0];
function sql(query) {
  return execFileSync('docker',['exec','-i','-e','PGPASSWORD',name('db'),'psql','-h','127.0.0.1','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-At','-c',query],{encoding:'utf8',env:{...process.env,PGPASSWORD:process.env.PGPW},timeout:30000}).trim();
}
export async function run() {
  const start=performance.now();
  const containers=Object.fromEntries(['db','auth','rest','storage'].map(s=>[s,inspect(s)]));
  const digest=verifyTarget(process.env,containers);
  if (!process.env.PGPW || !process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.ARANDU_DEMO_PASSWORD) fail('materializer_local_credentials_missing');
  const identity=sql("select current_database() || '|' || current_user || '|' || coalesce((select value from public.fin_settings where key='schema_version'),'') || '|' || (select count(*) from auth.users) || '|' || (select count(*) from public.fin_organizations)");
  if (identity!==`postgres|postgres|${EXPECTED_SCHEMA_VERSION}|0|0`) fail('materializer_database_not_empty_or_incompatible');
  const people=[...Object.values(data.BUYERS),...Object.values(data.PROVIDERS).map(p=>p.person)];
  if (people.length!==9 || new Set(people.map(p=>p.email)).size!==people.length) fail('materializer_persona_set_invalid');
  const headers={...supabaseApiKeyHeaders(process.env.SUPABASE_SERVICE_ROLE_KEY),'Content-Type':'application/json'};
  const created=[]; let success=false;
  try {
    for (const person of people) {
      const response=await fetch('http://127.0.0.1:9999/admin/users',{method:'POST',headers,redirect:'error',signal:AbortSignal.timeout(15000),body:JSON.stringify({email:person.email,password:process.env.ARANDU_DEMO_PASSWORD,email_confirm:true,user_metadata:{full_name:person.name,demo:true}})});
      const user=await response.json();
      if (!response.ok || !/^[0-9a-f-]{36}$/i.test(user.id||'') || user.email!==person.email) fail('materializer_auth_create_failed');
      created.push({id:user.id,email:person.email,name:person.name});
    }
    const users=JSON.parse(sql("select coalesce(json_agg(json_build_object('id',id,'email',email,'name',raw_user_meta_data->>'full_name','demo',raw_user_meta_data->>'demo') order by email),'[]'::json) from auth.users"));
    const expected=[...created].sort((a,b)=>a.email.localeCompare(b.email));
    if(users.length!==expected.length || users.some((u,i)=>u.id!==expected[i].id || u.email!==expected[i].email || u.name!==expected[i].name || u.demo!=='true')) fail('materializer_auth_database_mismatch');
    success=true;
  } finally {
    for (const user of created) {
      const response=await fetch(`http://127.0.0.1:9999/admin/users/${user.id}`,{method:'DELETE',headers,redirect:'error',signal:AbortSignal.timeout(15000)});
      if(!response.ok) fail('materializer_cleanup_failed');
    }
    if(sql('select count(*) from auth.users')!=='0') fail('materializer_cleanup_incomplete');
  }
  console.log('ARANDU_MATERIALIZER_IDENTITIES '+JSON.stringify({result:success?'PASS':'FAIL',dataset_digest:digest,identity_count:created.length,elapsed_ms:performance.now()-start,scope:'auth_only_create_verify_cleanup',financial_data_materialized:false,operational_seed_replaced:false}));
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) run().catch(()=>{console.error('materializer_identity_component_failed');process.exitCode=1;});
