import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateReadiness, resetReadinessCache } from '../../../lib/readiness.mjs';
import { EXPECTED_SCHEMA_VERSION, REQUIRED_RPCS } from '../../../lib/finance/pilot-doctor.mjs';
import { DOCUMENT_MAX_BYTES, DOCUMENT_MIME_TYPES } from '../../../lib/finance/document-storage.mjs';
import { demoWorkspaceFixture } from '../../../scripts/fixtures/demo-workspace.mjs';

const anon = `sb_publishable_${'p'.repeat(32)}`;
const secret = `sb_secret_${'s'.repeat(32)}`;
const env = {ARANDU_ENV:'demo', SUPABASE_URL:'https://offgpyysgdhfemjlchod.supabase.co', SUPABASE_ANON_KEY:anon, SUPABASE_SERVICE_ROLE_KEY:secret, CRON_SECRET:'synthetic', ARANDU_DEMO_PASSWORD:'SyntheticOnlySecret9', VERCEL_GIT_COMMIT_REF:'main', VERCEL_GIT_COMMIT_SHA:'a'.repeat(40)};
function mock(rootStatus) {
  return async (url, options) => {
    const u = new URL(url);
    if (u.pathname.startsWith('/rest/v1/')) {
      assert.equal(options.headers.apikey, secret);
      assert.equal(Object.hasOwn(options.headers, 'Authorization'), false, 'chave opaca não é JWT');
    }
    if (u.pathname === '/rest/v1/' && rootStatus !== 200) return new Response('{"code":"PGRST303"}', {status:rootStatus});
    const data = u.pathname.endsWith('/health') ? {name:'GoTrue'}
      : u.pathname.endsWith('/settings') ? {external:{email:true},mailer_autoconfirm:false}
      : u.pathname.includes('/bucket/') ? {id:'fin-documents',public:false,file_size_limit:DOCUMENT_MAX_BYTES,allowed_mime_types:Object.keys(DOCUMENT_MIME_TYPES)}
      : u.pathname.endsWith('/fin_demo_workspaces') ? [demoWorkspaceFixture()]
      : u.searchParams.get('key') === 'eq.schema_version' ? [{value:EXPECTED_SCHEMA_VERSION}]
      : u.searchParams.get('key') === 'eq.deployment_environment' ? [{value:'demo'}]
      : {definitions:{},paths:Object.fromEntries(REQUIRED_RPCS.map(r=>[`/rpc/${r}`,{}]))};
    return new Response(JSON.stringify(data), {headers:{'content-range':'*/1'}});
  };
}
test('catálogo inacessível bloqueia readiness mesmo quando as outras leituras passam', async () => {
  resetReadinessCache();
  const failed = await evaluateReadiness({env, fetchImpl:mock(401)});
  assert.equal(failed.ready,false);
  assert.equal(failed.checks.find(x=>x.name==='supabase_rest').status,'access_blocked');
  assert.equal(failed.checks.find(x=>x.name==='critical_rpcs').status,'not_run');
  assert.equal(failed.checks.find(x=>x.name==='schema').status,'ok');
  resetReadinessCache();
  assert.equal((await evaluateReadiness({env, fetchImpl:mock(200)})).ready,true);
});
