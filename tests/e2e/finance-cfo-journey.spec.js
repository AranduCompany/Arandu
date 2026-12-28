import {test,expect} from '@playwright/test';
import {missionOutcome} from '../../lib/finance/economic-mission-outcome.mjs';

// Jornada do CFO entre telas (ARA-31): Central → missão → investigação de origem. A API é SIMULADA com dados sintéticos;
// isto prova a navegação e a apresentação, não as regras de acesso. Escopo por organização/entidade, RLS e proveniência
// são provados em PostgreSQL e PostgREST reais (scripts/test-economic-missions-api.mjs).

const ORG='00000000-0000-4000-8000-000000000001';
const ENT='00000000-0000-4000-8000-0000000000e1';
const ENT2='00000000-0000-4000-8000-0000000000e2';
const INV='00000000-0000-4000-8000-0000000000f7';
const INV_OTHER='00000000-0000-4000-8000-0000000000f9';
const PENDING='00000000-0000-4000-8000-0000000000a1';
const OTHER='00000000-0000-4000-8000-0000000000a2';
const DONE='00000000-0000-4000-8000-0000000000a3';
const TASK='00000000-0000-4000-8000-0000000000b3';
const ME='00000000-0000-4000-8000-0000000000c1';
const UUID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const ISO_TIMESTAMP=/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

const link={id:INV,objective_kind:'debt_service',title:'Serviço da dívida sob alta do CDI',state:'consolidated',version:3,as_of:'2026-12-14',premises_version:2,premises_hash:'a'.repeat(64),
  step_seq:2,step_id:'00000000-0000-4000-8000-0000000000f8',tool:'calculate_cdi_impact',args:{shock_pp:'1'},result_hash:'b'.repeat(64),computed_at:'2026-12-14T12:00:00Z',coverage:'complete',coverage_gaps:[],methodologies:['economic-impact-read-v1'],sources:[],
  reproduced:true,reproduction_hash:'c'.repeat(64),reproduction_basis:'same_premises',eligibility:'calculate_cdi_impact',confirmed_by:ME};
const plan={objective:'Revisar a dívida indexada ao CDI',problem:{statement:'Choque declarado de 1 p.p. altera as parcelas estimadas.'},materiality:{threshold_amount:'50000.00',threshold_source:'Política de tesouraria'},
  estimates:{delta_installments:'60000.00',delta_interest:'60000.00',horizon_months:12},alternatives:[],proposal:{alternative:'internal_review_task'},action:{task_title:'Revisar dívida DI'},assumptions:[],missing_information:[]};
const mission={id:DONE,organization_id:ORG,legal_entity_id:ENT,state:'completed',version:5,objective:plan.objective,plan,plan_hash:'d'.repeat(64),as_of:'2026-12-14',proposed_by:ME,proposed_at:'2026-10-01T12:00:00Z',
  decided_by:ME,decided_at:'2026-10-01T13:00:00Z',closed_at:'2026-10-01T14:00:00Z',task_id:TASK,closed_reason:'effect_verified',evidence:{task_id:TASK,task_created_at:'2026-10-01T14:00:00Z',verified_at:'2026-10-01T14:00:00Z'},
  origin:{investigation:link},origin_kind:'manual'};
const briefing={ok:true,model_used:false,entity:'Entidade Alfa',as_of:'2026-12-14',monitor:{enabled:true,note:null},material_events:[],
  facts:[{id:'payment_divergence',kind:'payment_divergence',title:'Principal pago × cronograma declarado (6 meses)',value:'1 diferença confirmada; 0 com dado insuficiente',basis:'observed',
    detail:'Diferença não é, por si, cobrança indevida e ausência de registro não prova inadimplência.',investigate:'Quais meses têm diferença entre o principal pago e o cronograma, e que evidência falta?'}],
  pending_decisions:[
    {mission_id:PENDING,legal_entity_id:ENT,objective:'Revisar a exposição ao CDI',entity_scope:'entity',origin_label:'Proposta de investigação',investigation_title:'Serviço da dívida sob alta do CDI',priority:'high',origin:'manual'},
    {mission_id:OTHER,legal_entity_id:ENT2,objective:'Revisar a dívida da controlada',entity_scope:'other_entity',origin_label:'Proposta manual',investigation_title:null,priority:null,origin:'manual'}],
  pending_decisions_total:2,pending_decisions_entity:1,in_flight:[],
  recent_results:[
    {mission_id:DONE,legal_entity_id:ENT,objective:plan.objective,origin_label:'Proposta de investigação',investigation_title:'Serviço da dívida sob alta do CDI',closed_at:'2026-10-01T14:00:00Z',task_id:TASK,task_status:'done',review_notes:1,observed_status:'measured',attribution_status:'not_established',review_status:'review_candidate',review_text:'A diferença observada pode ser examinada em revisão humana. Materialidade e atribuição permanecem em aberto.'},
    {mission_id:'00000000-0000-4000-8000-0000000000a4',legal_entity_id:ENT,objective:'Revisar covenants',origin_label:'Proposta manual',investigation_title:null,closed_at:'2026-11-01T14:00:00Z',task_id:null,task_status:null,review_notes:null,observed_status:null,attribution_status:null}],
  suggestions:[],boundary:'Resumo determinístico dos eventos e missões já registrados. Não é recomendação nem previsão.'};

async function setup(page,calls=[],answer=()=>null){
  await page.route('**/api/finance/**',async route=>{
    calls.push({path:new URL(route.request().url()).pathname.replace('/api/finance/',''),method:route.request().method(),body:route.request().postData()});
    const request=route.request();
    const url=new URL(request.url());
    const path=url.pathname.replace('/api/finance/','');
    let data={rows:[]};
    if(path==='organizations')data={rows:[{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'}]};
    if(path==='overview')data={organization:{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'},providers:[],contracts:[],rfqs:[],tasks:[]};
    if(path==='members')data={rows:[{user_id:ME,role:'finance_manager',display_name:'Gestora Teste'}],viewer_id:ME};
    if(path==='entities')data={rows:[{id:ENT,name:'Entidade Alfa',legal_name:'Entidade Alfa Ltda',status:'active'},{id:ENT2,name:'Entidade Beta',legal_name:'Entidade Beta Ltda',status:'active'}],scope:'group',can_admin:true,base_currency:'BRL'};
    if(path==='tasks')data={rows:[{id:TASK,title:'Revisar dívida DI',due_on:null,status:'open',related_type:'economic_mission',related_id:DONE,legal_entity_id:ENT,created_at:'2026-10-01T14:00:00Z',assignee_id:null},
      {id:'00000000-0000-4000-8000-0000000000b9',title:'Tarefa sem entidade',due_on:null,status:'open',related_type:'economic_mission',related_id:DONE,legal_entity_id:null,created_at:'2026-10-01T14:00:00Z',assignee_id:null}]};
        if(path==='economic-agent/status')data={available:false,notice:'Nenhum modelo de IA está habilitado neste ambiente.'};
    if(path==='economic-agent/briefing')data=briefing;
    if(path==='economic-investigations'){
      const id=url.searchParams.get('investigation_id');
      data=!id?{investigations:[],objective_kinds:[]}
        :id===INV?{entity:'Entidade Alfa',investigation:{id:INV,organization_id:ORG,legal_entity_id:ENT,objective_kind:'debt_service',title:'Serviço da dívida sob alta do CDI',as_of:'2026-12-14',state:'open',version:3,premises:{},premises_version:2,consolidation:null},
          steps:[],events:[],freshness:{unchecked:[],steps:[]},next:{planned:false,steps:[]},tools:{},
          missions:[{id:DONE,legal_entity_id:ENT,state:'completed',objective:plan.objective,task_id:TASK,step_seq:'2'},{id:PENDING,legal_entity_id:ENT,state:'proposed',objective:'Revisar a exposição ao CDI',task_id:null,step_seq:'2'}]}
        :id===INV_OTHER?{entity:'Entidade Beta',investigation:{id:INV_OTHER,organization_id:ORG,legal_entity_id:ENT2,objective_kind:'costs',title:'Custos da controlada',as_of:'2026-12-14',state:'open',version:1,premises:{},premises_version:1,consolidation:null},steps:[],events:[],freshness:{unchecked:[],steps:[]},next:{planned:false,steps:[]},tools:{},missions:[]}
        :null;
      if(!data)return route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({ok:false,code:'investigation_not_found',error:'Investigação não encontrada.'})});
    }
    if(path==='economic-missions'){
      const entity=url.searchParams.get('legal_entity_id');
      data=url.searchParams.has('mission_id')
        ?{mission,events:[],task:{id:TASK,title:'Revisar dívida DI',status:'done'},outcome:missionOutcome({mission,task:{status:'done'},notes:1,payments:null,today:'2026-12-15'})}
        :url.searchParams.get('queue')==='decisions'?{rows:[]}:{rows:entity===ENT?[mission]:[]};
    }
    data=answer(path,url,request)??data;
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,...data})});
  });
}

// A Central tem uma fila (o que precisa de alguém) e o acompanhamento em abas (o que já foi feito, mudou ou está em análise).
const decisions=(page)=>page.locator('[data-testid="center-item"][data-group="decide"]');
const follow=(page,name)=>page.getByRole('tab',{name}).click();

test('Central: decisões desta e de outra entidade, origem na investigação e missão concluída sem benefício atribuído',async({page})=>{
  await setup(page);
  await page.goto('/finance/economic-center.html');
  const aside=page.locator('#main');
  const pending=decisions(page);
  await expect(pending).toHaveCount(2);
  await expect(aside.getByRole('button',{name:'Decidir 2',exact:true})).toBeVisible();
  await expect(aside.getByText(/1 fora desta entidade/)).toBeVisible();
  const mine=pending.filter({hasText:'Revisar a exposição ao CDI'}),other=pending.filter({hasText:'Revisar a dívida da controlada'});
  await expect(mine).toContainText('Entidade Alfa');
  await expect(mine.getByText('Da investigação "Serviço da dívida sob alta do CDI".')).toBeVisible();
  await expect(other).toContainText('Entidade Beta');
  // Cada decisão leva à missão na entidade DELA, não à entidade selecionada na Central.
  await expect(other.getByRole('link',{name:'Decidir: Revisar a dívida da controlada'})).toHaveAttribute('href',`/finance/missions.html?entidade=${ENT2}&missao=${OTHER}`);
  await expect(aside.getByText('Aprovar é uma decisão humana')).toBeVisible();
  // "Só esta entidade" recorta a lista e as contagens, e volta.
  await aside.getByLabel('Só esta entidade').check();
  await expect(pending).toHaveCount(1);
  await expect(aside.getByRole('button',{name:'Decidir 1',exact:true})).toBeVisible();
  await aside.getByLabel('Só esta entidade').uncheck();
  await expect(pending).toHaveCount(2);
  await follow(page,/^Resultados/);
  const done=aside.getByTestId('center-recent-result');
  await expect(done.nth(0)).toContainText('Tarefa interna concluída pela equipe. 1 registro de revisão. Resultado econômico observado: medido nos juros pagos registrados. Benefício atribuível à missão: não comprovado.');
  // Leitura que falhou não vira zero nem "nenhum".
  await expect(done.nth(1)).toContainText('Estado da tarefa não consultado. Resultado econômico: não consultado. Benefício atribuível à missão: não comprovado.');
  // Reavaliação (ARA-56): o sinal do cálculo aparece ao lado do resultado, sem reclassificá-lo; sem sinal, "não consultada".
  await expect(done.nth(0).getByTestId('center-result-review')).toContainText('Candidata à reavaliação');
  await expect(done.nth(0).getByTestId('center-result-review')).toContainText('pode ser examinada em revisão humana');
  await expect(done.nth(0)).toContainText('Benefício atribuível à missão: não comprovado.');
  await expect(done.nth(1).getByTestId('center-result-review')).toContainText('Reavaliação não consultada');
  await expect(done.nth(1).getByTestId('center-result-review')).toContainText('não indica que nada precise ser reavaliado');
  const text=await page.locator('#main').innerText();
  expect(text).not.toMatch(UUID);expect(text).not.toMatch(ISO_TIMESTAMP);
});

// ARA-51: a primeira tela mostra o que espera por quem entrou, venha de missão, aprovação, covenant ou renovação.
const RFQ='00000000-0000-4000-8000-0000000000d1',PROPOSAL='00000000-0000-4000-8000-0000000000d2',REQUEST='00000000-0000-4000-8000-0000000000d3';
const CONTRACT='00000000-0000-4000-8000-0000000000d4',PERIOD='00000000-0000-4000-8000-0000000000d5',CLAUSE='00000000-0000-4000-8000-0000000000d6',ANA='00000000-0000-4000-8000-0000000000c2';
const day=(n)=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
function processes(state={decided:false}){
  const terms={offered_amount:12000000,interest_rate_month:1.24,cet_year:20.1,term_months:36,grace_months:6,institution:'Banco Alfa'};
  const rfq={id:RFQ,organization_id:ORG,product:'credit',title:'Capital de giro de 36 meses',status:'comparing',owner_id:ANA,legal_entity_id:null,revision:1,response_deadline:day(-3),demand:{amount:12000000},decision_id:null,
    proposals:[{id:PROPOSAL,provider_name:'Banco Alfa',version:2,terms}],invites:[],next_states:[]};
  const request=()=>({id:REQUEST,rfq_id:RFQ,proposal_id:PROPOSAL,proposal_version:2,status:state.decided?'approved':'pending',stale:false,viewer_can_act:!state.decided,requested_by:ANA,requested_at:new Date(Date.now()-86400000).toISOString(),rationale:'Valor integral e carência de 6 meses.',
    context_coverage:'complete',freshness:'current',snapshot:{rfq_title:rfq.title,terms},steps:[{position:1,approver_id:ME,status:state.decided?'approved':'pending'}]});
  const contract={id:CONTRACT,organization_id:ORG,title:'Ponte em IPCA',provider_name:'Banco Beta',product:'credit',status:'active',starts_on:day(-300),ends_on:day(20),renewal_notice_days:60,auto_renew:false,owner_id:ME,legal_entity_id:ENT2};
  const clause={obligation_id:CLAUSE,period_id:PERIOD,title:'Dívida líquida sobre EBITDA',kind:'financial_covenant',contract_id:CONTRACT,legal_entity_id:null,owner_id:ANA,status:'awaiting_data',period_start:day(-110),period_end:day(-20),due_on:day(-10),late:true,step:'measure',group:'act'};
  return (path,url)=>path==='overview'?{organization:{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'},providers:[],contracts:[contract],rfqs:[rfq],tasks:[]}
    :path==='members'?{rows:[{user_id:ME,role:'finance_manager',display_name:'Gestora Teste'},{user_id:ANA,role:'analyst',display_name:'Ana Prado'}],viewer_id:ME}
    :path==='approvals'?{rows:[request()]}:path==='approvals/act'?(state.decided=true,{status:'approved'})
    :path==='covenants'&&url.searchParams.get('format')==='board'?{items:[clause],counts:{act:1}}:null;
}

test('Central: a aprovação que só espera por quem entrou vem primeiro, abre com o contexto e é decidida sem sair da tela',async({page})=>{
  const calls=[];
  await setup(page,calls,processes());
  await page.goto('/finance/economic-center.html');
  const items=page.getByTestId('center-item');
  await expect(items.first()).toContainText('Capital de giro de 36 meses');
  await expect(items.first()).toContainText('Sua vez de decidir');
  await expect(items.first()).toContainText('Proposta de Banco Alfa, pedida por Ana Prado. Etapa 1 de 1.');
  await expect(items.first()).toContainText(/R\$\s12\.000\.000,00/);
  // O valor da proposta não é variação: sai sem sinal.
  await expect(items.first()).not.toContainText('+R$');
  const cell=page.getByTestId('brief-decisions');
  await expect(cell).toContainText('4');await expect(cell).toContainText('Você pode decidir 3');
  // Depois dela, o que saiu do esperado e os prazos vencidos; só então o que espera decisão de qualquer aprovador.
  await expect(items.nth(1)).toContainText('Principal pago × cronograma declarado');
  await expect(items.nth(2)).toContainText('Prazo vencido');
  await expect(items.nth(3)).toContainText('Aviso prévio vencido');
  await expect(items.nth(3)).toContainText('Contrato com Banco Beta');
  await expect(items.nth(4)).toContainText('Aguardando decisão');
  await page.getByRole('button',{name:'Decidir: Capital de giro de 36 meses'}).click();
  const panel=page.getByRole('dialog',{name:/Capital de giro de 36 meses/});
  await expect(panel).toContainText('Termos da proposta em aprovação');
  await expect(panel).toContainText('Valor integral e carência de 6 meses.');
  expect(calls.some((c)=>c.path==='approvals/act')).toBe(false);
  await panel.getByRole('button',{name:'Aprovar'}).click();
  await page.getByRole('dialog',{name:'Aprovar esta proposta?'}).getByRole('button',{name:'Aprovar'}).click();
  await expect(page.getByText('Aprovação registrada.')).toBeVisible();
  expect(JSON.parse(calls.find((c)=>c.path==='approvals/act').body)).toMatchObject({request_id:REQUEST,action:'approved'});
  // Continua na Central, e a mesma solicitação passa a pedir o passo seguinte.
  await expect(page).toHaveURL(/economic-center\.html/);
  const next=items.filter({hasText:'Capital de giro de 36 meses'});
  await expect(next).toContainText('Falta registrar a escolha para seguir ao contrato.');
  await expect(next.getByRole('link',{name:'Registrar decisão: Capital de giro de 36 meses'})).toHaveAttribute('href',`/finance/rfq.html?id=${RFQ}#decisao`);
  await expect(cell).toContainText('Você pode decidir 2');
  const text=await page.locator('#main').innerText();
  expect(text).not.toMatch(UUID);expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
});

test('Central: covenant e renovação vencidos abrem o registro ao lado; aprovação e covenants não lidos são ditos',async({page})=>{
  await setup(page,[],processes());
  await page.goto('/finance/economic-center.html');
  const clause=page.getByTestId('center-item').filter({hasText:'Dívida líquida sobre EBITDA'});
  await expect(clause).toContainText('Ana Prado');
  await expect(clause.getByRole('button',{name:'Registrar medição: Dívida líquida sobre EBITDA'})).toBeVisible();
  await expect(clause.getByRole('link',{name:'Dívida líquida sobre EBITDA',exact:true})).toHaveAttribute('data-record',`covenant:${PERIOD}`);
  const renewal=page.getByTestId('center-item').filter({hasText:'Ponte em IPCA'});
  await expect(renewal.getByRole('link',{name:'Decidir renovação: Ponte em IPCA'})).toHaveAttribute('data-record',`contrato:${CONTRACT}`);
  await renewal.getByRole('link',{name:'Ponte em IPCA',exact:true}).click();
  await expect(page).toHaveURL(new RegExp(`painel=contrato:${CONTRACT}`));
  await page.keyboard.press('Escape');
  // Leitura que falhou não vira "nada espera decisão".
  await page.route(/\/api\/finance\/(approvals|covenants)\?/,(route)=>route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({ok:false,error:'Falha.'})}));
  await page.goto('/finance/economic-center.html');
  const unread=page.getByTestId('center-unread');
  await expect(unread).toContainText('Os pedidos de aprovação não puderam ser lidos agora');
  await expect(page.getByTestId('brief-decisions')).toContainText('As aprovações não puderam ser lidas agora');
  await expect(page.getByTestId('brief-decisions')).not.toContainText('Nada parado por aprovação');
  await expect(unread).toContainText('Os prazos de covenants e obrigações não puderam ser lidos agora');
  await expect(page.getByTestId('center-item').filter({hasText:'Ponte em IPCA'})).toBeVisible();
});

test('link da Central abre a missão certa, com tarefa, revisão, resultado e volta à investigação de origem',async({page})=>{
  await setup(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&missao=${DONE}`);
  const item=page.locator(`details[data-mission-origin="investigation"]`);
  await expect(item).toHaveAttribute('open','open');
  await expect(item.getByText('Concluída: tarefa criada e verificada').first()).toBeVisible();
  await expect(item.getByRole('link',{name:'Abrir a tarefa de revisão'})).toBeVisible();
  await expect(item.getByText('Resultado da missão')).toBeVisible();
  await expect(item.getByText('Benefício atribuível à missão')).toBeVisible();
  const back=item.getByTestId('mission-investigation-link');
  await expect(back).toHaveAttribute('href',`/finance/investigations.html?entidade=${ENT}&investigacao=${INV}`);
  await expect(back).toHaveText('Abrir a investigação de origem');
  // A origem abre ao lado da missão; de lá, a investigação completa.
  await back.click();
  await page.getByRole('dialog').getByRole('link',{name:/(Continuar|Abrir) investigação/}).click();
  await expect(page.getByRole('heading',{level:1,name:'Investigações econômicas'})).toBeVisible();
  // A investigação exata, com as missões que ela originou (proveniência persistida), cada uma levando à sua missão.
  await expect(page.getByRole('heading',{name:'Serviço da dívida sob alta do CDI'})).toBeVisible();
  await page.getByRole('tab',{name:/^Missões/}).click();
  const linked=page.getByTestId('investigation-mission');
  await expect(linked).toHaveCount(2);
  await expect(linked.nth(0)).toContainText('Concluída: tarefa criada e verificada');
  await expect(linked.nth(0)).toContainText('A partir da etapa 2.');
  await expect(linked.nth(1).getByRole('link',{name:'Revisar a exposição ao CDI'})).toHaveAttribute('href',`/finance/missions.html?entidade=${ENT}&missao=${PENDING}`);
  await expect(page.getByText('Propor não aprova nada. A aprovação é humana, na missão')).toBeVisible();
  const text=await page.locator('#main').innerText();
  expect(text).not.toMatch(UUID);
});

test('link para missão fora da entidade ou inexistente não abre nada e não diz qual dos dois',async({page})=>{
  await setup(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT2}&missao=${DONE}`);
  await expect(page.getByTestId('mission-link-unavailable')).toBeHidden();
  await expect(page.getByText('Nenhuma missão registrada')).toBeVisible();
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&missao=00000000-0000-4000-8000-0000000000ff`);
  await expect(page.getByTestId('mission-link-unavailable')).toHaveText('A missão do link não está entre as missões recentes desta entidade disponíveis para a sua conta.');
  await page.goto(`/finance/economic-impact.html?entidade=00000000-0000-4000-8000-0000000000ee&missao=${DONE}`);
  await expect(page.getByRole('heading',{name:'Missões desta entidade'})).toBeVisible();
  await expect(page.locator('details[open]')).toHaveCount(0);
  await expect(page.getByTestId('mission-link-unavailable')).toHaveCount(0);
});

test('link de investigação de outra entidade ou inexistente não abre a investigação',async({page})=>{
  await setup(page);
  // Investigação existente, mas de outra entidade que a do link.
  await page.goto(`/finance/economic-center.html?entidade=${ENT}&investigacao=${INV_OTHER}`);
  await expect(page.getByTestId('investigation-link-unavailable')).toHaveText('A investigação do link não está disponível para esta entidade na sua conta.');
  await expect(page.getByRole('heading',{name:'Custos da controlada'})).toHaveCount(0);
  // Inexistente: o mesmo aviso, sem dizer se existe.
  await page.goto(`/finance/economic-center.html?entidade=${ENT}&investigacao=00000000-0000-4000-8000-0000000000fe`);
  await expect(page.getByTestId('investigation-link-unavailable')).toBeVisible();
  // Identificador inválido: nem consulta; só a lista.
  await page.goto(`/finance/economic-center.html?entidade=${ENT}&investigacao=abc`);
  await expect(page.getByRole('button',{name:'Investigações salvas'})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByTestId('investigation-link-unavailable')).toHaveCount(0);
});

test('tarefa criada pela missão volta à missão, na entidade da própria tarefa',async({page})=>{
  await setup(page);
  await page.goto('/finance/tasks.html');
  await expect(page.getByText('Tarefa sem entidade')).toBeVisible();
  const links=page.getByTestId('task-mission-link');
  // Só a tarefa com entidade e missão válidas ganha o link; sem entidade, não há link inventado.
  await expect(links).toHaveCount(1);
  await expect(links).toHaveAttribute('href',`/finance/missions.html?entidade=${ENT}&missao=${DONE}`);
  await links.click();
  await page.getByRole('dialog').getByRole('link',{name:'Abrir missão'}).click();
  await expect(page.locator('details[data-mission-origin="investigation"]')).toHaveAttribute('open','open');
});

test('sem modelo de IA, o que é determinístico não passa pela IA: fato abre investigação salva e decisão abre a missão',async({page})=>{
  const calls=[];
  await setup(page,calls);
  await page.goto('/finance/economic-center.html');
  await expect(page.getByText('Nenhum modelo de IA está habilitado neste ambiente.')).toBeVisible();
  await page.getByRole('button',{name:'Investigar: Principal pago × cronograma declarado (6 meses)'}).click();
  await expect(page.getByRole('button',{name:'Investigações salvas'})).toHaveAttribute('aria-pressed','true');
  await expect.poll(()=>calls.filter(c=>c.path==='economic-investigations/create').length).toBe(1);
  const created=JSON.parse(calls.find(c=>c.path==='economic-investigations/create').body);
  expect(created.objective_kind).toBe('costs');
  expect(created.legal_entity_id).toBe(ENT);
  await page.goto('/finance/economic-center.html');
  // O contexto da decisão abre ao lado, lido do servidor; a decisão em si continua na missão.
  await page.getByRole('button',{name:'Revisar a dívida da controlada',exact:true}).click();
  const panel=page.getByRole('dialog');
  await expect(panel.getByText('Limite de materialidade da empresa: R$ 50.000,00 (Política de tesouraria).')).toBeVisible();
  await expect(panel.getByText('Só criar a tarefa interna “Revisar dívida DI”. Nenhum pagamento, contratação ou envio a terceiros.')).toBeVisible();
  await panel.getByRole('link',{name:/^Decidir/}).click();
  await expect(page).toHaveURL(`/finance/missions.html?entidade=${ENT2}&missao=${OTHER}`);
  expect(calls.some(c=>c.path.startsWith('economic-agent/ask'))).toBe(false);
});

test('Central como centro de comando: fila e acompanhamento antes do agente, sem IA, com links para Investigações e Missões',async({page})=>{
  const calls=[];
  await setup(page,calls);
  // Rota registrada depois tem precedência: a lista desta entidade traz uma investigação; o resto segue o setup.
  await page.route('**/api/finance/economic-investigations?*',async route=>{
    const url=new URL(route.request().url());
    if(url.searchParams.has('investigation_id'))return route.fallback();
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,objective_kinds:[],investigations:[
      {id:INV,legal_entity_id:url.searchParams.get('legal_entity_id'),objective_kind:'debt_service',title:'Serviço da dívida sob alta do CDI',state:'open',as_of:'2026-12-14',updated_at:'2026-12-15T10:00:00Z',origin_event_id:null}]})});
  });
  await page.goto('/finance/economic-center.html');
  const main=page.locator('#main');
  await expect(decisions(page)).toHaveCount(2);
  // Ordem: a fila, o acompanhamento e só então o agente.
  const headings=await main.getByRole('heading',{level:2}).allInnerTexts();
  const order=['Para resolver','Acompanhar','Agente econômico'].map(t=>headings.indexOf(t));
  expect(order.every(i=>i>=0),JSON.stringify(headings)).toBe(true);
  expect([...order].sort((a,b)=>a-b)).toEqual(order);
  // Sem modelo de IA os blocos continuam completos; nenhum pedido ao agente para montá-los.
  await expect(page.getByText('Nenhum modelo de IA está habilitado neste ambiente.')).toBeVisible();
  expect(calls.some(c=>c.path.startsWith('economic-agent/ask'))).toBe(false);
  await follow(page,/^Mudanças do CDI/);
  const situation=main.getByRole('tabpanel',{name:/^Mudanças do CDI/});
  await expect(situation.getByText('Nenhum evento material registrado.')).toBeVisible();
  await expect(situation.getByRole('link',{name:'Simular um cenário'})).toHaveAttribute('href',`/finance/economic-impact.html?entidade=${ENT}`);
  await follow(page,/^Resultados/);
  await expect(main.getByRole('link',{name:'Abrir Missões'})).toHaveAttribute('href',`/finance/missions.html?entidade=${ENT}`);
  await follow(page,/^Investigações/);
  const investigations=main.getByRole('tabpanel',{name:/^Investigações/});
  await expect(investigations.getByRole('link',{name:'Serviço da dívida sob alta do CDI'})).toHaveAttribute('href',`/finance/investigations.html?entidade=${ENT}&investigacao=${INV}`);
  await expect(investigations.getByRole('link',{name:'Ver todas'})).toHaveAttribute('href',`/finance/investigations.html?entidade=${ENT}`);
  await expect(decisions(page).getByRole('link',{name:'Decidir: Revisar a exposição ao CDI'})).toHaveAttribute('href',`/finance/missions.html?entidade=${ENT}&missao=${PENDING}`);
  // A investigação aberta pelo bloco é a mesma, na área Investigações.
  await investigations.getByRole('link',{name:'Serviço da dívida sob alta do CDI'}).click();
  await page.getByRole('dialog').getByRole('link',{name:/(Continuar|Abrir) investigação/}).click();
  await expect(page.getByRole('heading',{level:1,name:'Investigações econômicas'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Serviço da dívida sob alta do CDI'})).toBeVisible();
  const text=await page.locator('#main').innerText();
  expect(text).not.toMatch(UUID);expect(text).not.toMatch(ISO_TIMESTAMP);
});

test('Central: leitura de investigações que falha diz que falhou, sem afirmar que não há investigações',async({page})=>{
  await setup(page);
  await page.route('**/api/finance/economic-investigations?*',route=>new URL(route.request().url()).searchParams.has('investigation_id')?route.fallback():route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"error":"Fonte indisponível."}'}));
  await page.goto('/finance/economic-center.html');
  // A falha aparece na própria fila, e não só na aba.
  await expect(page.getByTestId('center-unread')).toContainText('investigações');
  await follow(page,/^Investigações/);
  const investigations=page.getByRole('tabpanel',{name:/^Investigações/});
  await expect(investigations.getByText('Não foi possível consultar as investigações desta entidade. Isso não indica que não existam.')).toBeVisible();
  await expect(investigations.getByText('Nenhuma investigação registrada')).toHaveCount(0);
  await expect(decisions(page)).toHaveCount(2);
});

test('Central: primeiros passos comprovados pelo servidor, com o próximo levando ao Twin, e somem quando tudo está feito',async({page})=>{
  await setup(page);
  let calculable=0;
  await page.route('**/api/finance/economic-twin/di-exposures?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,
    exposures:[{classification:calculable?'calculable_di_252':'candidate_incomplete'}],summary:{di_rows:1,counts:{calculable_di_252:calculable}}})}));
  let investigations=[];
  await page.route('**/api/finance/economic-investigations?*',route=>new URL(route.request().url()).searchParams.has('investigation_id')?route.fallback()
    :route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,objective_kinds:[],investigations})}));
  await page.goto('/finance/economic-center.html');
  const steps=page.getByTestId('center-first-step');
  await expect(steps).toHaveCount(4);
  // Uma linha diz quanto falta e qual é o próximo; a lista abre a pedido.
  const first=page.locator('.eco-first');
  await expect(first.locator('summary')).toContainText('2 de 4 passos comprovados');
  await expect(first.locator('summary')).toContainText('Próximo: Complete termos e saldo de uma operação em CDI.');
  await first.locator('summary').click();
  await expect(steps.nth(0)).toHaveAttribute('data-state','done');
  await expect(steps.nth(1)).toHaveAttribute('data-state','todo');
  await expect(steps.nth(1).getByRole('link',{name:'Complete termos e saldo de uma operação em CDI'})).toHaveAttribute('href',`/finance/twin.html?entidade=${ENT}#cdi`);
  await expect(steps.nth(2)).toHaveAttribute('data-state','done');
  await expect(steps.nth(3)).toHaveAttribute('data-step','investigation');
  await expect(steps.nth(3)).toHaveAttribute('data-state','todo');
  // Os passos vêm antes dos demais blocos.
  expect(await first.evaluate((node)=>Boolean(node.compareDocumentPosition(document.querySelector('.eco-queue'))&Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  // Com tudo comprovado, o bloco não aparece.
  calculable=1;investigations=[{id:INV,title:'Serviço da dívida sob alta do CDI',state:'open',as_of:'2026-12-14',updated_at:'2026-12-15T10:00:00Z'}];
  await page.reload();
  await expect(decisions(page)).toHaveCount(2);
  await expect(page.getByTestId('center-first-step')).toHaveCount(0);
});

test('Central: leitura do Twin que falha deixa os passos "não verificado", sem marcar nada como feito',async({page})=>{
  await setup(page);
  await page.route('**/api/finance/economic-twin/di-exposures?*',route=>route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"error":"Fonte indisponível."}'}));
  await page.goto('/finance/economic-center.html');
  const steps=page.getByTestId('center-first-step');
  await expect(steps.first()).toHaveAttribute('data-state','unknown');
  await expect(page.locator('.eco-first')).toContainText('não puderam ser verificados agora');
  await expect(steps.filter({has:page.locator('[data-state="done"]')})).toHaveCount(0);
});
