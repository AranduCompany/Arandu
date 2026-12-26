import {test,expect} from '@playwright/test';
import {mkdirSync} from 'node:fs';
import {missionOutcome} from '../../lib/finance/economic-mission-outcome.mjs';
import {planDivergenceMission} from '../../lib/finance/economic-divergence-mission.mjs';
import {compareDivergenceFollowUp,followUpReview,followUpChanges} from '../../lib/finance/economic-divergence-followup.mjs';
import {reevaluationSchedule} from '../../lib/finance/economic-mission-reevaluation.mjs';

// Missão de revisão de divergências de pagamento (ARA-52) pela interface: aprovação da versão exibida →
// execução da tarefa interna → resultado verificado, sem texto de CDI e sem benefício econômico.
// A API é simulada com estado (mock rotulado, dados sintéticos); regras reais de papel, segregação, origem,
// lease e verificação estão provadas contra PostgreSQL e PostgREST reais em scripts/test-economic-investigations-api.mjs.

const ORG='00000000-0000-4000-8000-000000000001';
const ENT='00000000-0000-4000-8000-0000000000e1';
const MISSION='00000000-0000-4000-8000-0000000000a9';
const INV='00000000-0000-4000-8000-0000000000d1';
const TASK='00000000-0000-4000-8000-0000000000b9';
const ME='00000000-0000-4000-8000-0000000000c1';
const ANALYST='00000000-0000-4000-8000-0000000000c2';
const UUID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const ISO_TIMESTAMP=/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const SHOTS=process.env.DIVERGENCE_SHOTS_DIR;

const result={methodology:'payment-divergence-v1',as_of:'2026-06-30',truncated:false,evidence_hash:'e'.repeat(64),
  counts:{confirmed_difference:2,explainable_difference:1,insufficient_data:0},
  items:[{category:'confirmed_difference',currency:'BRL',difference:'1500.00'},{category:'confirmed_difference',currency:'BRL',difference:'-200.00'},{category:'explainable_difference',currency:'BRL',difference:'10.00'}]};
const planned=planDivergenceMission({result,coverage:'recorded_payments_vs_declared_schedule',organizationId:ORG,entityId:ENT,asOf:'2026-06-30',thresholdAmount:'1000.00',thresholdSource:'Política de tesouraria'});
if(!planned.ok)throw new Error('plano sintético inválido');
const plan=planned.plan;

// Releitura sintética no mesmo corte: `followUp` troca o cenário (registros iguais, ampliada, impossível).
const original=({portfolio_hash:'9'.repeat(64),months:12,matched_months:3,not_yet_due_months:1,evidence_hash:'e'.repeat(64),...result,items:[{operation:'Equipamentos (sintético)',currency:'BRL',month:'2026-03',category:'confirmed_difference',difference:'1500.00'}],counts:{confirmed_difference:1,explainable_difference:0,insufficient_data:0}});
const reread=(items,hash='e')=>({...original,evidence_hash:hash.repeat(64),items,counts:{confirmed_difference:items.length,explainable_difference:0,insufficient_data:0},matched_months:3+(1-items.length)});
const COVERAGE='recorded_payments_vs_declared_schedule';
const scenarios={
  same:()=>compareDivergenceFollowUp({original,current:reread(original.items),originalCoverage:COVERAGE,currentCoverage:COVERAGE}),
  enlarged:()=>compareDivergenceFollowUp({original,current:reread([{...original.items[0],difference:'1800.00'}],'f'),originalCoverage:COVERAGE,currentCoverage:COVERAGE}),
  gone:()=>compareDivergenceFollowUp({original,current:reread([],'f'),originalCoverage:COVERAGE,currentCoverage:COVERAGE}),
  // Correção lançada em 10/12, depois do corte de 30/06: a releitura usa os registros de hoje e conta à parte o pagamento posterior.
  corrected:()=>compareDivergenceFollowUp({original,current:reread([],'f'),originalCoverage:COVERAGE,currentCoverage:COVERAGE,knowledge:'observation_date',paidAfterCutoff:1}),
  impossible:()=>compareDivergenceFollowUp({original,current:{...reread(original.items),truncated:true},originalCoverage:COVERAGE,currentCoverage:COVERAGE})
};
const RECORDS_CHANGED={corrected:'2026-12-10T09:00:00Z'};
async function setup(page,scenario='same'){
  const calls=[];const events=[];const observations=[];
  calls.setScenario=(next)=>{scenario=next;};
  let mission={id:MISSION,organization_id:ORG,legal_entity_id:ENT,kind:'payment_divergence_review',state:'proposed',version:1,objective:plan.objective,
    origin:{event:'payment_divergence',investigation:{id:INV,version:3,step_seq:2,tool:'get_payment_divergences',reproduced:true,title:'Divergências de pagamento (sintético)',as_of:'2026-06-30',premises_version:1}},
    plan,plan_hash:'a'.repeat(64),as_of:'2026-06-30',proposed_by:ANALYST,proposed_at:'2026-06-30T10:00:00Z',task_id:null,evidence:null,closed_reason:null};
  const at=(n)=>`2026-06-30T1${n}:00:00Z`;
  const push=(type,actor)=>events.push({id:String(events.length),event_type:type,actor_id:actor,metadata:{},happened_at:at(events.length)});
  push('mission_proposed',ANALYST);
  await page.route('**/api/finance/**',async route=>{
    const request=route.request();const url=new URL(request.url());
    const path=url.pathname.replace('/api/finance/','');
    const body=request.method()==='POST'?request.postDataJSON():null;
    let data={rows:[]};
    if(path==='organizations')data={rows:[{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'}]};
    if(path==='overview')data={organization:{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'},providers:[],contracts:[],rfqs:[],tasks:[]};
    if(path==='members')data={rows:[{user_id:ME,role:'finance_manager',display_name:'Gestora Teste'},{user_id:ANALYST,role:'analyst',display_name:'Analista Teste'}],viewer_id:ME};
    if(path==='entities')data={rows:[{id:ENT,name:'Entidade Teste 1',legal_name:'Entidade Teste 1 Ltda',status:'active'}],scope:'group',can_admin:true,base_currency:'BRL'};
    if(path==='economic-missions'&&request.method()==='GET'){
      data=url.searchParams.has('mission_id')?{mission,events,task:mission.task_id?{id:TASK,title:plan.action.task_title,status:'open'}:null,
        outcome:missionOutcome({mission,task:mission.task_id?{status:'open'}:null,notes:0,payments:null,today:'2026-12-15',...(mission.task_id?{followUp:scenarios[scenario]()}:{})}),followups:[...observations].reverse(),
        reevaluation:reevaluationSchedule({mission,today:'2026-12-15',observations:[...observations].reverse(),recordsChangedAt:RECORDS_CHANGED[scenario]??null,taskStatus:mission.task_id?'open':null})}
        :url.searchParams.get('queue')==='decisions'?{rows:mission.state==='proposed'?[mission]:[]}:{rows:[mission]};
    }
    if(path==='economic-missions/decide'){calls.push({path,body});mission={...mission,state:'approved',version:2,decided_by:ME,decided_at:at(1),approval_expires_at:new Date(Date.now()+4*3600000).toISOString(),approved_plan_hash:mission.plan_hash};push('mission_approved',ME);data={mission};}
    if(path==='economic-missions/execute'){calls.push({path,body});push('mission_execution_claimed',ME);push('mission_effect_recorded',ME);push('mission_completed',ME);
      mission={...mission,state:'completed',version:5,task_id:TASK,closed_reason:'effect_verified',closed_at:at(2),evidence:{task_id:TASK,task_created_at:at(2),verified_at:at(2)}};data={reconciled:false,task:{id:TASK},mission};}
    if(path==='economic-missions/record-followup'){calls.push({path,body});
      const followUp=scenarios[scenario]();const previous=observations.at(-1);
      const deduped=Boolean(previous&&JSON.stringify(previous.comparison)===JSON.stringify(followUp));
      if(!deduped)observations.push({id:`o${observations.length+1}`,seq:observations.length+1,observed_at:at(5),recorded_by:ME,comparison:followUp,review_status:followUpReview(followUp,{taskDone:false}).status,changes:followUpChanges(previous?.comparison??null,followUp)});
      data={deduped,seq:observations.length,followups:[...observations].reverse()};}
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,...data})});
  });
  return calls;
}

test('divergência: aprovar a versão exibida, executar a tarefa interna e ler o resultado sem benefício econômico',async({page})=>{
  if(SHOTS)mkdirSync(SHOTS,{recursive:true});
  const shot=async(name)=>{if(SHOTS)await page.screenshot({path:`${SHOTS}/${name}.png`,fullPage:true});};
  const calls=await setup(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&missao=${MISSION}`);
  const main=page.locator('#main');
  const item=main.locator('details.mission-item').first();
  await expect(item.locator('> summary').getByText('Aguardando aprovação')).toBeVisible();
  if(!(await item.evaluate((el)=>el.open)))await item.locator('> summary').click();
  const trail=item.getByTestId('resolution-trail');
  await expect(trail.locator('[data-step="impact"]')).toHaveAttribute('data-state','partial');
  await expect(trail.locator('[data-step="impact"]')).toContainText('Diferença conferida nos registros, sem estimativa de impacto.');
  await expect(trail.locator('[data-step="decision"]')).toHaveAttribute('aria-current','step');
  await expect(item).toContainText('Diferenças confirmadas');
  await expect(item).toContainText('Diferenças acima do limite');
  await expect(item).toContainText('A diferença não comprova cobrança indevida, fraude ou inadimplência.');
  await expect(item).toContainText('divergências entre pagamentos registrados e cronograma declarado');
  await expect(item).not.toContainText('Problema não informado');
  await expect(item).not.toContainText('CDI de referência');
  await expect(item).not.toContainText('impacto de choque');
  await expect(item).not.toContainText('Cobertura da etapa');
  await shot('1-proposta-aguardando-aprovacao');

  await item.getByRole('button',{name:'Aprovar esta versão'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Aprovar'}).click();
  const approved=main.locator('details.mission-item').first();
  await expect(approved.locator('> summary').getByText('Aprovada, aguardando execução')).toBeVisible();
  expect(calls[0].body).toMatchObject({mission_id:MISSION,version:1,plan_hash:'a'.repeat(64),decision:'approve'});
  await approved.getByRole('button',{name:'Executar ação aprovada'}).click();
  const done=main.locator('details.mission-item').first();
  await expect(done.locator('> summary').getByText('Concluída: tarefa criada e verificada')).toBeVisible();
  const outcome=done.getByRole('region',{name:'Resultado da missão'});
  await expect(outcome).toContainText('Resultado econômico não apurado.');
  await expect(outcome).toContainText('Benefício atribuível à missão');
  await expect(done).toContainText('ainda não possui metodologia de medição');
  await expect(done).not.toContainText('juros pagos registrados nas operações CDI');
  await shot('2-concluida-sem-beneficio-economico');

  const text=await main.innerText();
  expect(text).not.toMatch(UUID);
  expect(text).not.toMatch(ISO_TIMESTAMP);
  expect(text).not.toMatch(/fraude comprovada|economia de R\$/i);
});

async function completed(page,scenario){
  await setup(page,scenario);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&missao=${MISSION}`);
  const main=page.locator('#main');
  const item=main.locator('details.mission-item').first();
  await item.getByRole('button',{name:'Aprovar esta versão'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Aprovar'}).click();
  await main.locator('details.mission-item').first().getByRole('button',{name:'Executar ação aprovada'}).click();
  const done=main.locator('details.mission-item').first();
  await expect(done.locator('> summary').getByText('Concluída: tarefa criada e verificada')).toBeVisible();
  return {main,done,section:done.getByRole('region',{name:'Acompanhamento das divergências'})};
}

test('acompanhamento: registros iguais mostram divergência persistente e o limite de resolução e benefício',async({page})=>{
  const {done,section}=await completed(page,'same');
  await expect(section).toContainText('Iguais aos da investigação');
  await expect(section).toContainText('Divergência persistente');
  await expect(section).toContainText('Deixar de ser observada não prova que a causa foi resolvida');
  await expect(section).toContainText('não comprova benefício financeiro nem economia');
  await expect(section).toHaveAttribute('data-followup','ok');
  await expect(done.getByRole('region',{name:'Resultado da missão'})).toContainText('Reavaliação econômica');
  expect(await section.innerText()).not.toMatch(UUID);
});

test('acompanhamento: divergência ampliada sugere nova investigação com link para a investigação de origem',async({page})=>{
  const {section}=await completed(page,'enlarged');
  await expect(section).toHaveAttribute('data-followup','new-investigation');
  await expect(section).toContainText('Divergência ampliada');
  await expect(section).toContainText('Sugerida: há divergência nova, ampliada ou com sinal alterado');
  await expect(section.getByTestId('followup-investigation-link')).toContainText('nova leitura');
  await expect(section.getByTestId('followup-investigation-link')).toHaveAttribute('href',new RegExp(`investigacao=${INV}`));
  if(SHOTS)await page.screenshot({path:`${SHOTS}/3-acompanhamento-nova-investigacao.png`,fullPage:true});
});

test('acompanhamento: diferença não mais observada não é apresentada como resolvida nem como economia',async({page})=>{
  const {section}=await completed(page,'gone');
  await expect(section).toContainText('Não mais observada em leitura comparável (não prova resolução da causa)');
  await expect(section).not.toContainText(/resolvid[ao] com sucesso|economia de R\$/i);
});

test('acompanhamento: comparação impossível não afirma nada',async({page})=>{
  const {section}=await completed(page,'impossible');
  await expect(section).toHaveAttribute('data-followup','impossible');
  await expect(section).toContainText('Comparação impossível');
  await expect(section).toContainText('Nada é afirmado sobre a divergência');
});

test('memória: consulta não grava; registrar é explícito, deduplica a leitura igual e mostra as mudanças entre observações',async({page})=>{
  const calls=await setup(page,'same');
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&missao=${MISSION}`);
  const main=page.locator('#main');
  const item=main.locator('details.mission-item').first();
  await item.getByRole('button',{name:'Aprovar esta versão'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Aprovar'}).click();
  await main.locator('details.mission-item').first().getByRole('button',{name:'Executar ação aprovada'}).click();
  const section=()=>main.locator('details.mission-item').first().getByRole('region',{name:'Acompanhamento das divergências'});
  await expect(section()).toContainText('Esta releitura é uma consulta temporária');
  await expect(section()).toContainText('Nenhuma observação registrada ainda');
  expect(calls.filter(c=>c.path==='economic-missions/record-followup')).toHaveLength(0);
  // Registrar a leitura redesenha a missão: o texto que a pessoa já escrevia na revisão continua lá.
  const note=()=>main.locator('details.mission-item').first().getByLabel('Registro da revisão');
  await note().fill('Conferi o comprovante de novembro');
  await section().getByTestId('followup-record').click();
  await expect(section().getByTestId('followup-history')).toContainText('Observação 1');
  await expect(note()).toHaveValue('Conferi o comprovante de novembro');
  await expect(section().getByTestId('followup-history')).toContainText('Primeira observação');
  await section().getByTestId('followup-record').click();
  await expect(page.getByText('nada novo foi gravado')).toBeVisible();
  await expect(section().getByTestId('followup-history').locator('> li')).toHaveCount(1);
  calls.setScenario('enlarged');
  await page.reload();
  await section().getByTestId('followup-record').click();
  const history=section().getByTestId('followup-history');
  await expect(history.locator('> li')).toHaveCount(2);
  await expect(history.locator('> li').first()).toContainText('Observação 2');
  await expect(history.locator('> li').first()).toContainText('Divergência persistente → Divergência ampliada');
  await expect(history.locator('> li').first()).toContainText('Registros de pagamentos e cronograma: iguais aos da investigação → alterados');
  expect(await section().innerText()).not.toMatch(UUID);
  expect(await section().innerText()).not.toMatch(ISO_TIMESTAMP);
  expect(calls.filter(c=>c.path==='economic-missions/record-followup')).toHaveLength(3);
  if(SHOTS)await page.screenshot({path:`${SHOTS}/4-memoria-longitudinal.png`,fullPage:true});
});

// Agenda de reavaliação (mission-reevaluation-v1): a resposta traz só marcos e datas; a tela diz qual marco está devido
// desde a conclusão da revisão, sem número econômico, sem gravar e sem mudar o resultado acima.
test('agenda: marco vencido sem observação aparece como reavaliação devida, sem valor e sem gravar',async({page})=>{
  const calls=await setup(page,'same');
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&missao=${MISSION}`);
  const main=page.locator('#main');
  await main.locator('details.mission-item').first().getByRole('button',{name:'Aprovar esta versão'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Aprovar'}).click();
  await main.locator('details.mission-item').first().getByRole('button',{name:'Executar ação aprovada'}).click();
  const outcome=main.locator('details.mission-item').first().getByRole('region',{name:'Resultado da missão'});
  await expect(outcome).toContainText('Agenda de reavaliação');
  await expect(outcome).toContainText('Reavaliação devida: marco de 90 dias da conclusão da revisão em 28/09/2026, sem observação registrada desde então. Registrar a observação não muda as anteriores.');
  expect(calls.filter(c=>c.path==='economic-missions/record-followup')).toHaveLength(0);
});

// Evidência nova: a correção feita depois do corte torna a reavaliação devida, abre o andamento da missão e leva à releitura.
// Registrar encerra o aviso; o limite entre "não mais observada" e "resolvida" continua dito.
test('evidência nova: correção posterior ao corte abre a missão, leva à releitura e some depois do registro',async({page})=>{
  const calls=await setup(page,'corrected');
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&missao=${MISSION}`);
  const item=()=>page.locator('#main details.mission-item').first();
  await item().getByRole('button',{name:'Aprovar esta versão'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Aprovar'}).click();
  await item().getByRole('button',{name:'Executar ação aprovada'}).click();
  const trail=item().getByTestId('resolution-trail').getByRole('status');
  await expect(trail).toContainText('Reavaliação devida');
  await expect(trail).toContainText('Registros destas competências mudaram em 10/12/2026');
  await expect(trail).toContainText('A revisão da equipe continua aberta.');
  await trail.getByRole('button',{name:'Conferir a releitura'}).click();
  const followup=item().getByRole('region',{name:'Acompanhamento das divergências'});
  await expect(followup).toBeFocused();
  await expect(followup).toBeInViewport();
  await expect(followup).toContainText('mesmo os lançados ou corrigidos depois da investigação');
  await expect(followup).toContainText('Pagamentos feitos depois do corte');
  await expect(followup).toContainText('não prova que a causa foi resolvida');
  expect(calls.filter(c=>c.path==='economic-missions/record-followup')).toHaveLength(0);
  await followup.getByTestId('followup-record').click();
  await expect(item().getByTestId('followup-history')).toContainText('Primeira observação');
  await expect(item().getByTestId('followup-history')).not.toContainText('só com registros feitos até o corte');
  expect(calls.filter(c=>c.path==='economic-missions/record-followup')).toHaveLength(1);
});
