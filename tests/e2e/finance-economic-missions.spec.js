import {test,expect} from '@playwright/test';
import {missionOutcome} from '../../lib/finance/economic-mission-outcome.mjs';
import {missionEstimateCheck} from '../../lib/finance/mission-estimate-check.mjs';

// Missão econômica supervisionada (ARA-43) pela interface: leitura calculada → proposta com
// limite de materialidade → aprovação da versão exibida → execução → resultado verificado e
// histórico. A API aqui é simulada com estado (mock rotulado); as regras reais de papel,
// segregação, versão, lease e verificação são provadas contra PostgreSQL e PostgREST reais em
// scripts/test-economic-missions-api.mjs. Dados sintéticos.

const ORG='00000000-0000-4000-8000-000000000001';
const ENT='00000000-0000-4000-8000-0000000000e1';
const FAC='00000000-0000-4000-8000-0000000000f1';
const MISSION='00000000-0000-4000-8000-0000000000a9';
const TASK='00000000-0000-4000-8000-0000000000b9';
const ME='00000000-0000-4000-8000-0000000000c1';
const ANALYST='00000000-0000-4000-8000-0000000000c2';
const UUID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const ISO_TIMESTAMP=/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

const reading={
  methodology:'economic-impact-read-v1',as_of:'2026-06-30',ok:true,source_status:'consulted',
  baseline:{annual_di_pct:'14.1500',window_business_days:21,window_from:'2026-06-01',window_to:'2026-06-30',collected_at:'2026-06-30T18:20:00Z',source:'Banco Central do Brasil, SGS 12'},
  alternative:{shock_pp:'1.0000',annual_di_pct:'15.1500'},
  coverage:{di_registered_outstanding_brl:'1000000.00',eligible_outstanding_brl:'1000000.00',ratio_bps:10000,di_exposures:1,incomplete_count:0,excluded_count:0,unknown_balance_count:0},
  covenant_stress:null,calculation:{status:'calculated',reason:null},
  exposures:{counts:{eligible:1,incomplete:0,excluded:0},eligible:[{facility_id:FAC,outstanding:'1000000.00',impact:{delta_installments:'60000.00',horizon_months:36}}],incomplete:[],excluded:[]},
  totals:{currency:'BRL',outstanding:'1000000.00',baseline_installments:'1200000.00',alternative_installments:'1260000.00',delta_installments:'60000.00',baseline_interest:'200000.00',alternative_interest:'260000.00',delta_interest:'60000.00',delta_principal:'0.00',horizon_months:36,last_period_end:'2029-06-30'},
  maturities:[],limitations:[]
};

const plan={
  methodology:'economic-mission-plan-v1',kind:'debt_service_review',
  objective:'Revisar a dívida indexada ao CDI diante de aumento material estimado do serviço da dívida.',
  problem:{statement:'Choque declarado de 1 p.p. no CDI altera em R$ 60.000,00 as parcelas estimadas no horizonte.',direction:'increase'},
  facts:{as_of:'2026-06-30',baseline_annual_di_pct:'14.1500',source:'BCB SGS 12 (CDI), capturas conhecidas até o corte',eligible_outstanding_brl:'1000000.00',di_registered_outstanding_brl:'1000000.00',exposures:{eligible:1,incomplete:0,excluded:0}},
  assumptions:['CDI constante no horizonte (taxa de referência observada)','choque paralelo declarado de 1 p.p.'],
  estimates:{delta_installments:'60000.00',delta_interest:'60000.00',horizon_months:36,labels:{realized:null,premise_dependent_estimate:true}},
  inference:'A diferença estimada, em valor absoluto (R$ 60.000,00), alcança o limite de materialidade de R$ 50.000,00 declarado (Política de tesouraria).',
  materiality:{threshold_amount:'50000.00',threshold_source:'Política de tesouraria',estimated_magnitude:'60000.00',material:true},
  confidence:'moderate',missing_information:['impacto de caixa não calculado','covenant não avaliado nesta missão'],
  alternatives:[
    {key:'no_action',benefits:['sem custo operacional imediato'],costs:['exposição estimada permanece sem revisão'],risks:['efeito segue sem dono'],executable:false},
    {key:'internal_review_task',benefits:['revisão com responsável e trilha'],costs:['tempo da equipe'],risks:['a revisão continua humana'],executable:true},
    {key:'refinancing_analysis',benefits:['pode reduzir a sensibilidade'],costs:['custos não estimados'],risks:['sem metodologia de economia'],executable:false}
  ],
  proposal:{alternative:'internal_review_task',rationale:'Única ação reversível e interna.',decision:'pending_human_approval'},
  action:{type:'create_internal_review_task',task_title:'Revisar dívida DI: impacto estimado de R$ 60.000,00 (corte 30/06/2026)'},
  invalidated_if:['a leitura recalculada no servidor muda']
};

async function setup(page,extra=[],estimate=null){
  const calls=[];
  let mission=null;const events=[], comments=[];
  const at=(n)=>`2026-06-30T1${n}:00:00Z`;
  const push=(type,actor)=>events.push({id:String(events.length),event_type:type,actor_id:actor,metadata:{},happened_at:at(events.length)});
  await page.route('**/api/finance/**',async route=>{
    const request=route.request();
    const url=new URL(request.url());
    const path=url.pathname.replace('/api/finance/','');
    const body=request.method()==='POST'?request.postDataJSON():null;
    let data={rows:[]};let status=200;
    if(path==='organizations')data={rows:[{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'}]};
    if(path==='overview')data={organization:{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'},providers:[],contracts:[],rfqs:[],tasks:[]};
    if(path==='members')data={rows:[{user_id:ME,role:'finance_manager',display_name:'Gestora Teste'},{user_id:ANALYST,role:'analyst',display_name:'Analista Teste'}],viewer_id:ME};
    if(path==='entities')data={rows:[{id:ENT,name:'Entidade Teste 1',legal_name:'Entidade Teste 1 Ltda',status:'active'}],scope:'group',can_admin:true,base_currency:'BRL'};
    if(path.startsWith('economic-twin/di-impact'))data=reading;
    if(path==='economic-missions/estimate-check'){const m=[...extra,mission].find(r=>r?.id===url.searchParams.get('mission_id'));({status=200,...data}=estimate?estimate(m):{check:missionEstimateCheck({mission:m,today:'2026-12-15',reading:{state:'steady',value:'14.1500',date:'2026-06-30',readings:0}})});}
    if(path==='comments'&&request.method()==='GET')data={rows:comments};
    if(path==='comments'&&request.method()==='POST'){
      calls.push({path,body});
      comments.push({id:body.client_id,body:body.body,author_name:'Gestora Teste',created_at:at(3)});
      data={id:body.client_id};
    }
    if(path==='economic-missions'&&request.method()==='GET'){
      const queue=[...(url.searchParams.get('queue')==='decisions'?extra:[]),...(mission?[mission]:[])];
      const other=extra.find(m=>m.id===url.searchParams.get('mission_id'));
      data=other?{mission:other,events,task:null,outcome:null}:url.searchParams.has('mission_id')?{mission,events,task:mission?.task_id?{id:TASK,title:plan.action.task_title,status:'open'}:null,outcome:missionOutcome({mission,task:mission?.task_id?{status:'open'}:null,notes:1,payments:null,today:'2026-12-15'})}
        :url.searchParams.get('queue')==='decisions'?{rows:queue.filter(row=>row.state==='proposed')}:{rows:[...extra,...(mission?[mission]:[])].filter(row=>row.legal_entity_id===url.searchParams.get('legal_entity_id'))};
    }
    if(path==='economic-missions/propose'){
      calls.push({path,body,query:Object.fromEntries(url.searchParams)});
      // Simulação: a proposta é registrada como feita pela analista, para a gestora poder aprovar.
      mission={id:MISSION,organization_id:ORG,legal_entity_id:ENT,state:'proposed',version:1,objective:plan.objective,plan,plan_hash:'a'.repeat(64),as_of:'2026-06-30',proposed_by:ANALYST,proposed_at:at(0),task_id:null,evidence:null,closed_reason:null};
      push('mission_proposed',ANALYST);
      status=201;data={created:true,reused:false,mission};
    }
    if(path==='economic-missions/decide'){
      calls.push({path,body});
      mission={...mission,state:'approved',version:2,decided_by:ME,decided_at:at(1),approval_expires_at:new Date(Date.now()+4*3600000).toISOString(),approved_plan_hash:mission.plan_hash};
      push('mission_approved',ME);data={mission};
    }
    if(path==='economic-missions/execute'){
      calls.push({path,body});
      push('mission_execution_claimed',ME);push('mission_effect_recorded',ME);push('mission_completed',ME);
      mission={...mission,state:'completed',version:5,task_id:TASK,closed_reason:'effect_verified',closed_at:at(2),evidence:{task_id:TASK,task_created_at:at(2),verified_at:at(2)}};
      data={reconciled:false,task:{id:TASK},mission};
    }
    await route.fulfill({status,contentType:'application/json',body:JSON.stringify({ok:true,...data})});
  });
  return calls;
}

test('propor, aprovar a versão exibida, executar e ver o resultado verificado e o histórico',async({page})=>{
  const calls=await setup(page);
  await page.goto('/finance/economic-impact.html');
  await expect(page.getByRole('heading',{level:1,name:'Impacto econômico da dívida'})).toBeVisible();
  const main=page.locator('#main');
  await expect(main.getByText('Nenhuma missão registrada')).toBeVisible();
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  await expect(main.getByText('Cálculo feito')).toBeVisible();

  const form=main.getByRole('form',{name:'Propor missão econômica'});
  await form.getByRole('button',{name:'Propor missão'}).click();
  await expect(form.getByRole('alert')).toContainText('Limite: valor em reais');
  expect(calls.length).toBe(0);
  await form.getByLabel('Limite de materialidade (R$)').fill('50.000,00');
  await form.getByLabel('Fonte do limite').fill('Política de tesouraria');
  await form.getByRole('button',{name:'Propor missão'}).click();
  await expect(main.getByText('Missão proposta.')).toBeVisible();
  expect(calls[0].body).toMatchObject({threshold_amount:'50000.00',threshold_source:'Política de tesouraria',shock_pp:'1'});
  expect(calls[0].body.plan).toBeUndefined();
  expect(calls[0].query).toMatchObject({organization_id:ORG,legal_entity_id:ENT});

  const item=main.locator('details.mission-item').first();
  await expect(item.locator('> summary').getByText('Aguardando aprovação')).toBeVisible();
  await expect(item.getByRole('table',{name:'Alternativas consideradas'})).toContainText('Não agir agora');
  await expect(item.getByRole('table',{name:'Alternativas consideradas'})).toContainText('Tarefa interna de revisão da dívida (proposta)');
  await expect(item.getByText('Moderada: cobertura do saldo alta')).toBeVisible();
  await expect(item.getByText('Invalida: a leitura recalculada no servidor muda')).toBeVisible();

  await item.getByRole('button',{name:'Aprovar esta versão'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Aprovar'}).click();
  await expect(main.locator('details.mission-item').first().locator('> summary').getByText('Aprovada, aguardando execução')).toBeVisible();
  expect(calls[1].body).toMatchObject({mission_id:MISSION,version:1,plan_hash:'a'.repeat(64),decision:'approve'});

  await main.locator('details.mission-item').first().getByRole('button',{name:'Executar ação aprovada'}).click();
  const done=main.locator('details.mission-item').first();
  await expect(done.locator('> summary').getByText('Concluída: tarefa criada e verificada')).toBeVisible();
  await expect(done).toContainText('Estado atual da tarefa: Aberta.');
  const result=done.getByRole('region',{name:'Resultado da missão'});
  await expect(result).toContainText('Tarefa ainda aberta.');
  await expect(result).toContainText('1 registro da equipe na tarefa. São declarações; não medem resultado.');
  await expect(result).toContainText('Resultado econômico observado');
  await expect(result).toContainText('Resultado econômico não apurado.');
  await expect(result).toContainText('Benefício atribuível à missão');
  await expect(done.getByText('A tarefa de revisão foi criada e conferida no registro de tarefas.')).toBeVisible();
  // O que falta vem com a ação no próprio aviso; a justificativa da proposta, já decidida, fica recolhida abaixo.
  const now=done.getByTestId('resolution-trail').locator('.trail-now');
  await expect(now).toContainText('Falta a equipe concluir a revisão.');
  await expect(now.getByRole('link',{name:'Abrir a tarefa de revisão'})).toHaveAttribute('href',`/finance/tasks.html#task-${TASK}`);
  await expect(done.getByRole('link',{name:'Abrir a tarefa de revisão'})).toHaveCount(1);
  const why=done.getByTestId('mission-why');
  await expect(why).not.toHaveAttribute('open');
  const top=locator=>locator.evaluate(n=>n.getBoundingClientRect().top);
  expect(await top(done.getByRole('region',{name:'Registros da revisão'}))).toBeLessThan(await top(result));
  expect(await top(result)).toBeLessThan(await top(why));
  await why.locator('> summary').click();await expect(why.getByRole('table',{name:'Alternativas consideradas'})).toBeVisible();
  const notes=done.getByRole('region',{name:'Registros da revisão'});
  await expect(notes).toContainText('Não comprovam resultado financeiro');
  await notes.getByLabel('Registro da revisão').fill('Revisão concluída; documento de suporte: ata interna 42.');
  await notes.getByRole('button',{name:'Registrar na tarefa'}).click();
  await expect(notes).toContainText('ata interna 42');
  expect(calls.at(-1).body).toMatchObject({object_type:'task',object_id:TASK,visibility:'internal',body:'Revisão concluída; documento de suporte: ata interna 42.'});
  await done.getByText('Autorização e registro').click();
  await done.getByRole('button',{name:'Ver histórico de eventos'}).click();
  const history=done.getByRole('list',{name:'Histórico da missão'});
  await expect(history).toContainText('Proposta registrada');
  await expect(history).toContainText('Aprovada');
  await expect(history).toContainText('Resultado verificado e missão concluída');
  await expect(done).toContainText('O plano exibido aqui é o mesmo que foi aprovado.');

  const text=await main.innerText();
  expect(text).not.toMatch(UUID);
  expect(text).not.toMatch(ISO_TIMESTAMP);
  expect(text).toMatch(/não move dinheiro/);
});

// Motor (Frente A): proposta automática por evento material aparece na central de decisões,
// separada da manual, com origem, política, autorizador, prioridade e as sete etapas.
const AUTO='00000000-0000-4000-8000-0000000000aa';
const POLICY_ADMIN='00000000-0000-4000-8000-0000000000c3';
const autoPlan={...plan,
  problem:{statement:'O CDI observado passou de 10,40% para 11,15% a.a. (captura oficial SGS 12). As parcelas estimadas mudam em R$ 12.500,00 no horizonte.',direction:'increase'},
  facts:{...plan.facts,baseline_annual_di_pct:'10.40',observed_annual_di_pct:'11.15',capture:'c'.repeat(64)},
  estimates:{delta_installments:'12500.00',horizon_months:12,labels:{realized:null,premise_dependent_estimate:true}},
  materiality:{threshold_amount:'1000.00',threshold_source:'Política de monitoramento DI autorizada por administrador (limite por exposição)',estimated_magnitude:'12500.00',material:true},
  action:{type:'create_internal_review_task',task_title:'Revisar dívida DI: impacto estimado de R$ 12.500,00 (captura de 02/10/2026)'}};
const automatic={id:AUTO,organization_id:ORG,legal_entity_id:ENT,state:'proposed',version:1,objective:autoPlan.objective,plan:autoPlan,plan_hash:'b'.repeat(64),
  as_of:'2026-10-02',proposed_by:null,proposed_at:'2026-10-02T09:05:00Z',task_id:null,evidence:null,closed_reason:null,origin_kind:'policy',source_event_id:'00000000-0000-4000-8000-0000000000ee',
  policy_authorized_by:POLICY_ADMIN,origin:{kind:'policy',collected_at:'2026-10-02T09:00:00Z',methodologies:['di-monitor-v1','mission-priority-v1','economic-mission-plan-v1'],
    policy:{authorized_by:POLICY_ADMIN,authorized_at:'2026-09-01T12:00:00Z',threshold_cents:100000}},
  priority:{method:'mission-priority-v1',tier:'alta',impact_cents:'1250000',materiality_multiple:'12.50',horizon_months:12,material_exposures:1,exposures:1,coverage_gaps:0}};

test('central de decisões: proposta automática distinta, com política, prioridade e etapas',async({page})=>{
  const calls=await setup(page,[automatic]);
  await page.goto('/finance/missions.html');
  const main=page.locator('#main');
  const queue=main.getByTestId('decision-queue');
  await expect(queue.getByText('Decisões pendentes')).toBeVisible();
  const item=queue.locator('details.mission-item[data-mission-origin="automatic"]');
  // A missão que espera decisão aparece uma vez: a lista da entidade aponta para cima em vez de repetir.
  await expect(main.locator('details.mission-item')).toHaveCount(1);
  await expect(main).toContainText('A única missão desta entidade está acima, em Decisões pendentes.');
  await expect(item.locator('> summary')).toContainText('Você pode decidir');
  await expect(item.locator('> summary').getByText('Proposta automática')).toBeVisible();
  await expect(item.locator('> summary').getByText('Prioridade alta')).toBeVisible();
  await expect(item.locator('> summary')).toContainText('Entidade Teste 1');
  await expect(item).toContainText('Sistema (monitoramento do CDI), sem autor humano');
  await expect(item).toContainText('Política que permitiu a proposta');
  await expect(item).toContainText('Pessoa sem acesso atual');
  await expect(item).toContainText('10,40% → 11,15%');
  await expect(item).toContainText('12,50 vezes');
  const trail=item.getByTestId('resolution-trail');
  await expect(trail.getByRole('list')).toHaveAccessibleName('Passos da resolução: 5 de 8 feitos');
  for(const [step,state] of [['problem','done'],['evidence','done'],['decision','now'],['execution','todo'],['verification','todo']])
    await expect(trail.locator(`[data-step="${step}"]`)).toHaveAttribute('data-state',state);
  await expect(trail.getByRole('heading',{name:'Falta a sua decisão'})).toBeVisible();
  // Sem autor humano, a gestora pode decidir; nada foi chamado até ela agir.
  await expect(item.getByRole('button',{name:'Aprovar esta versão'})).toBeVisible();
  expect(calls.length).toBe(0);
  const text=await main.innerText();
  expect(text).not.toMatch(UUID);
  expect(text).not.toMatch(ISO_TIMESTAMP);
  expect(text).not.toMatch(/\bpolicy\b|\balta\b_|mission-priority/);
});

// Missão nascida de um acontecimento (dólar): o plano é o que o servidor monta em lib/finance/indicator-mission-plan.mjs.
const DOLLAR='00000000-0000-4000-8000-0000000000ab';
const HEADLINE='O dólar subiu de R$ 5,0000 para R$ 5,5000';
const dollarPlan={...plan,
  objective:'Revisar a dívida em dólar diante de aumento material estimado do saldo em reais.',
  problem:{statement:`${HEADLINE}. A diferença estimada é de R$ 50.000,00 no saldo convertido a reais.`,direction:'increase'},
  facts:{as_of:'2026-12-14',indicator:'fx',event_id:'fx:2026-12-11',headline:HEADLINE,before:{value:'5.0000',date:'2026-11-11'},after:{value:'5.5000',date:'2026-12-11'},source:'Banco Central do Brasil, série 1, capturas conhecidas até o corte',
    operations:[{facility_id:FAC,name:'Financiamento de importação',installments_delta:null,balance_delta:'50000.00'}],exposures:{eligible:1,incomplete:1,excluded:0}},
  assumptions:['A cotação de hoje vale para todas as parcelas.'],
  inference:'A diferença estimada no saldo convertido a reais, em valor absoluto (R$ 50.000,00), alcança o limite de materialidade de R$ 10.000,00 declarado (Política de tesouraria).',
  estimates:{delta_installments:null,delta_balance:'50000.00',delta_interest:null,horizon_months:null,measured_in:'balance',labels:{realized:null,premise_dependent_estimate:true}},
  materiality:{threshold_amount:'10000.00',threshold_source:'Política de tesouraria',estimated_magnitude:'50000.00',measured_in:'balance',material:true},
  confidence:'low',action:{type:'create_internal_review_task',task_title:'Revisar dívida em dólar: diferença estimada de R$ 50.000,00 (corte 14/12/2026)'}};
const dollar={id:DOLLAR,organization_id:ORG,legal_entity_id:ENT,state:'proposed',kind:'debt_service_review',version:1,objective:dollarPlan.objective,plan:dollarPlan,plan_hash:'d'.repeat(64),as_of:'2026-12-14',proposed_by:ANALYST,
  proposed_at:'2026-12-14T12:00:00Z',task_id:null,evidence:null,closed_reason:null,origin:{kind:'person',event:'indicator_change',indicator:'fx',event_id:'fx:2026-12-11'}};

test('rejeitar com motivo: se o envio falha, a missão recarrega e o motivo escrito volta na próxima tentativa',async({page})=>{
  await setup(page,[automatic]);
  const sent=[];
  await page.route('**/api/finance/economic-missions/decide',async(route)=>{sent.push(route.request().postDataJSON());
    await route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({ok:false,error:'A missão mudou. Confira e tente de novo.'})});});
  await page.goto('/finance/missions.html');
  const item=page.getByTestId('decision-queue').locator('details.mission-item'),dialog=page.getByRole('dialog',{name:'Rejeitar a missão'});
  await item.getByRole('button',{name:'Rejeitar'}).click();
  await dialog.getByLabel('Motivo (opcional)').fill('Já tratado no comitê de dezembro.');
  await dialog.getByRole('button',{name:'Rejeitar'}).click();
  await expect(page.getByText('A missão mudou. Confira e tente de novo.')).toBeVisible();
  await item.getByRole('button',{name:'Rejeitar'}).click();
  await expect(dialog.getByLabel('Motivo (opcional)')).toHaveValue('Já tratado no comitê de dezembro.');
  // Fechar sem mudar nada não pergunta; o motivo continua guardado.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await item.getByRole('button',{name:'Rejeitar'}).click();
  await dialog.getByRole('button',{name:'Rejeitar'}).click();
  await expect.poll(()=>sent.map((body)=>body.note)).toEqual(['Já tratado no comitê de dezembro.','Já tratado no comitê de dezembro.']);
});

test('missão do dólar: mostra o acontecimento e o valor medido no saldo, sem falar de CDI nem inventar parcela',async({page})=>{
  await setup(page,[dollar]);
  await page.goto('/finance/missions.html');
  const main=page.locator('#main');
  const item=main.getByTestId('decision-queue').locator('details.mission-item');
  await expect(item).toHaveCount(1);
  await expect(item.locator('> summary')).toContainText('impacto estimado R$ 50.000,00 no saldo em reais');
  await expect(item).toContainText(HEADLINE);
  await expect(item).toContainText('Diferença estimada nas parcelas');
  await expect(item).toContainText('Não calculada');
  await item.getByText('Fatos, premissas e inferência').click();
  await expect(item).toContainText('Financiamento de importação');
  await expect(item).toContainText('1 no cálculo, 1 fora do cálculo');
  await expect(item.getByRole('button',{name:'Aprovar esta versão'})).toBeVisible();
  // Só o cartão: o painel de monitoramento do CDI, abaixo, é da página.
  const text=await item.innerText();
  expect(text).not.toMatch(/CDI|R\$\s0,00/);
  expect(text).not.toMatch(UUID); expect(text).not.toMatch(ISO_TIMESTAMP); expect(text).not.toMatch(/\bfx\b|indicator_change/);
  await page.goto('/finance/approvals.html');
  const card=page.locator('#main').getByText(HEADLINE).first();
  await expect(card).toBeVisible();
});

test('estimado e observado: compara a hipótese com o publicado, mostra parcela vencida e nunca fala em economia obtida',async({page})=>{
  const done={...dollar,state:'completed',as_of:'2026-07-01',proposed_at:'2026-07-01T11:00:00Z',decided_at:'2026-07-01T12:00:00Z',plan:{...dollar.plan,facts:{...dollar.plan.facts,as_of:'2026-07-01',before:{value:'5.0000',date:'2026-05-29'},after:{value:'5.5000',date:'2026-06-30'}},estimates:{...dollar.plan.estimates,measured_in:'installments',delta_installments:'50000.00',horizon_months:12}}};
  let failures=1;
  const run=(installments,due)=>({installments,balance:installments,operations:[{facility_id:FAC,name:'Financiamento de importação'}],dues:[{facility_id:FAC,name:'Financiamento de importação',due_on:'2026-08-15',installment:due}]});
  await setup(page,[done],m=>failures-->0?{status:503,error:'indisponível'}:{check:missionEstimateCheck({mission:m,today:'2026-12-15',reading:{state:'steady',value:'5.2500',date:'2026-12-14',readings:96},
    runs:{approved:run('50000.00','165000.00'),published:run('25000.00','157500.00')},payments:[],
    before:new Map([[FAC,{status:'active',outstanding:'100000.00',currency:'USD'}]]),after:new Map([[FAC,{status:'active',outstanding:'70000.00',currency:'USD'}]])})});
  await page.goto('/finance/missions.html');
  const item=page.locator('#main').locator('details.mission-item').first();
  if(!await item.evaluate(node=>node.open))await item.locator('> summary').click();
  const section=item.getByRole('region',{name:'Estimado e observado'});
  await section.getByRole('button',{name:'Tentar novamente'}).click();
  await expect(section).toContainText('Aconteceu em parte');
  await expect(section).toContainText('Dólar de R$ 5,0000 para R$ 5,5000, mudança publicada');
  await expect(section).toContainText('R$ 5,2500 em 14 de dez de 2026, 96 leituras novas');
  await expect(section).toContainText('dá R$ 25.000,00 nas parcelas em 12 meses; a aprovada foi R$ 50.000,00');
  await expect(section.getByRole('row',{name:/Financiamento de importação/})).toContainText('Sem pagamento registrado');
  await expect(section).toContainText('Saldo ou situação diferente do corte');
  await expect(section.getByRole('link',{name:'Ver o que mudou na dívida'})).toHaveAttribute('href',/twin\.html\?.*desde=missao/);
  await expect(section).toContainText('não é resultado da missão nem economia');
  const text=await section.innerText();
  expect(text).not.toMatch(UUID);expect(text).not.toMatch(ISO_TIMESTAMP);expect(text).not.toMatch(/economizou|benefício|savings|undefined|null/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('empresa sem missão: a área diz quais leituras viram proposta, o que cada uma exige e onde começar',async({page})=>{
  await setup(page);
  await page.goto('/finance/missions.html');
  const card=page.locator('#main').locator('.card').filter({has:page.getByRole('heading',{name:'Missões desta entidade'})});
  await expect(card).toContainText('Uma missão começa por uma destas leituras.');
  const origins=card.getByRole('list',{name:'Leituras que originam missão'});
  await expect(origins.getByRole('listitem')).toHaveCount(3);
  await expect(origins.getByRole('link',{name:'Calcular um choque'})).toHaveAttribute('href',/^\/finance\/economic-impact\.html\?entidade=/);
  await expect(origins.getByRole('link',{name:'Seguir um acontecimento'})).toHaveAttribute('href',/^\/finance\/twin\.html\?entidade=[0-9a-f-]+#dependencias$/);
  await expect(origins.getByRole('link',{name:'Investigar os custos'})).toHaveAttribute('href',/^\/finance\/investigations\.html\?entidade=[0-9a-f-]+&iniciar=costs$/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
});
