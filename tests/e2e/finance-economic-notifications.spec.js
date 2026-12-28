import {test,expect} from '@playwright/test';

// Avisos econômicos (financial-economic-notifications-1) na interface: o aviso de missão aparece com o rótulo de
// missão econômica, sem identificador na tela, e o link leva à missão certa mesmo sem a entidade no endereço (a página
// lê o detalhe sob o acesso do usuário). Os destinatários e a preferência são provados no PostgreSQL real
// (tests/database/financial-economic-notifications.sql). API simulada; dados sintéticos.

const ORG='00000000-0000-4000-8000-000000000001';
const ENT_A='00000000-0000-4000-8000-0000000000e1';
const ENT_B='00000000-0000-4000-8000-0000000000e2';
const MISSION='00000000-0000-4000-8000-0000000000a9';
const ME='00000000-0000-4000-8000-0000000000c1';
const UUID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const mission={id:MISSION,organization_id:ORG,legal_entity_id:ENT_B,kind:'debt_service_review',state:'proposed',version:1,
  objective:'Revisar a dívida indexada ao CDI (fixture)',origin:{},inputs:{},as_of:'2026-06-30',plan:{objective:'Revisar a dívida indexada ao CDI (fixture)'},
  plan_hash:'c'.repeat(64),materiality:{},proposed_by:'00000000-0000-4000-8000-0000000000c2',proposed_at:'2026-06-30T10:00:00Z',created_at:'2026-06-30T10:00:00Z'};
const notice={id:'00000000-0000-4000-8000-0000000000d1',event_type:'economic_mission_proposed',object_type:'economic_mission',object_id:MISSION,
  title:'Missão econômica para decidir',body:'Uma missão econômica aguarda decisão. Abra a missão para ver a leitura e o plano. Aprovar autoriza só a tarefa interna do plano.',
  created_at:new Date(Date.now()-3600_000).toISOString(),read_at:null};

async function setup(page,{detailStatus=200,notices=[notice]}={}){
  const seen=[];seen.detailStatus=detailStatus;
  await page.route('**/api/finance/**',async route=>{
    const request=route.request();
    const url=new URL(request.url());
    const path=url.pathname.replace('/api/finance/','');
    seen.push(`${request.method()} ${path}?${url.searchParams}`);
    let data={rows:[]};
    if(path==='organizations')data={rows:[{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'}]};
    if(path==='overview')data={organization:{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'},providers:[],contracts:[],rfqs:[],tasks:[]};
    if(path==='members')data={rows:[{user_id:ME,role:'finance_manager'}],viewer_id:ME};
    if(path==='entities')data={rows:[{id:ENT_A,name:'Controladora',legal_name:'Controladora Ltda',status:'active'},{id:ENT_B,name:'Logística',legal_name:'Logística Ltda',status:'active'}],scope:'group',can_admin:false,base_currency:'BRL'};
    if(path==='notifications'&&request.method()==='GET')data={rows:notices};
    if(path==='economic-missions'&&url.searchParams.get('mission_id')){
      if(seen.detailStatus!==200)return route.fulfill({status:seen.detailStatus,contentType:'application/json',body:JSON.stringify({ok:false,error:'mission_not_found'})});
      data={mission,events:[],task:null,outcome:null};
    }
    else if(path==='economic-missions'&&url.searchParams.get('legal_entity_id')===ENT_B)data={rows:[mission]};
    await route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,...data})});
  });
  return seen;
}

test('aviso de missão econômica: rótulo próprio, sem identificador, e o link abre a missão na entidade dela',async({page})=>{
  const seen=await setup(page);
  await page.goto('/finance/notifications.html');
  const main=page.locator('#main');
  const item=main.locator('a.notice',{hasText:'Missão econômica para decidir'});
  await expect(item).toBeVisible();
  await expect(item).toContainText('Missão econômica ·');
  expect(await main.innerText()).not.toMatch(UUID);
  expect(await item.getAttribute('href')).toContain(`/finance/missions.html?missao=${MISSION}`);
  await page.goto(`/finance/missions.html?missao=${MISSION}`);
  await expect(page.locator('select[name="legal_entity_id"]')).toHaveValue(ENT_B);
  await expect.poll(()=>seen.some((s)=>s.startsWith('GET economic-missions?')&&s.includes(`mission_id=${MISSION}`))).toBe(true);
  await expect(page.locator('#main').getByText('Revisar a dívida indexada ao CDI (fixture)').first()).toBeVisible();
});

test('link de aviso para missão fora do acesso abre a página na entidade padrão, sem a missão, e diz isso',async({page})=>{
  await setup(page,{detailStatus:404});
  await page.goto(`/finance/missions.html?missao=${MISSION}`);
  await expect(page.locator('select[name="legal_entity_id"]')).toHaveValue(ENT_A);
  await expect(page.locator('#main').getByText('Revisar a dívida indexada ao CDI (fixture)')).toHaveCount(0);
  const link=page.getByTestId('mission-link');
  await expect(link).toContainText(/A missão do link não está disponível para a sua conta\. Abaixo estão as missões de .*Controladora/);
  // Empresa que a conta não lê, no próprio link: mesma frase. Trocar de empresa tira o aviso.
  await page.goto(`/finance/missions.html?entidade=00000000-0000-4000-8000-0000000000ee&missao=${MISSION}`);
  await expect(link).toContainText('A missão do link não está disponível para a sua conta.');
  await page.locator('select[name="legal_entity_id"]').selectOption(ENT_B);
  await expect(link).toBeHidden();
});

test('leitura da missão do link que falha é dita e pode ser refeita: a lista de outra empresa não passa por resposta',async({page})=>{
  const control=await setup(page,{detailStatus:503});
  await page.goto(`/finance/missions.html?missao=${MISSION}`);
  const link=page.getByTestId('mission-link');
  await expect(link).toContainText('Não foi possível abrir a missão do link agora');
  await expect(link).toContainText(/Abaixo estão as missões de .*Controladora/);
  control.detailStatus=200;
  await link.getByRole('button',{name:'Tentar novamente'}).click();
  await expect(page.locator('select[name="legal_entity_id"]')).toHaveValue(ENT_B);
  await expect(page.locator('#main').getByText('Revisar a dívida indexada ao CDI (fixture)').first()).toBeVisible();
  await expect(link).toBeHidden();
});

test('preferências listam os três avisos econômicos',async({page})=>{
  await setup(page);
  await page.goto('/finance/settings.html');
  for(const label of ['Missão econômica para decidir','Missão econômica que propus foi decidida','Missão econômica encerrada'])
    await expect(page.getByRole('checkbox',{name:`${label} no aplicativo`})).toBeAttached();
});

test('aviso já resolvido diz como terminou, desce na lista e tem filtro por tipo',async({page})=>{
  const other=(n)=>notice.id.replace(/d1$/,n);
  const today=new Date().toISOString();
  await setup(page,{notices:[
    {...notice,id:other('d2'),created_at:today,subject:'Missão já decidida',settled:'Concluída: tarefa criada e verificada'},
    {...notice,created_at:today,subject:'Missão que ainda espera'},
    {...notice,id:other('d3'),created_at:today,event_type:'task_assigned',object_type:'contract',object_id:ENT_A,title:'Tarefa atribuída a você',body:null}
  ]});
  await page.goto('/finance/notifications.html');
  const items=page.locator('#main a.notice');
  await expect(items).toHaveCount(3);
  await expect(items.first()).toContainText('Missão que ainda espera');
  await expect(items.first()).toContainText('aguarda decisão');
  await expect(items.last()).toContainText('Não espera mais decisão. Concluída: tarefa criada e verificada.');
  await expect(items.last()).not.toContainText('aguarda decisão');
  const filter=page.getByRole('combobox',{name:'Filtrar por tipo'});
  await filter.selectOption({label:'Missões econômicas'});
  await expect(items).toHaveCount(2);
  await filter.selectOption({label:'Tarefas'});
  await expect(items).toHaveCount(1);
  await filter.selectOption({label:'Renovações'});
  await expect(page.getByText('Nenhum aviso deste tipo')).toBeVisible();
});

test('avisos que não carregam: o sino diz isso em vez de parecer sem novidade, e abrir lê de novo',async({page})=>{
  await setup(page);
  let down=true;
  await page.route('**/api/finance/notifications?**',route=>(down?route.fulfill({status:503,json:{ok:false,error:'Serviço temporariamente indisponível.'}}):route.fallback()));
  await page.goto('/finance/tasks.html');
  const bell=page.getByRole('button',{name:/^Notificações/});
  await expect(bell).toHaveAccessibleName('Notificações: não carregaram agora');
  down=false;
  await bell.click();
  await expect(bell).toHaveAccessibleName('Notificações, 1 não lidas');
  await expect(page.getByRole('dialog',{name:'Notificações'})).toContainText('Missão econômica para decidir');
});
