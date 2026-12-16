import {test,expect} from '@playwright/test';

// Roteiro guiado do cenário (ARA-59) na tela de Impacto. A API é simulada (mock rotulado): os motores, a atestação, a
// segregação de funções e a persistência reais são provados contra PostgreSQL e PostgREST reais em
// scripts/test-economic-investigations-api.mjs e scripts/test-economic-missions-api.mjs. Aqui se prova a orientação:
// o cenário é distinguido de evento observado, nada grava ao calcular, registrar grava uma vez e com o mesmo choque.
// Dados sintéticos: domínios .example e nomes fictícios.

const ORG='00000000-0000-4000-8000-000000000001';
const ENT='00000000-0000-4000-8000-0000000000e1';
const FAC='00000000-0000-4000-8000-0000000000f1';
const INV='00000000-0000-4000-8000-0000000000d1';
const UUID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const ISO_TIMESTAMP=/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

const base={
  methodology:'economic-impact-read-v1',as_of:'2026-06-30',ok:true,source_status:'consulted',
  baseline:{annual_di_pct:'14.1500',window_business_days:21,window_from:'2026-06-01',window_to:'2026-06-30',collected_at:'2026-06-30T18:20:00Z',source:'Banco Central do Brasil, SGS 12'},
  alternative:{shock_pp:'1.0000',annual_di_pct:'15.1500'},
  coverage:{di_registered_outstanding_brl:'1000000.00',eligible_outstanding_brl:'1000000.00',ratio_bps:10000,di_exposures:1,incomplete_count:0,excluded_count:0,unknown_balance_count:0},
  covenant_stress:null,boundary:'Estimativa dependente de premissas declaradas.'
};
const calculated={...base,calculation:{status:'calculated',reason:null},
  exposures:{counts:{eligible:1,incomplete:0,excluded:0},eligible:[{facility_id:FAC,outstanding:'1000000.00',impact:{baseline_installments:'1200000.00',alternative_installments:'1210000.00',delta_installments:'10000.00',delta_interest:'9000.00',delta_principal:'1000.00',horizon_months:36}}],incomplete:[],excluded:[]},
  totals:{currency:'BRL',outstanding:'1000000.00',baseline_installments:'1200000.00',alternative_installments:'1210000.00',delta_installments:'10000.00',baseline_interest:'200000.00',alternative_interest:'209000.00',delta_interest:'9000.00',delta_principal:'1000.00',horizon_months:36,last_period_end:'2029-06-30'},
  maturities:[],limitations:[]};
const noExposure={...base,calculation:{status:'no_eligible_exposure',reason:'Nenhuma exposição elegível.'},totals:null,maturities:null,
  exposures:{counts:{eligible:0,incomplete:1,excluded:0},eligible:[],incomplete:[{facility_id:FAC,reason:'schedule_premises_missing'}],excluded:[]}};
const noBaseline={...base,baseline:null,alternative:null,totals:null,maturities:null,calculation:{status:'baseline_unavailable',reason:'baseline_capture_incomplete'},
  exposures:{counts:{eligible:0,incomplete:0,excluded:0},eligible:[],incomplete:[],excluded:[]}};

async function setup(page,{reading}){
  const writes=[];
  const state={registered:false,asOf:null};
  await page.route('**/api/finance/**',async route=>{
    const request=route.request();
    const url=new URL(request.url());
    const path=url.pathname.replace('/api/finance/','');
    let data={rows:[]};
    if(path==='organizations')data={rows:[{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'}]};
    if(path==='overview')data={organization:{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'},providers:[],contracts:[],rfqs:[],tasks:[]};
    if(path==='members')data={rows:[{user_id:'u1',role:'admin'}],viewer_id:'u1'};
    if(path==='entities')data={rows:[{id:ENT,name:'Entidade Teste 1',legal_name:'Entidade Teste 1 Ltda',status:'active'}],scope:'group',can_admin:true,base_currency:'BRL'};
    if(path.startsWith('economic-twin/di-impact')&&request.method()==='POST')data=reading;
    if(path==='economic-investigations'&&request.method()==='GET'){
      if(url.searchParams.get('investigation_id'))data={investigation:{id:INV,objective_kind:'debt_service',as_of:state.asOf},steps:state.registered?[{seq:1,tool:'calculate_cdi_impact',status:'ok',args:{shock_pp:'1'}}]:[]};
      else data={investigations:state.registered?[{id:INV,objective_kind:'debt_service',as_of:state.asOf,title:'Cenário: CDI 1 p.p.',state:'open'}]:[],objective_kinds:['debt_service']};
    }
    if(path==='economic-investigations/create'&&request.method()==='POST'){writes.push({path,body:request.postDataJSON()});state.asOf=request.postDataJSON().as_of;data={investigation:{id:INV,version:1}};}
    if(path==='economic-investigations/steps'&&request.method()==='POST'){writes.push({path,body:request.postDataJSON()});state.registered=true;data={step:{seq:1,tool:'calculate_cdi_impact'}};}
    await route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,...data})});
  });
  await page.goto('/finance/economic-impact.html');
  await expect(page.getByRole('heading',{level:1,name:'Impacto econômico da dívida'})).toBeVisible();
  return writes;
}

const journey=page=>page.getByRole('list',{name:'Etapas do cenário'});
const step=(page,name)=>journey(page).getByRole('listitem').filter({hasText:name});

test('o roteiro separa cenário declarado de evento observado e nada grava antes de calcular',async({page})=>{
  const writes=await setup(page,{reading:calculated});
  await expect(page.getByText('Não é um evento observado')).toBeVisible();
  await expect(step(page,'Escolher a entidade')).toContainText('Concluído');
  await expect(step(page,'Identificar a exposição ao CDI')).toContainText('Agora');
  await expect(page.getByRole('button',{name:'Registrar como investigação'})).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('leitura calculada conclui exposição, referência, impacto e limites; registrar grava uma vez com o mesmo choque',async({page})=>{
  const writes=await setup(page,{reading:calculated});
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  await expect(step(page,'Identificar a exposição ao CDI')).toContainText('Concluído');
  await expect(step(page,'Conferir a referência oficial')).toContainText('Concluído');
  await expect(step(page,'Calcular o impacto')).toContainText('Concluído');
  await expect(step(page,'Registrar como investigação')).toContainText('Agora');
  expect(writes,'calcular não grava').toEqual([]);
  await page.getByRole('button',{name:'Registrar como investigação'}).click();
  await expect(step(page,'Registrar como investigação')).toContainText('Concluído');
  await expect(step(page,'Comparar cenários')).toContainText('Agora');
  expect(writes.map(w=>w.path)).toEqual(['economic-investigations/create','economic-investigations/steps']);
  expect(writes[0].body).toMatchObject({objective_kind:'debt_service',legal_entity_id:ENT,organization_id:ORG,premises:{window_business_days:21,holidays:'nenhum'}});
  expect(writes[1].body).toMatchObject({tool:'calculate_cdi_impact',args:{shock_pp:'1'}});
  const link=page.getByRole('link',{name:'Comparar cenários e preparar a missão'});
  await expect(link).toHaveAttribute('href',/economic-center\.html\?investigacao=/);
  await expect(page.getByRole('button',{name:'Registrar como investigação'})).toHaveCount(0);
  const text=await journey(page).innerText();
  expect(text).not.toMatch(UUID);
  expect(text).not.toMatch(ISO_TIMESTAMP);
});

test('sem exposição elegível ou sem referência oficial o roteiro bloqueia e nunca apresenta zero',async({page})=>{
  await setup(page,{reading:noExposure});
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  await expect(step(page,'Identificar a exposição ao CDI')).toContainText('Bloqueado');
  await expect(step(page,'Identificar a exposição ao CDI')).toContainText('não é impacto zero');
  await expect(page.getByRole('button',{name:'Registrar como investigação'})).toHaveCount(0);
  await page.unrouteAll({behavior:'ignoreErrors'});
  const writes=await setup(page,{reading:noBaseline});
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  await expect(step(page,'Conferir a referência oficial')).toContainText('Bloqueado');
  await expect(step(page,'Calcular o impacto')).toContainText('Bloqueado');
  await expect(journey(page).getByText('R$ 0,00')).toHaveCount(0);
  expect(writes).toEqual([]);
});
