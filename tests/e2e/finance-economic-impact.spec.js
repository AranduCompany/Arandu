import {test,expect} from '@playwright/test';
import {compareSaved,describeSaved} from '../../lib/finance/saved-scenarios.mjs';
import {combinedSummary} from '../../lib/finance/economic-combined-scenario.mjs';
import { projectDebtAlternatives, projectIpcaAlternatives } from '../../lib/finance/debt-alternatives.mjs';
import { projectFixedAlternatives } from '../../lib/finance/debt-alternatives-fixed.mjs';
import {liquidityPosition} from '../../lib/finance/liquidity-position.mjs';
import { droppedInflow } from '../../lib/finance/liquidity-stress.mjs';
import {fixedRateChannel} from '../../lib/finance/fixed-rate-interest.mjs';
import {liquidityPlan} from '../../lib/finance/liquidity-plan.mjs';
import {structurePlans} from '../../lib/finance/structure-cash.mjs';
import {limitText,structureClause,structureCovenant} from '../../lib/finance/structure-covenant.mjs';
import {monthDues} from '../../lib/finance/liquidity-month-dues.mjs';
import {lineLossPlans} from '../../lib/finance/line-loss.mjs';
import {proposalPlans} from '../../lib/api/domains/finance-proposal-cash.mjs';
import {proposalReplaceChecks,settlementInterestNote,settlementReading} from '../../lib/finance/proposal-plan-checks.mjs';
import {proposalCashflowProblem,proposalCashflowText,proposalTermsText} from '../../lib/finance/proposal-cashflow.mjs';

// Impacto econômico (ARA-44, Onda 1): a tela consome a API real de impacto; aqui a API é simulada.
// Cobre leitura calculada, linha de base indisponível, sem exposição e premissa faltando.
// Dados sintéticos: domínios .example e nomes fictícios.

const ORG='00000000-0000-4000-8000-000000000001';
const ENT='00000000-0000-4000-8000-0000000000e1';
const FAC='00000000-0000-4000-8000-0000000000f1';
const UUID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const ISO_TIMESTAMP=/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

const base={
  methodology:'economic-impact-read-v1',as_of:'2026-06-30',ok:true,source_status:'consulted',
  baseline:{annual_di_pct:'14.1500',window_business_days:21,window_from:'2026-06-01',window_to:'2026-06-30',collected_at:'2026-06-30T18:20:00Z',observed_at:'2026-06-30',source:'Banco Central do Brasil, SGS 12',method:'economic-impact-read-v1',series_id:12,compounded_factor:'1.0120'},
  alternative:{shock_pp:'1.0000',annual_di_pct:'15.1500'},
  coverage:{di_registered_outstanding_brl:'1000000.00',eligible_outstanding_brl:'1000000.00',ratio_bps:10000,di_exposures:1,incomplete_count:0,excluded_count:0,unknown_balance_count:0},
  covenant_stress:null,
  boundary:'Estimativa dependente de premissas declaradas.'
};

const calculated={
  ...base,
  calculation:{status:'calculated',reason:null},
  exposures:{counts:{eligible:1,incomplete:0,excluded:0},eligible:[{facility_id:FAC,contract_id:FAC,contract_version:2,outstanding:'1000000.00',impact:{baseline_installments:'1200000.00',alternative_installments:'1210000.00',delta_installments:'10000.00',delta_interest:'9000.00',delta_principal:'1000.00',horizon_months:36,premises_source:'Contrato, cláusula 4.1'}}],incomplete:[],excluded:[]},
  totals:{currency:'BRL',outstanding:'1000000.00',baseline_installments:'1200000.00',alternative_installments:'1210000.00',delta_installments:'10000.00',baseline_interest:'200000.00',alternative_interest:'209000.00',delta_interest:'9000.00',delta_principal:'1000.00',horizon_months:36,last_period_end:'2029-06-30'},
  maturities:[{period_end:'2026-12-31',baseline_installment:'100000.00',alternative_installment:'101000.00',delta_installment:'1000.00',exposures:1,baseline_interest:'10000.00',alternative_interest:'10900.00'}],
  provenance:[{facility_id:FAC,contract_id:FAC,contract_version:2,balance_as_of:'2026-06-30',balance_recorded_at:'2026-06-30T10:00:00Z',premises_source:'Contrato, cláusula 4.1'}],
  limitations:[]
};

const baselineUnavailable={
  ...base,baseline:null,alternative:null,totals:null,maturities:null,
  calculation:{status:'baseline_unavailable',reason:'baseline_capture_incomplete',detail:null},
  exposures:{counts:{eligible:0,incomplete:0,excluded:0},eligible:[],incomplete:[],excluded:[]},
  coverage:{di_registered_outstanding_brl:'1000000.00',eligible_outstanding_brl:null,ratio_bps:null,di_exposures:1,incomplete_count:0,excluded_count:0,unknown_balance_count:0}
};

const noExposure={
  ...base,baseline:base.baseline,
  calculation:{status:'no_eligible_exposure',reason:'Nenhuma exposição elegível com premissas completas; não há total a apresentar.'},
  totals:null,maturities:null,
  exposures:{counts:{eligible:0,incomplete:1,excluded:0},eligible:[],incomplete:[{facility_id:FAC,contract_id:FAC,contract_version:2,reason:'schedule_premises_missing'}],excluded:[]},
  coverage:{di_registered_outstanding_brl:'1000000.00',eligible_outstanding_brl:null,ratio_bps:null,di_exposures:1,incomplete_count:1,excluded_count:0,unknown_balance_count:0}
};

async function setup(page,{responder,monitor,replay}){
  const posts=[];
  await page.route('**/api/finance/**',async route=>{
    const request=route.request();
    const path=new URL(request.url()).pathname.replace('/api/finance/','');
    let data={rows:[]};
    if(path==='economic-twin/di-monitor' && monitor) data=monitor(request);
    if(path==='economic-twin/di-replay' && replay) data=replay(new URL(request.url()).searchParams);
    if(path==='organizations')data={rows:[{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'}]};
    if(path==='overview')data={organization:{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'},providers:[],contracts:[],rfqs:[],tasks:[]};
    if(path==='members')data={rows:[{user_id:'u1',role:'admin'}],viewer_id:'u1'};
    if(path==='entities')data={rows:[{id:ENT,name:'Entidade Teste 1',legal_name:'Entidade Teste 1 Ltda',status:'active'}],scope:'group',can_admin:true,base_currency:'BRL'};
    if(path.startsWith('economic-twin/di-impact')&&request.method()==='POST'){
      const body=request.postDataJSON();
      posts.push({url:request.url(),body});
      data=responder(posts.length,body);
    }
    await route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,...data})});
  });
  return posts;
}

// Cada análise fica na sua aba, com o mesmo recorte no topo.
const openTab=(page,name)=>page.getByRole('tab',{name,exact:true}).click();

async function openImpact(page){
  await page.goto('/finance/economic-impact.html');
  await expect(page.getByRole('heading',{level:1,name:'Impacto econômico da dívida'})).toBeVisible();
}

test('leitura calculada mostra totais, vencimentos e origem sem UUID nem data ISO',async({page})=>{
  await setup(page,{responder:()=>calculated});
  await openImpact(page);
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  const main=page.locator('#main');
  await expect(main.getByText('Cálculo feito')).toBeVisible();
  await expect(main.getByRole('heading',{name:'Totais no horizonte'})).toBeVisible();
  await expect(main.getByText('Vencimentos afetados')).toBeVisible();
  await expect(main.getByText('14,15% a.a.')).toBeVisible();
  await expect(main.getByText('Banco Central do Brasil, SGS 12')).toBeVisible();
  const text=await main.innerText();
  expect(text).not.toMatch(UUID);
  expect(text).not.toMatch(ISO_TIMESTAMP);
  expect(text).toMatch(/Estimativa sob premissas declaradas/);
});

test('base indisponível não mostra total e não apresenta zero',async({page})=>{
  await setup(page,{responder:()=>baselineUnavailable});
  await openImpact(page);
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  const main=page.locator('#main');
  await expect(main.getByText('Linha de base indisponível')).toBeVisible();
  await expect(main.getByText(/captura coletada até a data de corte/)).toBeVisible();
  await expect(main.getByRole('heading',{name:'Totais no horizonte'})).toHaveCount(0);
  await expect(main.getByText('R$ 0,00')).toHaveCount(0);
  await expect(main.getByText('Não informado').first()).toBeVisible();
});

test('sem exposição elegível diz que não é zero e pede o cronograma da exposição incompleta',async({page})=>{
  await setup(page,{responder:()=>noExposure});
  await openImpact(page);
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  const main=page.locator('#main');
  await expect(main.getByText('Sem total a apresentar')).toBeVisible();
  await expect(main.getByText('Isto não é zero')).toBeVisible();
  await expect(main.getByText('Falta declarar o cronograma: prazo, sistema e início.')).toBeVisible();
  await expect(main.getByRole('button',{name:'Usar premissas e recalcular'})).toBeVisible();
  await expect(main.getByText(/premissas declaradas por você/)).toBeVisible();
});

test('saldo antigo pede o saldo, não o cronograma; o que falta tem nome e o passo abre no registro',async({page})=>{
  const today=new Date().toISOString().slice(0,10);
  const reading={...noExposure,as_of:today,operation_names:{[FAC]:'Capital de giro CDI',[ENT]:'Linha sem extrato'},exposures:{counts:{eligible:0,incomplete:2,excluded:0},eligible:[],excluded:[],incomplete:[
    {facility_id:FAC,contract_id:FAC,contract_version:2,classification:'calculable_di_252',reason:'balance_behind_schedule',schedule_gaps:['balance_older_than_last_due_date'],balance_as_of:'2026-01-15'},
    {facility_id:ENT,contract_id:FAC,contract_version:1,classification:'candidate_incomplete',reason:'contract_terms_incomplete',missing_terms:['balance_known_at_cutoff']}]}};
  await setup(page,{responder:()=>reading});
  await openImpact(page);
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  const main=page.locator('#main');
  await expect(main.getByText(/o saldo registrado é anterior à última parcela vencida\. Atualize o saldo para calcular\. O saldo é de 15 de jan/)).toBeVisible();
  await expect(main.getByText('O que falta: nenhum saldo registrado até a data de corte.')).toBeVisible();
  await expect(main.getByText('Falta declarar o cronograma: prazo, sistema e início.')).toHaveCount(0);
  await expect(main.getByRole('link',{name:'Registrar saldo: Capital de giro CDI'})).toHaveAttribute('href',new RegExp(`registrar-saldo.*${FAC}`));
  await expect(main.getByRole('link',{name:'Registrar saldo: Linha sem extrato'})).toBeVisible();
  // Declarar o cronograma continua possível, à parte.
  await expect(main.getByRole('button',{name:'Usar premissas e recalcular'})).toBeHidden();
  await main.getByText('Calcular com o saldo antigo e um cronograma declarado').click();
  await expect(main.getByRole('button',{name:'Usar premissas e recalcular'})).toBeVisible();
  expect(await main.innerText()).not.toMatch(/balance_|schedule_/);
});

test('entidade sem operação e entidade sem CDI: a tela diz qual é o caso e leva a quem resolve',async({page})=>{
  const none={...baselineUnavailable,coverage:{...baselineUnavailable.coverage,di_registered_outstanding_brl:'0.00',di_exposures:0}};
  const other={...none,exposures:{counts:{eligible:0,incomplete:0,excluded:1},eligible:[],incomplete:[],excluded:[{facility_id:FAC,contract_id:FAC,contract_version:2,reason:'indexer_not_di'}]}};
  await setup(page,{responder:(n)=>(n===1?none:other)});
  await openImpact(page);
  const main=page.locator('#main'),submit=page.getByRole('button',{name:'Calcular impacto'});
  await submit.click();
  await expect(main.getByText('Nenhuma operação ativa registrada até a data de corte',{exact:true})).toBeVisible();
  await expect(main.getByText('Linha de base indisponível')).toHaveCount(0);
  await expect(main.getByRole('link',{name:'Registrar na carteira'})).toHaveAttribute('href',/portfolio/);
  await submit.click();
  await expect(main.getByText('Nenhuma operação em CDI nesta entidade',{exact:true})).toBeVisible();
  await main.getByRole('button',{name:'Ver outros fatores'}).click();
  await expect(page.getByRole('tab',{name:'Vários fatores'})).toHaveAttribute('aria-selected','true');
});

test('CDI não lido: a operação pronta aparece esperando o cálculo, não como ausência de operação',async({page})=>{
  await setup(page,{responder:()=>({...baselineUnavailable,source_status:'unavailable',baseline_gap:{window_from:'2026-06-01',window_to:'2026-06-30',missing_count:21,missing_days:['2026-06-01','2026-06-02']},awaiting_baseline:{count:1,facility_ids:[FAC]},operation_names:{[FAC]:'Giro industrial'}})});
  await openImpact(page);
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  const main=page.locator('#main');
  await expect(main.getByText('Linha de base indisponível')).toBeVisible();
  await expect(main.getByRole('heading',{name:'Prontas, esperando o CDI'})).toBeVisible();
  await expect(main.getByText('Elegíveis: 0 · prontas, esperando o CDI: 1 · incompletas: 0 · excluídas: 0.')).toBeVisible();
  await expect(main.getByRole('link',{name:'Giro industrial'})).toBeVisible();
  await expect(main.getByText('Sem CDI publicado')).toHaveCount(0);
  await expect(main.getByText('Nenhuma coleta do CDI foi guardada até a data de corte').filter({visible:true}).first()).toBeVisible();
  await expect(main.getByRole('button',{name:/como feriado e recalcular/})).toHaveCount(0);
  await expect(main.getByText('Não há operação em CDI registrada')).toHaveCount(0);
});

test('premissa faltando: erro em linha sem enviar, e envio correto recalcula com a premissa',async({page})=>{
  const posts=await setup(page,{responder:(n)=>(n===1?noExposure:calculated)});
  await openImpact(page);
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  const main=page.locator('#main');
  await expect(main.getByText('Sem total a apresentar')).toBeVisible();

  await main.getByLabel('Exposição 1: prazo em meses').fill('0');
  await main.getByLabel('Exposição 1: início do cronograma').fill('2025-01-15');
  await main.getByLabel('Exposição 1: sistema de amortização').selectOption('price');
  await main.getByRole('button',{name:'Usar premissas e recalcular'}).click();
  const term=main.getByLabel('Exposição 1: prazo em meses');
  await expect(main.getByText('Informe de 1 a 120 meses.')).toBeVisible();
  await expect(main.getByText('Descreva de onde vem a premissa (3 a 200 caracteres).')).toBeVisible();
  await expect(term).toHaveAttribute('aria-invalid','true');
  await expect(term).toBeFocused();
  // O motor não monta parcelas nos dias 29 a 31 nem acima de 120 meses: antes, a recusa vinha depois do envio e sem dizer o campo.
  await term.fill('180');
  await main.getByLabel('Exposição 1: início do cronograma').fill('2025-01-30');
  await main.getByRole('button',{name:'Usar premissas e recalcular'}).click();
  await expect(main.getByText(/Escolha um dia de 1 a 28/)).toBeVisible();
  await expect(main.getByText('Informe de 1 a 120 meses.')).toBeVisible();
  expect(posts.length).toBe(1);
  await main.getByLabel('Exposição 1: início do cronograma').fill('2025-01-15');
  await expect(main.getByText(/Escolha um dia de 1 a 28/)).toBeHidden();

  await main.getByLabel('Exposição 1: prazo em meses').fill('36');
  await main.getByLabel('Exposição 1: fonte').fill('Contrato, cláusula 4.1');
  await main.getByRole('button',{name:'Usar premissas e recalcular'}).click();
  await expect(main.getByText('Cálculo feito')).toBeVisible();
  expect(posts.length).toBe(2);
  const sent=posts[1].body;
  expect(Object.keys(sent.premises)).toEqual([FAC]);
  expect(sent.premises[FAC]).toMatchObject({startDate:'2025-01-15',termMonths:36,system:'price',source:'Contrato, cláusula 4.1'});
  expect(sent.shock_pp).toBe('1');
});

test('janela do CDI que termina antes da data da leitura declara a defasagem; sem defasagem, a linha não aparece',async({page})=>{
  const lagged=structuredClone(calculated);
  lagged.baseline={...lagged.baseline,reference_policy:'latest_known_at_cutoff_v1',reference_lag_business_days:1};
  lagged.limitations=[...(lagged.limitations||[]),'baseline_reference_precedes_as_of'];
  await setup(page,{responder:()=>lagged});
  await openImpact(page);
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  const main=page.locator('#main');
  await expect(main.getByText('Defasagem da referência')).toBeVisible();
  await expect(main.getByText(/1 dia útil antes da data da leitura/)).toBeVisible();
  const text=await main.innerText();
  expect(text).not.toMatch(/latest_known|reference_lag|baseline_reference|[0-9a-f]{8}-[0-9a-f]{4}/);
});

test('leitura sem defasagem não mostra a linha de defasagem',async({page})=>{
  await setup(page,{responder:()=>calculated});
  await openImpact(page);
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  await expect(page.locator('#main').getByText('Cálculo feito')).toBeVisible();
  await expect(page.locator('#main').getByText('Defasagem da referência')).toHaveCount(0);
});

test('expõe a origem contratual e o limite do primeiro período remanescente',async({page})=>{
  const result=structuredClone(calculated);
  const exposure=result.exposures.eligible[0];
  exposure.premises_origin='contract';
  exposure.impact.remaining_schedule=true;
  await setup(page,{responder:()=>result});
  await openImpact(page);
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  await expect(page.getByText('Contrato e saldo no período atual')).toBeVisible();
  await expect(page.getByText(/não inclui juros acumulados antes do corte/)).toBeVisible();
});

test('monitor exibe revisão, impacto e limite autorizado, permite pausar e recusa limite zero',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-12-28T15:00:00Z'));
  const writes=[];
  let policy=null;
  const metadata={
    after:{date:'2026-10-15',annual_pct:'13.5000',collected_at:'2026-10-15T19:00:00Z'},
    before:{annual_pct:'12.1000',collected_at:'2026-10-14T19:00:00Z'},
    revisions:[{}],threshold_cents:50000,coverage:{ratio_bps:9000},
    exposures:[{material:true,name:'Giro industrial',contract_version:2,balance_as_of:'2026-10-01',outstanding:'100000.00',
      horizon_months:12,before_brl:'110000.00',after_brl:'111000.00',delta_cents:'100000'}]
  };
  await setup(page,{monitor:request=>{
    if(request.method()==='POST'){
      const body=request.postDataJSON();
      writes.push(body);
      policy={id:FAC,metadata:{enabled:body.enabled,calendar:body.calendar,cents:body.threshold_cents}};
      return {version:FAC};
    }
    return {policy,material:[{metadata}]};
  }});
  await openImpact(page);
  await openTab(page,'Monitoramento');
  await page.getByText(/acima ou no limite/).click();
  await expect(page.getByText('Giro industrial')).toBeVisible();
  await expect(page.getByText('Variação projetada',{exact:true})).toBeVisible();
  // Pausado, o formulário já está à vista.
  await page.locator('[name=di_limit]').fill('0');
  await page.locator('[name=di_calendar]').fill('nenhum');
  await page.getByRole('button',{name:'Autorizar monitoramento'}).click();
  await expect(page.getByText(/Informe um limite positivo/)).toBeVisible();
  expect(writes).toHaveLength(0);
  await page.locator('[name=di_limit]').fill('500,25');
  await page.getByRole('button',{name:'Autorizar monitoramento'}).click();
  await expect(page.getByText(/Limite autorizado por exposição/)).toBeVisible();
  // Sem os feriados, a janela não fecha: a tela diz quais faltam e deixa o formulário aberto para corrigir.
  await expect(page.getByText(/O calendário do monitor não tem/)).toBeVisible();
  await page.getByRole('button',{name:'Usar feriados bancários nacionais'}).last().click();
  await expect(page.locator('[name=di_calendar]')).toHaveValue(/\d{2}\/\d{2}\/\d{4}, /);
  await page.locator('[name=di_limit]').fill('10.000,00');
  await page.getByRole('button',{name:'Autorizar monitoramento'}).click();
  await expect(page.getByText('Configurar monitoramento')).toBeVisible();
  await expect(page.getByText(/O calendário do monitor não tem/)).toHaveCount(0);
  await page.getByText('Configurar monitoramento').click();
  await page.getByRole('button',{name:'Pausar monitoramento'}).click();
  await expect(page.getByText(/Monitoramento pausado/)).toBeVisible();
  expect(writes).toEqual([{enabled:true,threshold_cents:50025,calendar:'nenhum',version:null},
    {enabled:true,threshold_cents:1000000,calendar:expect.stringMatching(/^\d{4}-\d{2}-\d{2}(,\d{4}-\d{2}-\d{2})+$/),version:FAC},{enabled:false,version:FAC}]);
});

test('comparar choques: uma leitura do servidor por choque, mesmo recorte, e choque sem cálculo não vira número',async({page})=>{
  const posts=await setup(page,{responder:(n,body)=>body.shock_pp==='5'?baselineUnavailable:{...calculated,alternative:{shock_pp:body.shock_pp,annual_di_pct:(14.15+Number(body.shock_pp)).toFixed(4)},
    totals:{...calculated.totals,delta_installments:(10000*Number(body.shock_pp)).toFixed(2),delta_interest:(9000*Number(body.shock_pp)).toFixed(2)}}});
  await openImpact(page);
  await openTab(page,'Comparar choques');
  const shocks=page.getByLabel('Choques a comparar (p.p.)');
  // Entrada inválida: erro em linha, nenhum pedido.
  await shocks.fill('1; 2; 3; 4');
  await page.getByRole('button',{name:'Comparar choques'}).click();
  await expect(page.getByText('Comparação: no máximo 3 choques por vez.')).toBeVisible();
  expect(posts).toHaveLength(0);
  await shocks.fill('-1; 0,5; 5');
  await page.getByRole('button',{name:'Comparar choques'}).click();
  const table=page.getByTestId('impact-comparison');
  await expect(table.getByRole('row')).toHaveCount(4);
  expect(posts.map(p=>p.body.shock_pp)).toEqual(['-1','0.5','5']);
  // Mesmo recorte, janela e feriados em todas as leituras.
  expect(new Set(posts.map(p=>new URL(p.url).search)).size).toBe(1);
  expect(posts.every(p=>p.body.window_business_days===21)).toBe(true);
  const rows=table.getByRole('row');
  await expect(rows.nth(1)).toContainText('-1 p.p.');
  await expect(rows.nth(1)).toContainText('Cálculo feito');
  await expect(rows.nth(2)).toContainText('+0,5 p.p.');
  await expect(rows.nth(2)).toContainText('R$ 5.000,00');
  await expect(rows.nth(3)).toContainText('+5 p.p.');
  await expect(rows.nth(3)).toContainText('Linha de base indisponível');
  await expect(rows.nth(3)).not.toContainText('R$');
  await expect(table.getByText('Comparar não grava dados.')).toBeVisible();
  // Guardar leva só os choques que calcularam.
  await expect(page.getByLabel('Nome do cenário')).toHaveValue('CDI -1 p.p. ou CDI +0,5 p.p.');
  await expect(page.getByRole('button',{name:'Guardar cenário'})).toBeEnabled();
  const text=await page.locator('#main').innerText();
  expect(text).not.toMatch(UUID);expect(text).not.toMatch(ISO_TIMESTAMP);
});

// ARA-58: na Demo, a janela de 21 dias úteis atravessou o feriado de 20/11 sem declaração e o cálculo parou sem dizer
// por quê. A tela nomeia o dia sem CDI, mantém a operação calculável como calculável e só declara o feriado por ação
// da pessoa; o servidor recalcula com o calendário declarado.
const baselineGap={
  ...baselineUnavailable,
  exposures:{counts:{eligible:0,incomplete:1,excluded:1},eligible:[],incomplete:[{facility_id:FAC,contract_id:FAC,contract_version:1,reason:'contract_terms_incomplete',missing_terms:['balance_known_at_cutoff']}],excluded:[]},
  baseline_gap:{window_from:'2026-11-20',window_to:'2026-12-18',missing_count:1,missing_days:['2026-11-20']},
  awaiting_baseline:{count:1,facility_ids:[FAC]}
};

test('linha de base sem um dia útil: nomeia o dia, não diz que falta exposição e recalcula com o feriado declarado',async({page})=>{
  const posts=await setup(page,{responder:(n,body)=>String(body.holidays).includes('2026-11-20')?calculated:baselineGap});
  await openImpact(page);
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  const main=page.locator('#main');
  await expect(main.getByText('Linha de base indisponível')).toBeVisible();
  await expect(main.getByText(/Sem CDI publicado em 20\/11\/2026 na janela de 20\/11\/2026 a 18\/12\/2026/).filter({visible:true}).first()).toBeVisible();
  await main.getByText('Roteiro do cenário',{exact:true}).click();
  await expect(main.getByText(/1 operação em CDI com termos e saldo para calcular/)).toBeVisible();
  await expect(main.getByText(/Nenhuma exposição elegível: não é impacto zero/)).toHaveCount(0);
  expect(posts[0].body.holidays,'nada é presumido antes da ação da pessoa').toBe('nenhum');
  await main.getByRole('button',{name:/^Declarar .+ como feriado e recalcular$/}).click();
  await expect(main.getByText('Cálculo feito')).toBeVisible();
  expect(posts.at(-1).body.holidays).toBe('2026-11-20');
  await expect(page.locator('input[name="holidays"]').first()).toHaveValue('20/11/2026');
  await expect(main.getByText('(choque de 1 p.p.)',{exact:false})).toBeVisible();
  expect(await main.innerText()).not.toMatch(/1\.0000/);
});

test('feriados bancários nacionais entram no campo só pelo botão, visíveis e editáveis antes de calcular',async({page})=>{
  const posts=await setup(page,{responder:()=>calculated});
  await openImpact(page);
  const field=page.locator('input[name="holidays"]').first();
  await expect(field).toHaveValue('nenhum');
  await page.locator('input[name="as_of"]').fill('2026-12-21');
  await page.getByRole('button',{name:'Usar feriados bancários nacionais'}).click();
  await expect(field).toHaveValue(/20\/11\/2026/);
  await expect(field).toHaveValue(/16\/02\/2026, 17\/02\/2026/);
  await expect(field).not.toHaveValue(/25\/12\/2026/);
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  await expect(page.locator('#main').getByText('Cálculo feito')).toBeVisible();
  expect(posts.at(-1).body.holidays.split(',')).toContain('2026-11-20');
});

// Replay histórico (historical-cdi-replay-v1): o evento vem da série oficial pela API (aqui simulada), aplicar só
// preenche o choque declarado, o cálculo é o mesmo motor, e nada é proposto, gravado ou realizado.
const EPISODES=[{key:'alta-2021-2022',title:'Ciclo de alta de 2021 e 2022',from:'2021-03-01',to:'2022-09-30'},{key:'queda-2023-2024',title:'Ciclo de queda de 2023 e 2024',from:'2023-07-31',to:'2024-06-28'}];
const REPLAY_EVENT={ok:true,methodology:'historical-cdi-replay-v1',layer:'historical_observed',episode:{key:'alta-2021-2022',title:'Ciclo de alta de 2021 e 2022'},
  start:{date:'2021-03-01',annual_di_pct:'1.8999'},end:{date:'2022-09-30',annual_di_pct:'13.6500'},shock_pp:'11.7501',direction:'up',
  source:'Banco Central do Brasil, SGS 12',consulted_at:'2026-12-21T12:00:00Z',origin_urls:[],realized:null,boundaries:[]};

test('replay histórico: separa observado, declarado, simulado e realizado; aplicar calcula com o choque do episódio',async({page})=>{
  const replayCalls=[];
  const posts=await setup(page,{responder:()=>calculated,replay:(params)=>{replayCalls.push(params.get('episode'));return params.get('episode')?{event:REPLAY_EVENT}:{episodes:EPISODES};}});
  await openImpact(page);
  await openTab(page,'Ciclo histórico');
  const main=page.locator('#main');
  const select=main.getByLabel('Episódio histórico do CDI');
  await expect(select.locator('option')).toHaveCount(2);
  expect(replayCalls).toEqual([null]);
  await select.selectOption('alta-2021-2022');
  await main.getByRole('button',{name:'Ver o evento histórico'}).click();
  await expect(main.getByText('Evento observado (histórico)',{exact:true})).toBeVisible();
  await expect(main.getByText(/CDI de 1,8999% a\.a\. em 01\/03\/2021 para 13,65% a\.a\. em 30\/09\/2022/)).toBeVisible();
  await expect(main.getByText('Cenário declarado',{exact:true})).toBeVisible();
  await expect(main.getByText('Resultado simulado',{exact:true})).toBeVisible();
  await expect(main.getByText(/Nenhum\. Um replay não gera pagamento/)).toBeVisible();
  expect(posts).toHaveLength(0);
  await main.getByRole('button',{name:/Aplicar \+?11,7501 p\.p\. à dívida de hoje e calcular/}).click();
  await expect(main.getByText('Cálculo feito')).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0].body.shock_pp).toBe('11.7501');
  await expect(main.locator('input[name="shock_pp"]')).toHaveValue('11,7501');
  const banner=main.locator('[data-replay="alta-2021-2022"]');
  await expect(banner).toContainText('Simulação a partir de um evento histórico');
  await expect(banner).toContainText('não foi realizado');
  const text=await main.innerText();
  expect(text).not.toMatch(UUID);
  expect(text).not.toMatch(ISO_TIMESTAMP);
  // Outro choque digitado desfaz o vínculo com o episódio.
  await main.locator('input[name="shock_pp"]').fill('1');
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  await expect.poll(()=>posts.length).toBe(2);
  await expect(main.locator('[data-replay]')).toHaveCount(0);
});

test('replay histórico: fonte oficial indisponível não vira choque nem cálculo',async({page})=>{
  const posts=await setup(page,{responder:()=>calculated,replay:(params)=>params.get('episode')?null:{episodes:EPISODES}});
  await page.route('**/api/finance/economic-twin/di-replay?*episode=*',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({ok:false,error:'replay_source_unavailable'})}));
  await openImpact(page);
  await openTab(page,'Ciclo histórico');
  const main=page.locator('#main');
  await expect(main.getByLabel('Episódio histórico do CDI').locator('option')).toHaveCount(2);
  await main.getByRole('button',{name:'Ver o evento histórico'}).click();
  await expect(main.getByText('Evento histórico indisponível')).toBeVisible();
  await expect(main.getByRole('button',{name:/Aplicar .* à dívida de hoje/})).toHaveCount(0);
  await expect(main.locator('input[name="shock_pp"]')).not.toHaveValue(/11/);
  expect(posts).toHaveLength(0);
});

// ARA-51: outros fatores sem IA. A forma dos blocos é a do servidor; valores SINTÉTICOS.
async function factorSetup(page,{factors={cdi:1,ipca:2,usd:0,covenants:['Alavancagem máxima']},answer,stepStatus=200}={}){
  await setup(page,{responder:()=>calculated});
  const calls=[];
  await page.route(/\/api\/finance\/economic-(scenarios|investigations)/,async route=>{
    const request=route.request();const path=new URL(request.url()).pathname.replace('/api/finance/','');
    if(request.method()==='POST')calls.push({path,body:request.postDataJSON()});
    let status=200,data={};
    if(path==='economic-scenarios')data={as_of:'2026-06-30',factors};
    if(path==='economic-scenarios/compare'||path==='economic-scenarios/combined')data=typeof answer==='function'?answer(request.postDataJSON(),new URL(request.url()).searchParams):answer;
    if(path==='economic-investigations/create')data={investigation:{id:'00000000-0000-4000-8000-0000000000d1',version:1}};
    if(path==='economic-investigations/steps'){status=typeof stepStatus==='function'?stepStatus(request.postDataJSON()):stepStatus;data=status===200?{version:request.postDataJSON().version+1}:{error:'Leitura indisponível.'};}
    await route.fulfill({status,contentType:'application/json',body:JSON.stringify({ok:status===200,...data})});
  });
  return calls;
}
const ipcaAnswer={kind:'ipca',as_of:'2026-06-30',status:'calculated',reason:null,coverage:'partial',coverage_gaps:['Debênture B: falta a defasagem do índice'],
  blocks:[{type:'table',title:'Comparação de cenários de IPCA',basis:'simulated',columns:[{key:'scenario',label:'Cenário'},{key:'service',label:'Serviço total',align:'end'},{key:'delta',label:'Variação do serviço vs. base',align:'end'}],rows:[{scenario:'Base',service:'R$ 100.000,00',delta:'Base'},{scenario:'Alternativa',service:'R$ 104.000,00',delta:'R$ 4.000,00'}]}],
  sources:[{source_id:'x',label:'Termos contratuais e saldos',basis:'declared',href:'/finance/portfolio.html'}]};

test('entidade sem CDI: as abas de choque avisam antes do cálculo e levam ao cenário do índice registrado',async({page})=>{
  await factorSetup(page,{factors:{cdi:0,unconfirmed:0,ipca:2,usd:0,covenants:[]}});
  await page.goto('/finance/economic-impact.html');
  const notice=page.getByTestId('impact-no-cdi').filter({visible:true});
  await expect(notice).toContainText('Nenhuma operação em CDI está registrada nesta entidade');
  await expect(notice).toContainText('Há 2 operações em IPCA.');
  await page.getByRole('tab',{name:'Comparar choques'}).click();
  await notice.getByRole('button',{name:'Simular a inflação'}).click();
  await expect(page.getByRole('tab',{name:'Vários fatores'})).toHaveAttribute('aria-selected','true');
  await expect(page.getByLabel('Tipo de cenário')).toHaveValue('ipca');
});

test('entidade com CDI: nenhuma aba de choque mostra o aviso',async({page})=>{
  await factorSetup(page);
  const read=page.waitForResponse((response)=>response.url().includes('/economic-scenarios?'));
  await page.goto('/finance/economic-impact.html');
  await read;
  await expect(page.getByRole('button',{name:'Calcular impacto'})).toBeVisible();
  await expect(page.getByText('Nenhuma operação em CDI está registrada')).toHaveCount(0);
});

test('outros fatores: IPCA calcula sem IA, mostra lacunas e fontes, e guardar refaz a conta na investigação',async({page})=>{
  const calls=await factorSetup(page,{answer:ipcaAnswer});
  await openImpact(page);
  await openTab(page,'Vários fatores');
  await page.getByLabel('Tipo de cenário').selectOption({label:'Inflação (IPCA)'});
  const form=page.getByRole('form',{name:'Cenário: Inflação (IPCA)'});
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  await expect(form.getByRole('alert')).toContainText('Cenário 1: informe IPCA anual ou IPCA mensal');
  expect(calls).toHaveLength(0);
  await form.locator('[name="rows.0.ipca_annual_pct"]').fill('4,5');
  await form.locator('[name="rows.1.ipca_annual_pct"]').fill('7');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  const out=page.getByTestId('scenario-result');
  await expect(out.getByRole('table',{name:'Comparação de cenários de IPCA'})).toContainText('R$ 4.000,00');
  await expect(out).toContainText('nada foi gravado');
  await expect(out).toContainText('O que ficou fora (1)');
  expect(calls[0].body).toEqual({kind:'ipca',args:{scenarios:[{label:'Base',ipca_annual_pct:'4,5'},{label:'Alternativa',ipca_annual_pct:'7'}]},declared:{window_business_days:21,holidays:'nenhum'}});
  await out.getByRole('button',{name:'Guardar cenário'}).click();
  await expect(out).toContainText('Cenário guardado como');
  await expect(out.getByRole('link',{name:'Abrir a investigação'})).toHaveAttribute('href',/investigations\.html\?entidade=.*&investigacao=/);
  expect(calls.at(-1).body).toMatchObject({tool:'compare_ipca_scenarios',version:1,args:calls[0].body.args});
  const text=await out.innerText();
  expect(text).not.toMatch(UUID);expect(text).not.toMatch(/compare_|partial|not_persisted/);
});

test('outros fatores: sem dólar registrado não há formulário; covenant é escolhido entre os registrados; recusa não traz número',async({page})=>{
  const calls=await factorSetup(page,{answer:{kind:'covenant',as_of:'2026-06-30',status:'not_calculated',reason:'engine_rejected',coverage:'none',coverage_gaps:[],blocks:[],sources:[]}});
  await openImpact(page);
  await openTab(page,'Vários fatores');
  const kind=page.getByLabel('Tipo de cenário');
  await kind.selectOption({label:'Câmbio (dólar)'});
  await expect(page.locator('#main')).toContainText('Nenhuma operação em dólar registrada');
  await expect(page.getByRole('button',{name:'Calcular cenário'})).toHaveCount(0);
  await kind.selectOption({label:'EBITDA e covenants'});
  const form=page.getByRole('form',{name:'Cenário: EBITDA e covenants'});
  await form.getByLabel('Covenant').selectOption('Alavancagem máxima');
  await form.getByLabel('Fórmula').selectOption({index:2});
  await form.locator('[name=ebitda_brl]').fill('10.000.000,00');
  await form.locator('[name=denominator_brl]').fill('30.000.000,00');
  await form.locator('[name=shocks_pct]').fill('-10; -20');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  await expect(page.getByTestId('scenario-result')).toContainText('não aceita esta combinação');
  await expect(page.getByRole('button',{name:'Guardar cenário'})).toHaveCount(0);
  expect(calls[0].body.args).toEqual({covenant_title:'Alavancagem máxima',form:'denominator_over_ebitda',ebitda_brl:10000000,denominator_brl:30000000,shocks_pct:[-10,-20]});
});

test('outros fatores: investigação criada sem a etapa não é apresentada como guardada',async({page})=>{
  await factorSetup(page,{answer:ipcaAnswer,stepStatus:503});
  await openImpact(page);
  await openTab(page,'Vários fatores');
  await page.getByLabel('Tipo de cenário').selectOption({label:'Inflação (IPCA)'});
  const form=page.getByRole('form',{name:'Cenário: Inflação (IPCA)'});
  await form.locator('[name="rows.0.ipca_annual_pct"]').fill('4');await form.locator('[name="rows.1.ipca_annual_pct"]').fill('5');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  await page.getByRole('button',{name:'Guardar cenário'}).click();
  const out=page.getByTestId('scenario-result');
  await expect(out).toContainText('o cálculo não foi guardado nela');
  await expect(out).not.toContainText('Cenário guardado');
});

// ARA-51: cenário combinado. Um motor por fator no servidor; aqui, o pedido, o quadro e a gravação de cada cálculo.
const cell=(kind,value,extra={})=>({kind,value,...extra});
const combinedAnswer={kind:'combined',as_of:'2026-06-30',status:'calculated',
  summary:{scenarios:['Base','Estresse','Só dólar'],rows:[
    {id:'service_cdi',unit:'brl',cells:[cell('base','4200000.00'),cell('delta','183250.40'),cell('delta','0.00')]},
    {id:'service_ipca',unit:'brl',cells:[cell('base','2100000.00'),cell('delta','61000.00'),cell('delta','0.00')]},
    {id:'service_sum',unit:'brl',months:{from:'2026-07',through:'2027-06'},cells:[cell('base',null),cell('delta','201400.10'),cell('delta','0.00')]},
    {id:'fx_balance',unit:'brl',cells:[cell('base','5000000.00'),cell('delta','1000000.00'),cell('delta','-250000.00')]},
    {id:'covenant',unit:'ratio',title:'Alavancagem máxima',operator:'le',threshold:'3.0000',cells:[cell('ratio','2.5000',{status:'within'}),cell('ratio','3.1250',{status:'beyond'}),cell('ratio','2.5000',{status:'within'})]}]},
  steps:[
    {step:'rates',tool:'compare_multifactor_scenarios',args:{scenarios:[{label:'Base',shock_pp:'0'},{label:'Estresse',shock_pp:'2'}]},status:'calculated',reason:null,coverage:'partial',coverage_gaps:['Debênture B: falta a defasagem do índice'],
      blocks:[{type:'table',title:'Efeito acumulado por horizonte',basis:'simulated',columns:[{key:'horizon',label:'Horizonte'},{key:'s1',label:'Estresse',align:'end'}],rows:[{horizon:'3 meses',s1:'R$\u00a042.000,00'}]}],
      sources:[{source_id:'x',label:'Termos contratuais e saldos',basis:'declared',href:'/finance/portfolio.html'}]},
    {step:'fx',tool:'compare_fx_scenarios',args:{scenarios:[{label:'Estresse',rate:'6'}]},status:'calculated',reason:null,coverage:'calculated',coverage_gaps:[],blocks:[],sources:[]},
    {step:'ebitda',tool:'compare_covenant_ebitda',args:{covenant_title:'Alavancagem máxima'},status:'not_calculated',reason:'covenant_not_found',coverage:'none',coverage_gaps:[],blocks:[],sources:[]}]};
const allFactors={cdi:1,ipca:2,usd:1,covenants:['Alavancagem máxima']};

test('cenário combinado: um pedido com quatro fatores, quadro por natureza e uma etapa guardada por motor',async({page},info)=>{
  const calls=await factorSetup(page,{answer:combinedAnswer,factors:allFactors});
  await openImpact(page);
  await openTab(page,'Vários fatores');
  const form=page.getByRole('form',{name:'Cenário: Cenário combinado'});
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  await expect(form.getByRole('alert')).toContainText('Informe ao menos uma alternativa');
  const fill=(name,value)=>form.locator(`[name="${name}"]`).fill(value);
  await fill('alternatives.0.label','Estresse');await fill('alternatives.0.shock_pp','2');await fill('alternatives.0.rate','6');await fill('alternatives.0.ipca_annual_pct','7');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  await expect(form.getByRole('alert')).toContainText('Informe o IPCA da base');
  await fill('base.ipca_annual_pct','4,5');await fill('alternatives.0.ebitda_pct','-20');
  await fill('alternatives.1.label','Só dólar');await fill('alternatives.1.shock_pct','-5');
  await form.getByLabel('Covenant').selectOption('Alavancagem máxima');
  await form.getByLabel('Fórmula').selectOption('denominator_over_ebitda');
  await fill('covenant.ebitda_brl','10.000.000,00');await fill('covenant.denominator_brl','25.000.000,00');
  expect(calls).toHaveLength(0);
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  const out=page.getByTestId('scenario-result');
  const table=out.getByRole('table',{name:'O que muda em cada cenário'});
  await expect(table.getByRole('row',{name:/Serviço dos contratos em CDI/})).toContainText('+R$\u00a0183.250,40');
  await expect(table.getByRole('row',{name:/Serviço dos contratos em CDI/})).toContainText('Sem variação');
  await expect(table.getByRole('row',{name:/Juros e inflação somados/})).toContainText('jul/2026 a jun/2027');
  await expect(table.getByRole('row',{name:/Saldo em dólar convertido/})).toContainText('−R$\u00a0250.000,00');
  await expect(table.getByRole('row',{name:/Alavancagem máxima/})).toContainText('3,125x Além do limite');
  await expect(out).toContainText('as linhas não se somam');
  await expect(out).toContainText('EBITDA e covenant: O covenant escolhido não está registrado');
  expect(calls[0].body).toEqual({declared:{window_business_days:21,holidays:'nenhum'},scenario:{base:{ipca_annual_pct:'4,5'},
    alternatives:[{label:'Estresse',shock_pp:'2',ipca_annual_pct:'7',rate:'6',ebitda_pct:'-20'},{label:'Só dólar',shock_pct:'-5'}],
    covenant:{covenant_title:'Alavancagem máxima',form:'denominator_over_ebitda',ebitda_brl:'10.000.000,00',denominator_brl:'25.000.000,00'}}});
  await out.getByText('Juros e inflação: como foi calculado').click();
  await expect(out.getByRole('table',{name:'Efeito acumulado por horizonte'})).toContainText('R$\u00a042.000,00');
  if(process.env.SHOTS)await page.locator('#main').screenshot({path:`${process.env.SHOTS}/combinado-${info.project.name}.png`});
  await out.getByRole('button',{name:'Guardar cenário'}).click();
  await expect(out).toContainText('Cenário guardado como');
  // Só os cálculos feitos viram etapa, em ordem e com a versão que o servidor devolveu.
  expect(calls.filter(c=>c.path.endsWith('/steps')).map(c=>[c.body.tool,c.body.version])).toEqual([['compare_multifactor_scenarios',1],['compare_fx_scenarios',2]]);
  const text=await out.innerText();
  expect(text).not.toMatch(UUID);expect(text).not.toMatch(/compare_|partial|not_persisted|\d{4}-\d{2}/);
});

test('cenário combinado: cada ponto do resultado leva à tela que trata dele, e o choque segue para o caixa',async({page},info)=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const clause='/finance/covenants.html?obligation_id=00000000-0000-4000-8000-0000000000c9';
  const combined={...combinedAnswer,summary:{...combinedAnswer.summary,rows:[...combinedAnswer.summary.rows,
    {id:'fx_principal',unit:'brl',cells:[cell('base','2750000.00'),cell('delta','550000.00'),cell('delta','-137500.00')]}]},
  steps:[...combinedAnswer.steps.slice(0,2),{...combinedAnswer.steps[2],status:'calculated',reason:null,sources:[{source_id:'c',label:'Alavancagem máxima (sensibilidade a EBITDA)',basis:'simulated',href:clause}]}]};
  const calls=await factorSetup(page,{answer:(body,params)=>body.scenario?.alternatives?combined:liquidityAnswer(body,params),factors:allFactors});
  await page.route('**/api/finance/economic-scenarios/operations?**',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,as_of:'2026-06-30',operations:[operationRows[0],ipcaRow],truncated:false,other_indexers:0})}));
  await openImpact(page);
  await openTab(page,'Vários fatores');
  const form=page.getByRole('form',{name:'Cenário: Cenário combinado'});
  await form.locator('[name="alternatives.0.label"]').fill('Estresse');await form.locator('[name="alternatives.0.shock_pp"]').fill('1,5');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  const next=page.getByTestId('scenario-result').getByRole('region',{name:'A partir deste cenário'});
  await expect(next.getByRole('listitem')).toHaveText([/Alavancagem máxima passa do limite em “Estresse”\./,/contratos em CDI somam R\$\s183\.250,40 a mais em “Estresse”, até o vencimento/,
    /principal em dólar dos próximos 12 meses custa R\$\s550\.000,00 a mais em “Estresse”/,/contratos em IPCA somam R\$\s61\.000,00 a mais/]);
  await expect(next.getByRole('link',{name:'Abrir a cláusula'})).toHaveAttribute('href',clause);
  await expect(next.getByRole('link',{name:'Ver quando vence'}).first()).toHaveAttribute('href',`/finance/calendar.html?entidade=${ENT}`);
  await expect(next).toContainText('O Arandu não indica operação nem instituição');
  expect(await next.innerText()).not.toMatch(UUID);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
  if(process.env.SHOTS)await next.screenshot({path:`${process.env.SHOTS}/passos-${info.project.name}.png`});
  // Caixa: a aba abre com o choque já preenchido, e o primeiro plano pedido já o leva.
  const sent=calls.length;
  await next.getByRole('button',{name:'Ver mês a mês no caixa'}).click();
  await expect(page.getByRole('tab',{name:'Liquidez'})).toHaveAttribute('aria-selected','true');
  await expect(page.getByRole('form',{name:'Premissas de liquidez'}).getByLabel('Mudança no CDI (p.p.)')).toHaveValue('1,5');
  await expect(page.getByTestId('liquidity-result').getByRole('table',{name:'Plano mês a mês'})).toBeVisible();
  expect(calls.slice(sent)).toHaveLength(1);expect(JSON.stringify(calls[sent].body)).toContain('"cdi_shock_pp":"1,5"');
  // Voltar mantém o resultado, e o estudo de estrutura abre na aba própria.
  await openTab(page,'Vários fatores');
  await next.getByRole('button',{name:'Estudar amortização, prazo ou taxa'}).click();
  await expect(page.getByRole('tab',{name:/Alternativas/})).toHaveAttribute('aria-selected','true');
  const structure=page.getByRole('tabpanel',{name:'Alternativas'});
  await expect(structure.getByLabel('Operação')).toHaveValue(FAC);
  // O ponto que fala de IPCA abre em uma operação em IPCA, com o formulário dela.
  await openTab(page,'Vários fatores');
  await next.getByRole('button',{name:'Estudar a estrutura dos contratos em IPCA'}).click();
  await expect(structure.getByLabel('Operação')).toHaveValue(FAC_IPCA);
  await expect(structure.getByText('IPCA e valor presente (opcional)')).toBeVisible();
});

test('cenário combinado: covenant do grupo soma as outras empresas, mesmo a partir de uma sem dólar',async({page},info)=>{
  const other='0000000e-0000-4000-8000-000000000002';
  const all={id:'covenant_all',unit:'ratio',title:'Dívida líquida / EBITDA',operator:'le',threshold:'2.5000',denominator_kind:'debt',window:null,partial:2,group:false,left_out:[],methodology:'covenant-scenario-factors-v1',unassigned:1,
    companies:[{id:other,name:'Empresa Dois',added:['0.00','550000.00'],partial:0},{id:null,name:'Empresa Três',added:null,partial:1}],
    cells:[cell('ratio','2.2857',{denominator:'96000000.00',denominator_kind:'debt',added:'0.00',status:'within'}),cell('ratio','2.2988',{denominator:'96550000.00',denominator_kind:'debt',added:'550000.00',status:'partial'})]};
  const refused={step:'fx',tool:'compare_fx_scenarios',args:{scenarios:[{label:'Dólar',rate:'6,00'}]},status:'not_calculated',reason:'no_fx_exposure',coverage:'none_registered',coverage_gaps:[],blocks:[],sources:[]};
  const rates={step:'rates',tool:'compare_multifactor_scenarios',args:{},status:'not_calculated',reason:'no_calculable_channel',coverage:'none_calculable',coverage_gaps:['CDI: Nenhuma operação em CDI nesta entidade. A operação registrada não depende do CDI em reais.'],blocks:[],sources:[]};
  await factorSetup(page,{answer:{...combinedAnswer,steps:[rates,refused],summary:{scenarios:['Base','Dólar'],notes:['group_not_saved'],rows:[all]}},factors:{cdi:0,ipca:0,usd:0,covenants:['Dívida líquida / EBITDA'],group:{cdi:0,usd:2}}});
  await openImpact(page);
  await openTab(page,'Vários fatores');
  const form=page.getByRole('form',{name:'Cenário: Cenário combinado'});
  await expect(form).toContainText('Esta empresa não tem operação em dólar. O campo entra só no covenant do grupo, que soma as outras empresas.');
  await expect(form).toContainText('Fora deste cenário, por falta de registro: juros (nenhuma operação em CDI); inflação (nenhuma operação em IPCA).');
  await expect(form.locator('[name="alternatives.0.shock_pp"]')).toHaveCount(0);
  await form.locator('[name="alternatives.0.label"]').fill('Dólar');await form.locator('[name="alternatives.0.rate"]').fill('6,00');
  await form.getByLabel('Covenant').selectOption('Dívida líquida / EBITDA');
  await form.getByLabel('Fórmula').selectOption('denominator_over_ebitda');
  await form.locator('[name="covenant.ebitda_brl"]').fill('42.000.000,00');await form.locator('[name="covenant.denominator_brl"]').fill('96.000.000,00');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  const out=page.getByTestId('scenario-result');
  await expect(out).toContainText('Juros e inflação: Nenhuma operação em CDI nesta entidade.');
  await expect(out).toContainText('Ao guardar, ele volta a contar só as desta empresa');
  await expect(out.getByRole('row',{name:/com todos os fatores/})).toContainText('somadas todas as empresas do grupo. Supõe que a dívida declarada inclui essas operações; parcial: 2 operações ficaram fora');
  await out.getByText('variação da dívida por empresa').click();
  const companies=out.getByRole('table',{name:'Variação da dívida por empresa'});
  await expect(companies.getByRole('row',{name:/Empresa Dois/})).toContainText(/\+R\$\s550\.000,00/);
  await expect(companies.getByRole('link',{name:'Empresa Dois'})).toHaveAttribute('href',`/finance/economic-impact.html?entidade=${other}`);
  await expect(companies.getByRole('row',{name:/Empresa Três/})).toContainText(/1 operação ficou fora\s*Não calculado/);
  await expect(out).toContainText('1 operação ficou fora: sem empresa definida no cadastro, ou de empresa que não foi lida.');
  expect(await out.innerText()).not.toMatch(UUID);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
  if(process.env.SHOTS)await out.screenshot({path:`${process.env.SHOTS}/covenant-grupo-${info.project.name}.png`});
});

test('cenário combinado: covenant da empresa soma as unidades dela, e o dólar aparece mesmo quando só a unidade tem',async({page},info)=>{
  const unit='0000000e-0000-4000-8000-000000000003';
  const all={id:'covenant_all',unit:'ratio',title:'Dívida líquida / EBITDA',operator:'le',threshold:'2.5000',denominator_kind:'debt',window:null,partial:0,group:false,left_out:[],methodology:'covenant-scenario-factors-v1',unassigned:0,reach:'units',
    companies:[{id:unit,name:'Empresa Um › Campinas',added:['0.00','9600000.00'],partial:0}],
    cells:[cell('ratio','2.2857',{denominator:'96000000.00',denominator_kind:'debt',added:'0.00',status:'within'}),cell('ratio','2.5143',{denominator:'105600000.00',denominator_kind:'debt',added:'9600000.00',status:'beyond'})]};
  const refused={step:'fx',tool:'compare_fx_scenarios',args:{scenarios:[{label:'Dólar',rate:'6,00'}]},status:'not_calculated',reason:'no_fx_exposure',coverage:'none_registered',coverage_gaps:[],blocks:[],sources:[]};
  await factorSetup(page,{answer:{...combinedAnswer,steps:[refused],summary:{scenarios:['Base','Dólar'],notes:['units_not_saved'],rows:[all]}},factors:{cdi:0,ipca:0,usd:0,covenants:['Dívida líquida / EBITDA'],group:null,units:{cdi:0,usd:1}}});
  await openImpact(page);
  await openTab(page,'Vários fatores');
  const form=page.getByRole('form',{name:'Cenário: Cenário combinado'});
  await expect(form).toContainText('Esta empresa não tem operação em dólar. O campo entra só no covenant da empresa, que soma as unidades dela.');
  await form.locator('[name="alternatives.0.label"]').fill('Dólar');await form.locator('[name="alternatives.0.rate"]').fill('6,00');
  await form.getByLabel('Covenant').selectOption('Dívida líquida / EBITDA');
  await form.getByLabel('Fórmula').selectOption('denominator_over_ebitda');
  await form.locator('[name="covenant.ebitda_brl"]').fill('42.000.000,00');await form.locator('[name="covenant.denominator_brl"]').fill('96.000.000,00');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  const out=page.getByTestId('scenario-result');
  await expect(out.getByRole('row',{name:/com todos os fatores/})).toContainText('somadas as unidades desta empresa. Supõe que a dívida declarada inclui essas operações');
  await expect(out).toContainText('O índice soma as operações das unidades desta empresa. Ao guardar, ele volta a contar só as da própria empresa e diz que as das unidades ficaram fora.');
  await out.getByText('variação da dívida por empresa').click();
  await expect(out.getByRole('table',{name:'Variação da dívida por empresa'}).getByRole('row',{name:/Empresa Um › Campinas/})).toContainText(/\+R\$\s9\.600\.000,00/);
  expect(await out.innerText()).not.toMatch(UUID);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
  if(process.env.SHOTS)await out.screenshot({path:`${process.env.SHOTS}/covenant-unidade-${info.project.name}.png`});
});

test('cenário combinado: covenant de juros recebe o CDI do cenário, pede o período e diz o que ficou fora',async({page},info)=>{
  const covenant={title:'Cobertura de juros',operator:'ge',threshold:'2.0000'};
  const all={id:'covenant_all',unit:'ratio',...covenant,denominator_kind:'interest',window:{months:12,through:'2027-06-30'},partial:1,group:false,left_out:['fx'],methodology:'covenant-scenario-factors-v1',
    cells:[cell('ratio','2.5000',{denominator:'4000000.00',denominator_kind:'interest',added:'0.00',status:'within'}),cell('ratio','2.2727',{denominator:'4400000.00',denominator_kind:'interest',added:'400000.00',status:'partial'})]};
  const answer=body=>({...combinedAnswer,steps:[],summary:body.scenario.covenant.denominator_months
    ?{scenarios:['Base','Alta'],rows:[all]}
    :{scenarios:['Base','Alta'],notes:['period_missing'],rows:[{id:'covenant',unit:'ratio',...covenant,cells:[cell('ratio','2.5000',{status:'within'}),cell('ratio','2.5000',{status:'partial'})]}]}});
  const calls=await factorSetup(page,{answer,factors:{...allFactors,covenants:['Cobertura de juros']}});
  await openImpact(page);
  await openTab(page,'Vários fatores');
  const form=page.getByRole('form',{name:'Cenário: Cenário combinado'});
  const fill=(name,value)=>form.locator(`[name="${name}"]`).fill(value);
  await fill('alternatives.0.label','Alta');await fill('alternatives.0.shock_pp','2');
  await form.getByLabel('Covenant').selectOption('Cobertura de juros');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  await expect(form.getByRole('alert')).toContainText('Para levar o cenário ao covenant');
  await form.getByLabel('Fórmula').selectOption('ebitda_over_denominator');
  await fill('covenant.ebitda_brl','10.000.000,00');await fill('covenant.denominator_brl','4.000.000,00');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  const out=page.getByTestId('scenario-result');
  await expect(out).toContainText('escolha o período da despesa declarada');
  await expect(out.getByRole('row',{name:/Cobertura de juros/})).toContainText(/Dentro do limite.*Conta parcial/s);
  await form.getByLabel('Período da despesa').selectOption('12');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  const row=out.getByRole('row',{name:/Cobertura de juros, com todos os fatores/});
  await expect(row).toContainText('juros em CDI dos próximos 12 meses; parcial: 1 operação ficou fora; não entra na conta: câmbio. Limite: pelo menos 2,00x');
  await expect(row).toContainText(/2,2727x Conta parcial\s*despesa de R\$\s4\.400\.000,00/);
  await expect(out).not.toContainText('escolha o período');
  expect(calls.at(-1).body.scenario).toEqual({alternatives:[{label:'Alta',shock_pp:'2'}],covenant:{covenant_title:'Cobertura de juros',form:'ebitda_over_denominator',ebitda_brl:'10.000.000,00',denominator_brl:'4.000.000,00',denominator_months:'12'}});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
  if(process.env.SHOTS)await out.screenshot({path:`${process.env.SHOTS}/covenant-fatores-${info.project.name}.png`});
});

const coverage={title:'Cobertura de juros',form:'ebitda_over_denominator',factor:'cdi'},leverage={title:'Alavancagem máxima',form:'denominator_over_ebitda',factor:'fx'};
const clauseFactors=(...clauses)=>({cdi:1,ipca:0,usd:0,covenants:clauses.map(row=>row.title),clauses});
const shockSteps=page=>page.getByTestId('impact-covenant-step');

test('Juros leva o choque ao covenant: alternativa, cláusula e fórmula já preenchidas; falta só o que a pessoa declara',async({page},info)=>{
  const calls=await factorSetup(page,{answer:combinedAnswer,factors:clauseFactors(leverage,coverage)});
  await openImpact(page);
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  const step=shockSteps(page);
  await expect(step).toContainText('O CDI muda a despesa financeira lida por “Cobertura de juros”. O índice ainda não foi calculado');
  if(process.env.SHOTS){await step.scrollIntoViewIfNeeded();await page.screenshot({path:`${process.env.SHOTS}/juros-covenant-${info.project.name}.png`});}
  await step.getByRole('button',{name:'Levar +1 p.p. ao covenant'}).click();
  await expect(page.getByRole('tab',{name:'Vários fatores'})).toHaveAttribute('aria-selected','true');
  const form=page.getByRole('form',{name:'Cenário: Cenário combinado'}),control=name=>form.locator(`[name="${name}"]`);
  await expect(page.getByTestId('scenario-brought')).toContainText('O choque do CDI veio da outra aba. Complete o covenant abaixo e calcule.');
  for(const [name,value] of [['alternatives.0.label','CDI +1 p.p.'],['alternatives.0.shock_pp','1'],['covenant.covenant_title','Cobertura de juros'],['covenant.form','ebitda_over_denominator']])await expect(control(name)).toHaveValue(value);
  await expect(control('covenant.ebitda_brl')).toBeFocused();
  if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/juros-covenant-form-${info.project.name}.png`,fullPage:true});
  await control('covenant.ebitda_brl').fill('10.000.000,00');await control('covenant.denominator_brl').fill('4.000.000,00');await control('covenant.denominator_months').selectOption('12');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  await expect(page.getByTestId('scenario-result')).toContainText('O que muda em cada cenário');
  expect(calls.at(-1).body.scenario).toEqual({alternatives:[{label:'CDI +1 p.p.',shock_pp:'1'}],covenant:{covenant_title:'Cobertura de juros',form:'ebitda_over_denominator',ebitda_brl:'10.000.000,00',denominator_brl:'4.000.000,00',denominator_months:'12'}});
  // Trocar de cláusula troca a fórmula que veio dela; a que a pessoa escolheu fica.
  await control('covenant.covenant_title').selectOption('Alavancagem máxima');await expect(control('covenant.form')).toHaveValue('denominator_over_ebitda');
  // Cláusula de dívida não tem período de despesa: o campo sai, a dica diz qual número informar e o que sobrou não vai no pedido.
  await expect(form.getByLabel('Período da despesa')).toBeHidden();await expect(form.getByLabel('Denominador declarado (R$)')).toHaveAccessibleDescription(/^A dívida que a cláusula lê\./);
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  await expect.poll(()=>calls.at(-1).body.scenario.covenant).toEqual({covenant_title:'Alavancagem máxima',form:'denominator_over_ebitda',ebitda_brl:'10.000.000,00',denominator_brl:'4.000.000,00'});
  await control('covenant.covenant_title').selectOption('Cobertura de juros');await expect(form.getByLabel('Período da despesa')).toHaveValue('12');
  await expect(form.getByLabel('Denominador declarado (R$)')).toHaveAccessibleDescription(/^A despesa financeira que a cláusula lê\./);
  await control('covenant.covenant_title').selectOption('Alavancagem máxima');
  await control('covenant.form').selectOption('ebitda_over_denominator');await control('covenant.covenant_title').selectOption('');await expect(control('covenant.form')).toHaveValue('ebitda_over_denominator');
  // De volta a Juros, o mesmo choque não vira uma segunda alternativa e o que foi declarado continua.
  await openTab(page,'Juros (CDI)');await step.getByRole('button',{name:'Levar +1 p.p. ao covenant'}).click();
  await expect(control('alternatives.1.shock_pp')).toHaveValue('');await expect(control('covenant.ebitda_brl')).toHaveValue('10.000.000,00');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
});

test('cenário nomeia a operação que ficou fora, diz o motivo e leva ao passo; data passada e quem só consulta não recebem o formulário',async({page},info)=>{
  const today=new Date().toISOString().slice(0,10),id=n=>`00000000-0000-4000-8000-0000000000e${n}`,gap=name=>`CDI — ${name}: falta o cronograma`;
  const cdi=(n,operation)=>({channel:'CDI',facility_id:id(n),contract_id:id(9),operation,text:'Falta declarar o cronograma: prazo, sistema e início.',steps:['terms'],gap:gap(operation)});
  const usd={partial:true,channel:'Câmbio',facility_id:id(3),contract_id:null,operation:'Financiamento em dólar',text:'O saldo entra na conta, mas o principal a vencer não: falta o cronograma de principal.',steps:['schedule_missing'],gap:'Câmbio — Financiamento em dólar: sem cronograma'};
  let as_of=today;
  await factorSetup(page,{factors:allFactors,answer:body=>body.scenario
    ?{...combinedAnswer,as_of,steps:[{...combinedAnswer.steps[0],coverage_gaps:[...combinedAnswer.steps[0].coverage_gaps,gap('Giro A'),gap('Giro B')],outside:[cdi(1,'Giro A'),cdi(2,'Giro B')]},{...combinedAnswer.steps[1],coverage_gaps:[usd.gap],outside:[usd]}]}
    :{...fxAnswer([usd.gap,'taxa oficial de outra data']),as_of,outside:[usd]}});
  const calculate=async(kind,label,fields)=>{
    await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=${kind}#fatores`);
    const form=page.getByRole('form',{name:`Cenário: ${label}`});
    for(const [name,value] of fields)await form.locator(`[name="${name}"]`).fill(value);
    await form.getByRole('button',{name:'Calcular cenário'}).click();
  };
  const outside=page.getByTestId('scenario-outside').filter({visible:true}),out=page.getByTestId('scenario-result');
  await calculate('fx','Câmbio (dólar)',[['rows.0.label','Dólar a 6,20'],['rows.0.rate','6,20']]);
  await expect(outside.getByRole('heading',{name:'1 operação não entrou por inteiro nesta conta'})).toBeVisible();
  await expect(outside).toContainText('Financiamento em dólar · O saldo entra na conta');
  await expect(outside.getByRole('link',{name:'Registrar cronograma: Financiamento em dólar'})).toHaveAttribute('href',new RegExp(`acao=registrar-cronograma.*#facility-${id(3)}$`));
  await expect(out).toContainText('O que ficou fora (1)');
  await calculate('combined','Cenário combinado',[['alternatives.0.label','Estresse'],['alternatives.0.shock_pp','2'],['alternatives.0.rate','6']]);
  await expect(outside.getByRole('heading',{name:'3 operações não entraram por inteiro nesta conta'})).toBeVisible();
  // Mesmo motivo é dito uma vez, com um botão por operação.
  await expect(outside.getByRole('listitem')).toHaveCount(2);
  await expect(outside.getByRole('listitem').first()).toContainText('Giro A e Giro B · CDI · Falta declarar o cronograma');
  await expect(outside.getByRole('link',{name:'Registrar termos: Giro B'})).toHaveText('Giro B');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
  if(process.env.SHOTS){await outside.scrollIntoViewIfNeeded();await page.screenshot({path:`${process.env.SHOTS}/fora-da-conta-${info.project.name}.png`});}
  await out.getByText('Juros e inflação: como foi calculado').click();
  await expect(out.getByRole('list',{name:'O que ficou fora'}).getByRole('listitem')).toHaveCount(1);
  as_of='2026-06-30';
  await calculate('fx','Câmbio (dólar)',[['rows.0.label','Dólar a 6,20'],['rows.0.rate','6,20']]);
  await expect(outside).toContainText('Financiamento em dólar');
  await expect(outside.getByRole('link')).toHaveCount(0);
});

test('sair do cenário para completar um registro deixa o caminho de volta, com o mesmo tipo e o que foi digitado; outra tela esquece',async({page},info)=>{
  const id='00000000-0000-4000-8000-0000000000e3',usd={partial:true,channel:'Câmbio',facility_id:id,contract_id:null,operation:'Financiamento em dólar',text:'O saldo entra na conta, mas o principal a vencer não: falta o cronograma de principal.',steps:['schedule_missing'],gap:'Câmbio — Financiamento em dólar: sem cronograma'};
  await factorSetup(page,{factors:allFactors,answer:()=>({...fxAnswer([usd.gap]),as_of:new Date().toISOString().slice(0,10),outside:[usd]})});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}#fatores`);
  // O tipo escolhido na tela entra no endereço: sem isso a volta abriria outro formulário.
  await page.getByLabel('Tipo de cenário').selectOption('fx');
  await expect(page).toHaveURL(new RegExp(`entidade=${ENT}&cenario=fx#fatores$`));
  const form=page.getByRole('form',{name:'Cenário: Câmbio (dólar)'});
  await form.locator('[name="rows.0.label"]').fill('Dólar a 6,20');await form.locator('[name="rows.0.rate"]').fill('6,20');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  const step=page.getByRole('link',{name:'Registrar cronograma: Financiamento em dólar'}),strip=page.getByTestId('return-strip');
  await step.click();
  await expect(page).toHaveURL(/portfolio\.html/);
  await expect(strip).toContainText('Você saiu de Cenários (');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
  if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/volta-${info.project.name}.png`});
  await strip.getByRole('link',{name:'Voltar ao cenário'}).click();
  await expect(page).toHaveURL(new RegExp(`entidade=${ENT}&cenario=fx#fatores$`));
  await expect(form.locator('[name="rows.0.rate"]')).toHaveValue('6,20');
  await expect(strip).toHaveCount(0);
  // De volta ao estudo o caminho já foi usado: abrir a Carteira depois não o mostra.
  await expect.poll(()=>page.evaluate(()=>sessionStorage.getItem('arandu-volta'))).toBeNull();
  await page.goto('/finance/portfolio.html');
  await expect(page.locator('#view')).toHaveAttribute('aria-busy','false');
  await expect(strip).toHaveCount(0);
});

const fxAnswer=(gaps=[])=>({kind:'fx',as_of:'2026-06-30',status:'calculated',reason:null,coverage:'complete',coverage_gaps:gaps,blocks:[{type:'table',title:'Tradução cambial por cenário (US$ → R$)',basis:'simulated',
  columns:[{key:'scenario',label:'Cenário'},{key:'balance',label:'Saldo em R$',align:'end'}],rows:[{scenario:'Dólar a 6,20',balance:'R$ 2.790.000,00'}]}],sources:[]});
test('Câmbio leva o cenário de dólar ao covenant que lê a dívida; cláusula de juros, taxa não lida e covenant de unidade são explicados',async({page},info)=>{
  let gaps=[],factors={...clauseFactors(leverage,coverage),usd:1};
  const calls=await factorSetup(page,{answer:body=>body.scenario?combinedAnswer:fxAnswer(gaps)});
  await page.route('**/api/finance/economic-scenarios?**',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,as_of:'2026-06-30',factors})}));
  const step=page.getByTestId('fx-covenant-step'),form=kind=>page.getByRole('form',{name:`Cenário: ${kind}`}),control=name=>form('Cenário combinado').locator(`[name="${name}"]`);
  const run=async()=>{await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=fx`);const fx=form('Câmbio (dólar)');await fx.locator('[name="rows.0.label"]').fill('Dólar a 6,20');await fx.locator('[name="rows.0.rate"]').fill('6,20');await fx.getByRole('button',{name:'Calcular cenário'}).click();};
  await run();
  await expect(step).toContainText('O dólar muda a dívida lida por “Alavancagem máxima”. O índice ainda não foi calculado: falta informar o EBITDA e a dívida.');
  if(process.env.SHOTS){await step.scrollIntoViewIfNeeded();await page.screenshot({path:`${process.env.SHOTS}/dolar-covenant-${info.project.name}.png`});}
  await step.getByRole('button',{name:'Levar “Dólar a 6,20” ao covenant'}).click();
  await expect(page.getByTestId('scenario-brought')).toContainText('O cenário de câmbio veio preenchido. Complete o covenant abaixo e calcule.');
  for(const [name,value] of [['alternatives.0.label','Dólar a 6,20'],['alternatives.0.rate','6,20'],['covenant.covenant_title','Alavancagem máxima'],['covenant.form','denominator_over_ebitda']])await expect(control(name)).toHaveValue(value);
  await expect(control('covenant.ebitda_brl')).toBeFocused();
  await control('covenant.ebitda_brl').fill('10.000.000,00');await control('covenant.denominator_brl').fill('25.000.000,00');
  await form('Cenário combinado').getByRole('button',{name:'Calcular cenário'}).click();
  await expect(page.getByTestId('scenario-result')).toContainText('O que muda em cada cenário');
  expect(calls.at(-1).body.scenario).toEqual({alternatives:[{label:'Dólar a 6,20',rate:'6,20'}],covenant:{covenant_title:'Alavancagem máxima',form:'denominator_over_ebitda',ebitda_brl:'10.000.000,00',denominator_brl:'25.000.000,00'}});
  // Sem a taxa oficial, o índice não teria a variação da dívida: a tela diz antes de pedir os valores.
  gaps=['taxa oficial do dólar não lida para esta data de corte: sem variação contra a base'];await run();
  await expect(step).toContainText('a taxa oficial desta data de corte não foi lida');await expect(step.getByRole('button')).toHaveCount(0);
  gaps=[];factors={...clauseFactors(coverage),usd:1};await run();
  await expect(step).toContainText('“Cobertura de juros”: a cláusula lê a despesa financeira');await expect(step.getByRole('button')).toHaveCount(0);
  factors={...clauseFactors(),usd:1,unit_clauses:[{id:'00000000-0000-4000-8000-0000000000c9',title:'Dívida da filial',entity_id:ENT,unit:'Campinas'}]};await run();
  await expect(step.getByRole('link',{name:'Dívida da filial (Campinas)'})).toHaveAttribute('href',/clausula=00000000-0000-4000-8000-0000000000c9/);
  factors={...clauseFactors(),usd:1};await run();await expect(step.getByRole('link',{name:'Registrar covenant'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
});

// A dívida da cláusula já está na carteira: o cenário a oferece com o alcance da cláusula, e só a leva quando a pessoa pede (ARA-51).
async function registeredDebt(page,{currency='BRL',total='41300000.00'}={}){
  const asked=[];
  await page.route('**/api/finance/registered-debt?**',route=>{const q=new URL(route.request().url()).searchParams;asked.push([q.get('legal_entity_id'),q.get('on')]);
    return route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,registry:{on:q.get('on'),scope:'entity',status:'complete',movements_read:true,group_level:0,guarantees:[],missing:[],oldest:q.get('on'),newest:q.get('on'),
      currencies:[{currency,total,operations:1}],operations:[{facility_id:FAC,operation:'Capital de giro',legal_entity_id:ENT,currency,amount:total,balance_as_of:q.get('on')}]}})});});
  return asked;
}
test('cenário combinado: a dívida da cláusula vem da carteira no alcance dela, sai ao trocar de cláusula e volta ao recarregar',async({page},info)=>{
  const net={...leverage,debt:{net:true,part:'all',said:'Dívida líquida',entity:null}},gross={title:'Endividamento da empresa',form:'denominator_over_ebitda',factor:'fx',debt:{net:false,part:'all',said:'Dívida bruta',entity:ENT}};
  const calls=await factorSetup(page,{answer:combinedAnswer,factors:clauseFactors(net,gross,{...coverage,debt:null})}),asked=await registeredDebt(page);
  await openImpact(page);await openTab(page,'Vários fatores');
  const form=page.getByRole('form',{name:'Cenário: Cenário combinado'}),control=name=>form.locator(`[name="${name}"]`),known=form.getByTestId('registered-debt');
  await expect(known).toHaveCount(0);
  await control('covenant.covenant_title').selectOption('Alavancagem máxima');
  await known.getByRole('button',{name:/^Ver a dívida registrada em/}).click();await expect(known).toContainText(/R\$\s41\.300\.000,00 em 1 operação na carteira/);
  // Enter no campo da referência usa o valor; não calcula o cenário em volta.
  const cash=known.getByLabel(/^Caixa a descontar/);await cash.fill('1.300.000,00');await cash.press('Enter');
  await expect(control('covenant.denominator_brl')).toHaveValue('40.000.000,00');await expect(control('covenant.ebitda_brl')).toBeFocused();expect(calls).toHaveLength(0);
  if(process.env.SHOTS)await form.screenshot({path:`${process.env.SHOTS}/divida-no-cenario-${info.project.name}.png`});
  // Outra cláusula, outra dívida: o valor trazido sai. O que a pessoa digitou fica.
  await control('covenant.covenant_title').selectOption('Endividamento da empresa');await expect(control('covenant.denominator_brl')).toHaveValue('');
  await known.getByRole('button').click();await expect(known.getByLabel(/^Caixa/)).toHaveCount(0);await known.getByRole('button',{name:'Usar esta dívida'}).click();
  await expect(control('covenant.denominator_brl')).toHaveValue('41.300.000,00');
  const day=await page.locator('[name="as_of"]').first().inputValue();expect(asked).toEqual([[null,day],[ENT,day]]);
  await control('covenant.ebitda_brl').fill('20.000.000,00');await control('alternatives.0.ebitda_pct').fill('-10');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  await expect.poll(()=>calls.at(-1)?.body.scenario.covenant).toEqual({covenant_title:'Endividamento da empresa',form:'denominator_over_ebitda',ebitda_brl:'20.000.000,00',denominator_brl:'41.300.000,00'});
  await page.reload();await openTab(page,'Vários fatores');await expect(control('covenant.denominator_brl')).toHaveValue('41.300.000,00');await expect(known.getByRole('button',{name:/^Ver a dívida registrada em/})).toBeVisible();
  await control('covenant.denominator_brl').fill('39.000.000,00');await control('covenant.covenant_title').selectOption('Cobertura de juros');
  await expect(known).toHaveCount(0);await expect(control('covenant.denominator_brl')).toHaveValue('39.000.000,00');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
});

test('link da cláusula abre o cenário com covenant, fórmula e os valores digitados no painel, que valem uma vez e não passam pelo endereço',async({page})=>{
  const [LEV,COV,GONE]=['c1','c2','c3'].map(end=>`00000000-0000-4000-8000-0000000000${end}`);
  const factors={...clauseFactors({...leverage,ids:[LEV]},{...coverage,ids:[COV]}),usd:1},link=id=>`/finance/economic-impact.html?entidade=${ENT}&cenario=combined&clausula=${id}`;
  const calls=await factorSetup(page,{answer:combinedAnswer,factors});
  const form=page.getByRole('form',{name:'Cenário: Cenário combinado'}),control=name=>form.locator(`[name="${name}"]`),note=page.getByTestId('scenario-brought');
  const carry=(obligation,values)=>page.evaluate(kept=>sessionStorage.setItem('arandu-clausula',JSON.stringify(kept)),{obligation,values});
  await openImpact(page);await carry(LEV,{ebitda_brl:'42.000.000,00',denominator_brl:'96.000.000,00'});
  await page.goto(link(LEV));
  await expect(note).toContainText('Covenant “Alavancagem máxima” escolhido. Diga o que muda em ao menos uma alternativa e calcule.');
  for(const [name,value] of [['covenant.covenant_title','Alavancagem máxima'],['covenant.form','denominator_over_ebitda'],['covenant.ebitda_brl','42.000.000,00'],['covenant.denominator_brl','96.000.000,00']])await expect(control(name)).toHaveValue(value);
  await expect(control('alternatives.0.rate')).toBeFocused();
  await control('alternatives.0.ebitda_pct').fill('-10');await form.getByRole('button',{name:'Calcular cenário'}).click();
  await expect(page.getByTestId('scenario-result')).toContainText('O que muda em cada cenário');
  expect(calls.at(-1).body.scenario.covenant).toEqual({covenant_title:'Alavancagem máxima',form:'denominator_over_ebitda',ebitda_brl:'42.000.000,00',denominator_brl:'96.000.000,00'});
  expect(await page.evaluate(()=>sessionStorage.getItem('arandu-clausula'))).toBeNull();
  // Recarregar mantém o que foi declarado. Quem trocou de covenant não volta à cláusula do link.
  await page.reload();await expect(note).toBeVisible();await expect(control('covenant.denominator_brl')).toHaveValue('96.000.000,00');
  await control('covenant.covenant_title').selectOption('Cobertura de juros');await control('covenant.denominator_brl').fill('4.000.000,00');
  await expect(page).not.toHaveURL(/clausula=/);await expect(page).toHaveURL(/cenario=combined/);
  await page.reload();await expect(control('covenant.covenant_title')).toHaveValue('Cobertura de juros');await expect(control('covenant.denominator_brl')).toHaveValue('4.000.000,00');
  await page.goto(link(LEV));await expect(control('covenant.denominator_brl')).toHaveValue('');
  // Outra cláusula: a dívida declarada para a primeira não vira a despesa financeira desta. O EBITDA é o mesmo número.
  await page.goto(link(COV));
  await expect(note).toContainText('Covenant “Cobertura de juros” escolhido. Diga o que muda em ao menos uma alternativa, informe os valores declarados e calcule.');
  await expect(control('covenant.form')).toHaveValue('ebitda_over_denominator');await expect(control('covenant.denominator_brl')).toHaveValue('');await expect(control('covenant.ebitda_brl')).toHaveValue('42.000.000,00');
  // Valores guardados para uma cláusula não entram em outra; cláusula fora do recorte é dita, e nada é escolhido no lugar dela.
  await carry(LEV,{ebitda_brl:'1,00',denominator_brl:'1,00'});await page.goto(link(COV));await expect(note).toBeVisible();await expect(control('covenant.denominator_brl')).toHaveValue('');
  await page.goto(link(GONE));await expect(note).toContainText('A cláusula do link não está ativa nesta empresa nem no nível do grupo.');
  // Sem dívida em dólar não há campo do dólar: o foco vai para o EBITDA, que move este índice.
  await factorSetup(page,{factors:{...factors,usd:0}});await page.goto(link(LEV));await expect(control('alternatives.0.ebitda_pct')).toBeFocused();
  await factorSetup(page,{factors:{...factors,clauses:null}});await page.goto(link(LEV));await expect(note).toContainText('As cláusulas não puderam ser lidas agora. Escolha o covenant abaixo.');
  // Leitura fora do ar: a tela diz que não conferiu, nas abas de CDI e no cenário, e a cláusula do link espera a próxima leitura.
  await factorSetup(page,{factors});let down=true;
  await page.route(/\/api\/finance\/economic-scenarios\?/,(route)=>down?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Serviço temporariamente indisponível.'})}):route.fallback());
  await page.goto(link(LEV));const unread=page.getByTestId('scenario-unread');
  await expect(unread).toContainText('Não foi possível ler agora o que está registrado para esta empresa.');await expect(note).toHaveCount(0);
  await openTab(page,'Juros (CDI)');const noCdi=page.getByTestId('impact-no-cdi').filter({visible:true});
  await expect(noCdi).toContainText('Não foi possível conferir agora se há operação em CDI nesta empresa. O cálculo dirá se falta algo.');
  down=false;await noCdi.getByRole('button',{name:'Ler de novo'}).click();await expect(noCdi).toHaveCount(0);
  await openTab(page,'Vários fatores');await expect(unread).toHaveCount(0);await expect(note).toContainText('Covenant “Alavancagem máxima” escolhido.');await expect(control('covenant.form')).toHaveValue('denominator_over_ebitda');
  // A resposta veio, mas sem as operações: também é leitura que falta, e a tela diz e deixa ler de novo.
  down=true;await page.route(/\/api\/finance\/economic-scenarios\?/,(route)=>down?route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,as_of:'2026-06-30',factors:{...factors,cdi:null,ipca:null,usd:null}})}):route.fallback());
  await page.reload();await expect(unread).toContainText('Não foi possível ler agora o que está registrado para esta empresa.');
  await openTab(page,'Juros (CDI)');await expect(noCdi).toContainText('Não foi possível conferir agora se há operação em CDI nesta empresa.');
  down=false;await noCdi.getByRole('button',{name:'Ler de novo'}).click();await expect(noCdi).toHaveCount(0);await openTab(page,'Vários fatores');await expect(unread).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
});

test('covenant de unidade: a empresa diz que ele existe e leva ao cenário na unidade; leitura que falha não vira ausência',async({page})=>{
  const UNIT='00000000-0000-4000-8000-0000000000e8',id=(n)=>`00000000-0000-4000-8000-0000000000a${n}`;
  const clause=(n)=>({id:id(n),title:`Dívida em dólar / EBITDA ${n}`,entity_id:UNIT,unit:'Campinas'});
  const none={cdi:1,unconfirmed:0,ipca:0,usd:0,covenants:[],clauses:[],group:null,units:null},note=page.getByTestId('unit-clauses');
  await factorSetup(page,{factors:{...none,unit_clauses:[clause(1)]}});
  // Sem covenant da empresa, o cenário de EBITDA não abre, mas a tela não para em "nenhum".
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=covenant#fatores`);
  await expect(page.getByText('Nenhum covenant financeiro ativo registrado nesta entidade.')).toBeVisible();
  await expect(note).toContainText('Há 1 covenant numa unidade desta empresa.');
  const go=note.getByRole('link',{name:'Dívida em dólar / EBITDA 1 (Campinas)'});
  await expect(go).toHaveAttribute('href',new RegExp(`entidade=${UNIT}&cenario=combined&clausula=${id(1)}`));
  // Vários: três links e o resto em Covenants. Em cenário que não usa covenant, nada aparece.
  await factorSetup(page,{factors:{...none,unit_clauses:[1,2,3,4,5].map(clause)}});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=combined#fatores`);
  await expect(page.getByRole('form',{name:/^Cenário: /})).toBeVisible();
  await expect(note).toContainText('Há 5 covenants em unidades desta empresa.');await expect(note.getByRole('link')).toHaveCount(4);
  await expect(note.getByRole('link',{name:'Ver os outros 2 em Covenants'})).toBeVisible();
  if(page.viewportSize().width<=640)expect((await note.getByRole('link').first().boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
  await page.locator('[name=scenario_kind]').selectOption('ipca');await expect(note).toHaveCount(0);
  await factorSetup(page,{factors:{...none,unit_clauses:null}});await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=covenant#fatores`);
  await expect(note).toHaveText('Não foi possível conferir se há covenants nas unidades desta empresa ou na empresa acima dela.');
});

test('covenant da empresa: na unidade, a tela diz que ele existe e leva ao cenário na empresa',async({page})=>{
  const COMPANY='00000000-0000-4000-8000-0000000000e7',CLAUSE='00000000-0000-4000-8000-0000000000a1',note=page.getByTestId('unit-clauses');
  await factorSetup(page,{factors:{cdi:1,unconfirmed:0,ipca:0,usd:0,covenants:[],clauses:[],group:null,units:null,unit_clauses:[],company_clauses:[{id:CLAUSE,title:'Dívida líquida / EBITDA',entity_id:COMPANY,company:'Vitta Logística'}]}});
  for(const kind of ['covenant','combined']){
    await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=${kind}#fatores`);
    await expect(note).toContainText('Há 1 covenant da empresa desta unidade. O índice dele conta a dívida da empresa inteira, com a desta unidade');
    await expect(note.getByRole('link',{name:'Dívida líquida / EBITDA (Vitta Logística)'})).toHaveAttribute('href',new RegExp(`entidade=${COMPANY}&cenario=combined&clausula=${CLAUSE}`));
  }
  expect(await note.innerText()).not.toMatch(UUID);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
});

test('EBITDA e covenants: a fórmula vem da cláusula escolhida e muda com ela; a de cláusula que não diz é da pessoa',async({page})=>{
  await factorSetup(page,{factors:clauseFactors(leverage,coverage,{title:'Liquidez corrente',form:null,factor:null})});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=covenant#fatores`);
  const form=page.getByRole('form',{name:'Cenário: EBITDA e covenants'}),title=form.getByLabel('Covenant'),formula=form.locator('[name=form]');
  await expect(form).toContainText('Vem da cláusula registrada, quando o texto dela diz qual é. Confira.');
  await title.selectOption('Alavancagem máxima');await expect(formula).toHaveValue('denominator_over_ebitda');
  await title.selectOption('Cobertura de juros');await expect(formula).toHaveValue('ebitda_over_denominator');
  await title.selectOption('Liquidez corrente');await expect(formula).toHaveValue('');
  await formula.selectOption('denominator_over_ebitda');await title.selectOption('');await expect(formula).toHaveValue('denominator_over_ebitda');
  await title.selectOption('Cobertura de juros');await expect(formula).toHaveValue('ebitda_over_denominator');
});

test('Comparar choques leva até três ao covenant sem apagar o que já estava lá; cláusula de dívida e falta de covenant são explicadas',async({page})=>{
  await factorSetup(page,{answer:combinedAnswer,factors:clauseFactors(coverage)});
  await openImpact(page);
  await openTab(page,'Vários fatores');
  const form=page.getByRole('form',{name:'Cenário: Cenário combinado'}),control=name=>form.locator(`[name="${name}"]`);
  await control('alternatives.0.label').fill('EBITDA menor');await control('alternatives.0.ebitda_pct').fill('-20');
  await openTab(page,'Comparar choques');
  await page.locator('[name="compare_shocks"]').fill('-1; 1; 2');await page.getByRole('button',{name:/^Comparar/}).click();
  await shockSteps(page).getByRole('button',{name:'Levar 3 choques ao covenant'}).click();
  await expect(control('alternatives.0.label')).toHaveValue('EBITDA menor');await expect(control('alternatives.0.shock_pp')).toHaveValue('');
  await expect(control('alternatives.1.shock_pp')).toHaveValue('-1');await expect(control('alternatives.2.shock_pp')).toHaveValue('1');
  await expect(page.getByTestId('scenario-brought')).toContainText('As 3 alternativas já estavam preenchidas. Apague uma para levar +2 p.p. ao covenant.');
  await factorSetup(page,{factors:clauseFactors(leverage)});await openImpact(page);
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  await expect(shockSteps(page)).toContainText('Este choque não muda o índice.');await expect(shockSteps(page).getByRole('button')).toHaveCount(0);
  await factorSetup(page,{factors:clauseFactors()});await openImpact(page);
  await page.getByRole('button',{name:'Calcular impacto'}).click();
  await expect(shockSteps(page).getByRole('link',{name:'Registrar covenant'})).toHaveAttribute('href',new RegExp(`/finance/covenants.html\\?entidade=${ENT}`));
});

test('cenário combinado: só pergunta o que a entidade tem e avisa quando guarda só parte',async({page})=>{
  await factorSetup(page,{answer:combinedAnswer,factors:{cdi:1,ipca:0,usd:0,covenants:[]},stepStatus:body=>body.tool==='compare_fx_scenarios'?503:200});
  await openImpact(page);
  await openTab(page,'Vários fatores');
  const form=page.getByRole('form',{name:'Cenário: Cenário combinado'});
  await expect(form).toContainText('inflação (nenhuma operação em IPCA); câmbio (nenhuma operação em dólar); EBITDA (nenhum covenant financeiro ativo)');
  await expect(form.locator('[name$="rate"],[name$="ipca_annual_pct"],[name$="ebitda_pct"]')).toHaveCount(0);
  await form.locator('[name="alternatives.0.shock_pp"]').fill('1');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  await page.getByRole('button',{name:'Guardar cenário'}).click();
  await expect(page.getByTestId('scenario-result')).toContainText('A investigação foi criada com 1 de 2 cálculos');
});

// O plano da resposta simulada sai do mesmo motor e do mesmo módulo que o servidor usa: parcela de R$ 700 mil em agosto e juros sem cálculo.
const declaredAmount=(value)=>value===undefined?null:Number(value).toFixed(2);
function liquidityAnswer({args},query,{fixedRate=null,bySchedule=false}={}){
  const asOf=query.get('as_of');
  // Com `bySchedule`, a proposta quita o financiamento pelo cronograma dele, porque ninguém calculou os juros.
  // Com `fixedRate`, o financiamento é prefixado e a taxa está no cadastro.
  const booked=[{facility_id:FAC,currency:'BRL',status:'available',outstanding:750000,cashflows:[{due_on:'2026-08-15',principal_cents:70000000},{due_on:'2026-10-15',principal_cents:5000000}]}];
  const fixed=fixedRate?fixedRateChannel({asOf,basis:args.fixed_rate_basis??null,active:[{id:FAC,name:'Financiamento sintético',currency:'BRL',indexer:'pre',rate_pct_year:fixedRate}],declared:booked}):null;
  const project=(study=null,worse=false)=>liquidityPosition({asOf,horizonMonths:args.horizon_months,active:[{id:FAC,name:'Financiamento sintético',currency:'BRL'}],cdi:{facility_ids:[],periods:[]},ipca:{facility_ids:[],periods:[]},fixed,
    declared:[{facility_id:FAC,currency:'BRL',status:'available',cashflows:[{due_on:'2026-08-15',principal:700000,principal_cents:70000000},{due_on:'2026-10-15',principal:50000,principal_cents:5000000}]}],
    cash:args.cash_brl===undefined?null:{amount:declaredAmount(args.cash_brl),source:args.cash_source},inflow:args.inflow_monthly_brl===undefined?null:{amount:worse?droppedInflow(declaredAmount(args.inflow_monthly_brl),args.inflow_drop_pct):declaredAmount(args.inflow_monthly_brl),source:args.inflow_source},
    outflows:args.outflow_source?{source:args.outflow_source}:null,minimumCash:declaredAmount(args.minimum_cash_brl),otherInterestMonthly:declaredAmount(args.other_interest_monthly_brl),
    events:(args.events??[]).map(event=>({month:event.month,label:event.label,inflow:declaredAmount(event.inflow_brl),outflow:declaredAmount(event.outflow_brl)})).concat(study?.events??[]),hypothesis:study?.hypothesis??null});
  const position=project(),projectWorse=args.inflow_drop_pct?(study)=>project(study,true):null,stressed=projectWorse?.();
  // Perda de instituição: o financiamento sintético é da Alfa; a Beta só tem operação em dólar.
  const flows=[{due_on:'2026-08-15',principal:70000000n,interest:0n},{due_on:'2026-10-15',principal:5000000n,interest:0n}];
  const operationsOf={'Banco Sintético Alfa':[{facility_id:FAC,operation:'Financiamento sintético',channel:'declared',flows},{facility_id:'00000000-0000-4000-8000-0000000000f8',operation:'Linha sintética',skipped:'not_covered'}],'Banco Sintético Beta':[{facility_id:'00000000-0000-4000-8000-0000000000f7',operation:'Loan sintético',skipped:'other_currency'}]};
  const losses=args.line_loss?args.line_loss.institutions.map(institution=>({institution,provider_id:BOARD.by_currency[0].institutions.find(row=>row.name===institution).provider_id,unused_limit:institution.endsWith('Alfa')?{amount:'300000.00',lines:1,unknown:0}:null,operations:operationsOf[institution]})):null;
  const line_loss=losses?lineLossPlans({month:args.line_loss.month,project,projectStressed:projectWorse,losses}):null;
  const funding=args.funding?proposalPlans({chosen:args.funding.proposal_ids.map(id=>[...OFFERS,REAL_OFFER].find(row=>row.id===id)),asOf,receivedOn:args.funding.received_on,settles:bySchedule?{facility_id:FAC,operation:'Financiamento sintético',channel:'declared',flows,amount:declaredAmount(args.funding.settles.amount_brl),interest_note:settlementInterestNote({operation:'Financiamento sintético',on:args.funding.received_on,declaredInterest:Boolean(args.other_interest_monthly_brl),others:0})}:null,annualDiPct:'14.9000',annualIpca:{value:'4.4300',from:'2025-06',through:'2026-05'},project,loss:losses?{month:args.line_loss.month,...losses[0]}:null,stress:projectWorse?{project:projectWorse,annualDiPct:'14.9000',settles:null}:null}):null;
  // Quitação: o texto sai do módulo do servidor; a operação sintética ainda deve R$ 395.000,00 de principal na data.
  const quit=args.funding?.settles;if(quit&&!bySchedule)funding.settles={operation:'Giro sintético CDI',amount:declaredAmount(quit.amount_brl),reading:settlementReading({amount:declaredAmount(quit.amount_brl),principal:39500000n,on:args.funding.received_on})};
  return {kind:'liquidity',as_of:asOf,status:'calculated',reason:null,coverage:'declared_premises',coverage_gaps:['tarifas não são projetadas'],blocks:[],
    sources:[{source_id:'x',label:'Calendário de liquidez',basis:'simulated',href:'/finance/portfolio.html'}],plan:liquidityPlan({as_of:asOf,horizon_months:args.horizon_months,...position,tight_months:monthDues({asOf,months:position.months,position:position.position,otherInterestMonthly:declaredAmount(args.other_interest_monthly_brl),operations:[{facility_id:FAC,operation:'Financiamento sintético',flows:fixed?.flows?.[FAC]??booked[0].cashflows.map(flow=>({due_on:flow.due_on,principal:BigInt(flow.principal_cents),interest:null}))}]}),events:args.events??[],...(stressed?{scenario:{cdi_shock_pp:null,inflow_drop_pct:args.inflow_drop_pct,position:stressed.position,months:stressed.months}}:{}),...(funding?{funding}:{}),...(line_loss?{line_loss}:{})})};
}
// Dívida por instituição como a rota a entrega, na ordem do saldo.
const holder=(n,name,outstanding,share_bps)=>({provider_id:`00000000-0000-4000-8000-000000000c0${n}`,name,operations:1,without_balance:outstanding===null?1:0,outstanding,share_bps,due_12m:null,undated:null,next_due_on:null});
const BOARD={by_currency:[{currency:'BRL',institutions:[holder(1,'Banco Sintético Alfa','750000.00',10000),holder(2,'Banco Sintético Beta',null,null)]},{currency:'USD',institutions:[holder(3,'Global Sintético','900000.00',10000)]}],relations:[]};
const boardRoute=async(page)=>{const reads=[];await page.route(/\/api\/finance\/counterparties/,async route=>{reads.push(new URL(route.request().url()).searchParams.get('legal_entity_id'));await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,...BOARD})});});return reads;};
// Propostas como a rota as entrega; o plano de cada uma sai do módulo do servidor.
const OFFER_RFQ='00000000-0000-4000-8000-000000000a01';
const offer=(n,provider,terms)=>{const problem=proposalCashflowProblem(terms);return {id:`00000000-0000-4000-8000-000000000b0${n}`,rfq_id:OFFER_RFQ,rfq_title:'Capital de giro 2027',provider,version:1,recorded_by_company:false,currency:'BRL',terms,terms_text:proposalTermsText(terms),problem:problem?proposalCashflowText(problem):null,can_ask:problem?.reason==='terms_missing',valid_until:terms.valid_until??null,contracting_days:terms.contracting_days??null,amount:Number(terms.offered_amount).toFixed(2)};};
const OFFERS=[
  offer(1,'Banco Sintético Alfa',{offered_amount:1000000,index:'pre',interest_rate_month:1.5,term_months:24,grace_months:0,amortization:'price',fees_amount:10000}),
  offer(2,'Banco Sintético Beta',{offered_amount:1200000,index:'cdi',index_spread:3.1,term_months:12,grace_months:3,amortization:'sac'}),
  offer(3,'Fintech Sintética Gama',{offered_amount:900000,index:'cdi',term_months:12})
];
const REAL_OFFER=offer(4,'Gestora Sintética Delta',{offered_amount:1500000,index:'ipca',index_spread:6.5,term_months:24,grace_months:0,amortization:'sac',fees_amount:0});
const offersRoute=async(page,{proposals=OFFERS,operations=[{facility_id:FAC,name:'Giro sintético CDI',outstanding:'400000.00',balance_as_of:'2026-06-25'}],status=200}={})=>{
  const reads=[];
  await page.route(/\/api\/finance\/economic-scenarios\/proposals/,async route=>{reads.push(route.request().url());await route.fulfill({status:reads.length>1?200:status,contentType:'application/json',body:JSON.stringify({ok:true,as_of:'2026-06-30',proposals:proposals.map(({terms,currency,...row})=>row),operations,truncated:false})});});
  return reads;
};

// ARA-51: o plano é de uma empresa. A dívida sem empresa fica fora dele e a pessoa precisa saber antes de ler o saldo.
test('liquidez: dívida no nível do grupo aparece ao lado do plano, uma vez, com o caminho para o grupo',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const above='1 operação no nível do grupo, sem uma empresa específica, fica fora desta leitura: R$ 6.000.000,00 de saldo.';
  const units='2 operações em unidades desta empresa (Campinas e Recife) ficam fora desta leitura: R$ 750.000,00 de saldo; 1 sem saldo registrado.';
  await factorSetup(page,{answer:(...input)=>{const result=liquidityAnswer(...input);return {...result,coverage_gaps:[...result.coverage_gaps,above,units]};}});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity`);
  const out=page.getByTestId('liquidity-result'),note=out.getByTestId('group-level-debt');
  await expect(note).toBeVisible();
  await expect(note).toContainText(/1 operação no nível do grupo.*R\$\s6\.000\.000,00 de saldo\./);
  await expect(note.getByRole('link',{name:'Ver o grupo'})).toHaveAttribute('href',/twin\.html\?entidade=grupo#estrutura$/);
  // As unidades da empresa também ficam fora do plano, e a Carteira soma as duas.
  const unit=out.getByTestId('unit-level-debt');
  await expect(unit).toContainText(/2 operações em unidades desta empresa \(Campinas e Recife\).*R\$\s750\.000,00 de saldo; 1 sem saldo registrado\./);
  await expect(unit.getByRole('link')).toHaveAttribute('href',new RegExp(`portfolio\\.html\\?entidade=${ENT}$`));
  await out.getByText(/^O que ficou fora e as fontes/).click();
  await expect(out.getByText(/no nível do grupo/)).toHaveCount(1);
  await expect(out.getByText(/em unidades desta empresa/)).toHaveCount(1);
});

test('plano de caixa: sair para completar um dado e voltar não perde o que foi digitado; é de uma empresa só e de uma data só',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const calls=await factorSetup(page,{answer:liquidityAnswer});
  const plan=`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity`,form=page.getByRole('form',{name:'Premissas de liquidez'}),note=page.getByTestId('plan-memory');
  await page.goto(plan);
  await expect(page.getByTestId('liquidity-result').getByRole('note')).toBeVisible();
  // Sem nada digitado não há o que lembrar.
  await expect(note).toHaveCount(0);
  await form.locator('[name=cash_brl]').fill('1.000.000');
  await form.locator('[name=cash_source]').fill('Saldo dos bancos em 30/06');
  await form.locator('[name=inflow_monthly_brl]').fill('50.000,00');
  await form.getByText('Recebimentos e gastos de um mês').click();
  await form.getByRole('button',{name:'Adicionar recebimento ou gasto'}).click();
  await form.getByLabel('Descrição 1').fill('Imposto anual');
  await form.getByLabel('Valor em reais 1').fill('500.000');
  await form.getByLabel('Mês 1').selectOption({label:'ago/2026'});
  await page.goto(`/finance/calendar.html?entidade=${ENT}`);
  await page.goto(plan);
  await expect(note).toContainText('Premissas que você deixou neste plano, nesta aba do navegador.');
  await expect(form.locator('[name=cash_brl]')).toHaveValue('1.000.000');
  await expect(form.locator('[name=inflow_monthly_brl]')).toHaveValue('50.000,00');
  await expect(form.getByLabel('Descrição 1')).toHaveValue('Imposto anual');
  await expect(form.getByLabel('Mês 1')).toHaveValue('2026-08');
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  // Outra empresa, ou outra pessoa na mesma aba, não recebe o caixa desta.
  expect(await page.evaluate(()=>Object.keys(JSON.parse(sessionStorage.getItem('arandu-plano-caixa'))))).toEqual([`u1:${ORG}:${ENT}`]);
  let person='u2';
  await page.route('**/api/finance/members*',(route)=>route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,rows:[{user_id:person,role:'admin'}],viewer_id:person})}));
  await page.goto(plan);
  await expect(form.locator('[name=cash_brl]')).toHaveValue('');
  await expect(note).toHaveCount(0);
  person='u1';
  // No dia seguinte, com a aba aberta: o caixa era o de ontem, então não entra na conta calado.
  const sent=calls.length;
  await page.clock.setFixedTime(new Date('2026-07-01T15:00:00Z'));
  await page.goto(plan);
  await expect(page.locator('[name=as_of]')).toHaveValue('2026-07-01');
  await expect(note).toContainText(/O caixa ficou de fora: R\$\s1\.000\.000 era o de 30 de jun de 2026/);
  await expect(form.locator('[name=cash_brl]')).toHaveValue('');
  await expect(form.locator('[name=inflow_monthly_brl]')).toHaveValue('50.000,00');
  for(const call of calls.slice(sent))expect(JSON.stringify(call.body.args)).not.toContain('1000000');
  await note.getByRole('button',{name:'Começar do zero'}).click();
  await expect(note).toHaveCount(0);
  await expect(form.locator('[name=inflow_monthly_brl]')).toHaveValue('');
  await expect(form.getByLabel('Descrição 1')).toHaveCount(0);
  await page.reload();
  await expect(form.locator('[name=cash_brl]')).toHaveValue('');
  await expect(note).toHaveCount(0);
});

test('liquidez: o calendário da dívida abre sozinho; o saldo só sai com as premissas e a fonte, e guardar refaz a conta',async({page},info)=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const calls=await factorSetup(page,{answer:liquidityAnswer});
  // Chega pelo link da aba Vencimentos do Twin ou do calendário, já na aba certa.
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity`);
  await expect(page.getByRole('tab',{name:'Liquidez'})).toHaveAttribute('aria-selected','true');
  const out=page.getByTestId('liquidity-result');
  const plan=out.getByRole('table',{name:'Plano mês a mês'});
  // Sem premissa há o que a dívida leva, sem saldo inventado, e o que falta para ele.
  await expect(plan.getByRole('row').filter({hasText:'ago/2026'})).toContainText('R$ 700.000,00');
  await expect(plan.getByRole('columnheader',{name:/Saldo/})).toHaveCount(0);
  await expect(out.getByRole('note')).toContainText('o caixa na data de corte, com a fonte');
  await expect(out.getByRole('note')).toContainText('os juros por mês de Financiamento sintético');
  await expect(plan.getByRole('row').filter({hasText:'ago/2026'})).toContainText('Não calculados');

  // Caixa sem fonte não calcula: o erro fica no formulário e nada é enviado.
  const form=page.getByRole('form',{name:'Premissas de liquidez'});
  const sent=calls.length;
  await form.locator('[name=cash_brl]').fill('1.000.000');
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect(form.getByRole('alert')).toContainText('Caixa na data de corte: informe também a fonte.');
  expect(calls).toHaveLength(sent);

  await form.locator('[name=cash_source]').fill('Saldo dos bancos em 30/06');
  await form.locator('[name=inflow_monthly_brl]').fill('50.000,00');
  await form.locator('[name=inflow_source]').fill('Orçamento aprovado');
  await form.locator('[name=outflow_source]').fill('Tesouraria conferiu a lista');
  await form.locator('[name=other_interest_monthly_brl]').fill('10.000');
  await form.locator('[name=minimum_cash_brl]').fill('300.000');
  await form.getByText('Recebimentos e gastos de um mês').click();
  await form.getByRole('button',{name:'Adicionar recebimento ou gasto'}).click();
  await expect(form.getByLabel('Descrição 1')).toBeFocused();
  await form.getByLabel('Descrição 1').fill('Imposto anual');
  await form.getByLabel('Valor em reais 1').fill('500.000');
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect(form.getByRole('alert')).toContainText('“Imposto anual”: escolha o mês.');
  expect(calls).toHaveLength(sent);
  await form.getByLabel('Mês 1').selectOption({label:'ago/2026'});
  await form.getByRole('button',{name:'Calcular o saldo'}).click();

  // Conta à mão: junho fica em 1.000.000 (os juros de 30/06 vencem na data de corte e não contam de novo);
  // jul: + 50.000 − 10.000 = 1.040.000; ago: + 50.000 − 10.000 − 700.000 − 500.000 = −120.000, ou 420.000 abaixo do mínimo.
  const lowest=plan.getByRole('row').filter({hasText:'Menor saldo'});
  await expect(lowest).toContainText('ago/2026');
  // O mês apertado aberto por operação, com o mesmo total do plano: 700.000 de principal e os 10.000 de juros que a pessoa informou.
  await expect(out.getByRole('heading',{name:'ago/2026: menor saldo e mês mais pesado'})).toBeVisible();
  const dues=out.getByRole('table',{name:'O que vence em ago/2026'});
  await expect(dues.getByRole('row')).toHaveCount(3);
  await expect(dues.getByRole('row').nth(1)).toContainText('99% da dívida do mês');
  await expect(dues.getByRole('link',{name:'Financiamento sintético'})).toHaveAttribute('href',new RegExp(`portfolio\\.html.*#facility-${FAC}$`));
  await expect(dues.getByRole('row').nth(2)).toContainText('Juros informados por você');
  await expect(out).toContainText('não prova que a operação causou o aperto');
  await expect(out).toContainText('Além da dívida, saem R$ 500.000,00 em gastos que você informou para este mês.');
  await expect(lowest).toContainText('-R$ 120.000,00');
  await expect(lowest).toContainText('−R$ 500.000,00 Imposto anual');
  await expect(out).toContainText('Abaixo do mínimo');
  await expect(out).toContainText('R$ 420.000,00');
  await expect(out.getByRole('img',{name:'Saldo de caixa no fim de cada mês'})).toBeVisible();
  await expect(out).toContainText('não prova necessidade de captação');
  const args={horizon_months:12,cash_brl:1000000,cash_source:'Saldo dos bancos em 30/06',inflow_monthly_brl:50000,inflow_source:'Orçamento aprovado',outflow_source:'Tesouraria conferiu a lista',other_interest_monthly_brl:10000,minimum_cash_brl:300000,events:[{month:'2026-08',label:'Imposto anual',outflow_brl:500000}]};
  expect(calls.at(-1).body.args).toEqual(args);
  await expect(plan.getByRole('link',{name:'ago/2026'})).toHaveAttribute('href',`/finance/calendar.html?entidade=${ENT}&mes=2026-08`);
  const text=await out.innerText();
  expect(text).not.toMatch(UUID);expect(text).not.toMatch(/\d{4}-\d{2}\b|project_liquidity|declared_premises/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
  // O saldo cabe na tela: a tabela não esconde colunas atrás de rolagem.
  expect(await plan.evaluate(node=>node.parentElement.scrollWidth-node.parentElement.clientWidth)).toBeLessThanOrEqual(1);
  if(process.env.SHOTS)await page.locator('#main').screenshot({path:`${process.env.SHOTS}/liquidez-${info.project.name}.png`});
  await out.getByRole('button',{name:'Guardar cenário'}).click();
  await expect(out).toContainText('Cenário guardado como');
  expect(calls.at(-1).body).toMatchObject({tool:'project_liquidity_position',args});

  // Trocar o período recalcula com as mesmas premissas; remover o gasto muda o plano.
  await form.getByRole('button',{name:'6 meses',exact:true}).click();
  await expect(plan.getByRole('row')).toHaveCount(7);
  await form.getByRole('button',{name:'Remover este item'}).click();
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect(plan.getByRole('row').filter({hasText:'Menor saldo'})).toContainText('R$ 380.000,00');
  expect(calls.at(-1).body.args).toEqual({...args,horizon_months:6,events:undefined});
});

// ARA-51: cenários guardados. O quadro da resposta simulada sai do mesmo módulo que o servidor usa.
const savedId=(n)=>`00000000-0000-4000-8000-0000000000a${n}`;
const ratesStep=(label,shock,{base='4200000.00',delta}={})=>({seq:1,tool:'compare_multifactor_scenarios',status:'ok',executed_at:'2026-06-30T12:00:00Z',args:{scenarios:[{label:'Base',shock_pp:'0'},{label,shock_pp:shock}]},
  result:{data:{channels:{cdi:true,ipca:false},aggregation:null,channel_values:[{label:'Base',cdi_service:base,ipca_service:null,cdi_delta:'0.00',ipca_delta:null},{label,cdi_service:base,ipca_service:null,cdi_delta:delta,ipca_delta:null}]}}});
const fxStep=(label,rate)=>({seq:2,tool:'compare_fx_scenarios',status:'ok',executed_at:'2026-06-30T12:00:00Z',args:{scenarios:[{label,rate}]},
  result:{data:{scenarios:[{label:'Base',balance_translation:{brl:'5000000.00',delta_vs_base_brl:'0.00'}},{label,balance_translation:{brl:'6000000.00',delta_vs_base_brl:'1000000.00'}}]}}});
const savedRows=[
  {investigation:{id:savedId(1),title:'Aperto monetário com dólar alto',state:'open',as_of:'2026-06-30'},steps:[ratesStep('Aperto','2',{delta:'183250.40'}),fxStep('Aperto','6')]},
  {investigation:{id:savedId(2),title:'Alívio de juros',state:'consolidated',as_of:'2026-06-30'},steps:[ratesStep('Alívio','-1',{delta:'-91000.00'})]},
  {investigation:{id:savedId(3),title:'Aperto visto em maio',state:'open',as_of:'2026-05-29'},steps:[ratesStep('Aperto','2',{base:'4500000.00',delta:'190000.00'})]}];
async function savedSetup(page,{rows=savedRows,factors=allFactors,answer=combinedAnswer,changes=null}={}){
  const calls=await factorSetup(page,{answer,factors});
  const reads=[];
  const current=[...rows];
  await page.route(/\/api\/finance\/economic-scenarios\/saved-changes/,route=>changes==='fail'?route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({ok:false,error:'Fonte indisponível. Tente novamente.'})})
    :route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,until:'2026-06-30T15:00:00Z',changes:changes??current.map(({investigation})=>({id:investigation.id,since:'2026-06-30T12:00:00.000Z',unread:[],operations:[],covenants:[]}))})}));
  await page.route(/\/api\/finance\/economic-scenarios\/saved\?/,route=>{
    const params=new URL(route.request().url()).searchParams;reads.push(params);
    const ids=params.get('ids')?.split(',');
    const body=ids?{comparison:compareSaved(ids.map(id=>rows.find(row=>row.investigation.id===id)))}:{truncated:false,saved:current.map(row=>describeSaved(row.investigation,row.steps))};
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,...body})});
  });
  return {calls,reads,current};
}

test('câmbio sem a taxa oficial: mostra o valor à taxa informada, nunca como variação, e avisa no quadro de guardados',async({page})=>{
  const unread={...fxStep('Dólar 6','6'),result:{data:{operations:[{operation:'Pré-pagamento',outstanding_usd:'1000000.00',horizon_principal_usd:null}],
    scenarios:[{label:'Base',kind:'baseline_unavailable',balance_translation:null,principal_cash_translation:null},{label:'Dólar 6',kind:'absolute_rate',balance_translation:{brl:'6000000.00',delta_vs_base_brl:null},principal_cash_translation:null}]}}};
  const summary=combinedSummary({labels:['Base','Dólar 6'],ebitda_shocks:null},{fx:unread.result.data});
  await savedSetup(page,{answer:{...combinedAnswer,summary,steps:[{step:'fx',tool:'compare_fx_scenarios',args:unread.args,status:'calculated',reason:null,coverage:'partial',coverage_gaps:[],blocks:[],sources:[]}]},
    rows:[{investigation:{id:savedId(1),title:'Dólar sem taxa oficial',state:'open',as_of:'2026-06-30'},steps:[unread]},{investigation:{id:savedId(2),title:'Dólar com taxa oficial',state:'open',as_of:'2026-06-30'},steps:[fxStep('Aperto','6')]}]});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=combined`);
  const form=page.getByRole('form',{name:/^Cenário: /});
  await form.locator('[name="alternatives.0.label"]').fill('Dólar 6');await form.locator('[name="alternatives.0.rate"]').fill('6');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  const row=page.getByRole('table',{name:'O que muda em cada cenário'}).getByRole('row').filter({hasText:'Saldo em dólar convertido'});
  await expect(row).toContainText('Taxa oficial não lida');
  await expect(row).toContainText('valor, sem variação');
  await expect(row).not.toContainText('+R$');

  await page.goto(`/finance/economic-impact.html?entidade=${ENT}#guardados`);
  const panel=page.getByRole('tabpanel',{name:'Guardados'});
  for(const title of ['Dólar sem taxa oficial','Dólar com taxa oficial'])await panel.locator('.saved-item').filter({hasText:title}).getByRole('checkbox').check();
  await panel.getByRole('button',{name:/^Comparar/}).click();
  await expect(page.getByTestId('saved-comparison')).toContainText('Um dos cálculos não leu a taxa oficial');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
});

test('cenários guardados: diz o que mudou nos registros desde cada cálculo, sem dizer que o resultado mudou',async({page},info)=>{
  const same=(id,over={})=>({id,since:'2026-06-30T12:00:00.000Z',unread:[],operations:[],covenants:[],...over});
  await savedSetup(page,{changes:[same(savedId(1)),
    same(savedId(2),{operations:[{facility_id:savedId(8),name:'Giro CDI',lines:['Saldo de R$\u00a05.000.000,00 para R$\u00a04.200.000,00 (−R$\u00a0800.000,00).','1 pagamento lançado.']}],covenants:[{period_id:savedId(6),name:'Alavancagem',lines:['Medição de 3,1x.']}]}),
    same(savedId(3),{unread:['payments']})]});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}#guardados`);
  const panel=page.getByRole('tabpanel',{name:'Guardados'}),item=(title)=>panel.locator('.saved-item').filter({hasText:title});
  await expect(item('Aperto monetário com dólar alto')).toContainText('Registros iguais aos do cálculo.');
  const moved=item('Alívio de juros');
  await expect(moved.locator('summary')).toHaveText('Registros mudaram 1 operação e 1 covenant desde o cálculo');
  await expect(moved.getByRole('link',{name:'Giro CDI'})).toBeHidden();
  await moved.locator('summary').click();
  await expect(moved.getByRole('link',{name:'Giro CDI'})).toHaveAttribute('href',new RegExp(`portfolio\\.html#facility-${savedId(8)}`));
  await expect(moved).toContainText('1 pagamento lançado.');
  await expect(moved).toContainText('O resultado pode ou não mudar.');
  // Fonte não lida não vira "sem mudança".
  await expect(item('Aperto visto em maio')).toContainText('Parte dos registros não pôde ser conferida agora.');
  await expect(item('Aperto visto em maio')).not.toContainText('Registros iguais');
  expect(await panel.innerText()).not.toMatch(/\d{4}-\d{2}-\d{2}|payments|undefined/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
  if(process.env.SHOTS)await page.locator('#main').screenshot({path:`${process.env.SHOTS}/guardados-mudou-${info.project.name}.png`});
});

test('cenários guardados: sem a conferência a lista continua útil e diz que não conferiu',async({page})=>{
  await savedSetup(page,{changes:'fail'});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}#guardados`);
  const panel=page.getByRole('tabpanel',{name:'Guardados'});
  await expect(panel.getByText('Não foi possível conferir se os registros mudaram desde o cálculo.')).toHaveCount(3);
  await expect(panel).not.toContainText('Registros iguais');
  await expect(panel.getByRole('button',{name:'Reabrir Alívio de juros'})).toBeEnabled();
});

test('cenários guardados: lista as hipóteses, compara lado a lado e avisa quando as bases não são as mesmas',async({page},info)=>{
  const {reads}=await savedSetup(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}#guardados`);
  const panel=page.getByRole('tabpanel',{name:'Guardados'});
  await expect(panel.getByRole('listitem').filter({hasText:'Aperto monetário com dólar alto'}).first()).toContainText('CDI +2 p.p., Dólar a R$ 6');
  const compare=panel.getByRole('button',{name:'Comparar lado a lado'});
  await expect(compare).toBeDisabled();
  await panel.getByLabel('Aperto monetário com dólar alto',{exact:true}).check();
  await panel.getByLabel('Alívio de juros',{exact:true}).check();
  await expect(panel).toContainText('2 cenários escolhidos');
  await compare.click();
  const board=page.getByTestId('saved-comparison');
  const table=board.getByRole('table',{name:'Cenários lado a lado'});
  const service=table.getByRole('row',{name:/Serviço dos contratos em CDI/});
  await expect(service).toContainText('R$\u00a04.200.000,00');
  await expect(service).toContainText('+R$\u00a0183.250,40');
  await expect(service).toContainText('−R$\u00a091.000,00');
  await expect(table.getByRole('row',{name:/Saldo em dólar convertido/})).toContainText('Não faz parte');
  await expect(board).not.toContainText('bases diferentes');
  expect(reads.at(-1).get('ids')).toBe(`${savedId(1)},${savedId(2)}`);
  if(process.env.SHOTS)await page.locator('#main').screenshot({path:`${process.env.SHOTS}/guardados-${info.project.name}.png`});
  // Com o cenário de outra data, a linha comum avisa e mostra as duas bases.
  await panel.getByLabel('Aperto visto em maio',{exact:true}).check();
  await compare.click();
  await expect(board).toContainText('partem de bases diferentes');
  await expect(service).toContainText('Datas de corte diferentes');
  await expect(service).toContainText('R$\u00a04.500.000,00');
  const text=await board.innerText();
  expect(text).not.toMatch(UUID);expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}|service_cdi|different_/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
  if(process.env.SHOTS)await page.locator('#main').screenshot({path:`${process.env.SHOTS}/guardados-bases-${info.project.name}.png`});
});

test('cenários guardados: reabrir leva as hipóteses ao formulário e diz o que não tem mais registro',async({page})=>{
  const {calls}=await savedSetup(page,{factors:{cdi:1,ipca:0,usd:0,covenants:[]}});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}#guardados`);
  await page.getByRole('button',{name:'Reabrir Aperto monetário com dólar alto'}).click();
  await expect(page.getByRole('tab',{name:'Vários fatores'})).toHaveAttribute('aria-selected','true');
  const panel=page.getByRole('tabpanel',{name:'Vários fatores'});
  await expect(panel).toContainText('Hipóteses de “Aperto monetário com dólar alto”');
  await expect(panel).toContainText('não tem registro correspondente nesta entidade hoje e ficou fora');
  await expect(panel.locator('[name="alternatives.0.label"]')).toHaveValue('Aperto');
  await expect(panel.locator('[name="alternatives.0.shock_pp"]')).toHaveValue('2');
  await expect(panel.locator('[name="alternatives.1.label"]')).toHaveValue('');
  expect(calls,'reabrir não calcula nem grava').toHaveLength(0);
  await panel.getByRole('button',{name:'Calcular cenário'}).click();
  await expect.poll(()=>calls.length).toBe(1);
  expect(calls[0].body.scenario).toEqual({alternatives:[{label:'Aperto',shock_pp:'2'}]});
});

test('liquidez: cenário guardado reabre na aba própria, com as premissas e o gasto do mês',async({page})=>{
  const args={horizon_months:6,cash_brl:900000.5,cash_source:'Saldo dos bancos em 30/06',inflow_monthly_brl:50000,inflow_source:'Orçamento aprovado',outflow_source:'Tesouraria conferiu a lista',other_interest_monthly_brl:10000,events:[{month:'2026-09',label:'Venda de equipamento',inflow_brl:80000}]};
  const investigation={id:savedId(7),title:'Caixa do segundo semestre',state:'open',as_of:'2026-06-30'};
  const steps=[{seq:1,tool:'project_liquidity_position',status:'ok',executed_at:'2026-06-30T12:00:00Z',args,result:{data:{horizon_months:6,months:[{}],position:{status:'not_computable'}}}}];
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  await savedSetup(page,{rows:[{investigation,steps}],answer:liquidityAnswer});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&reabrir=${savedId(7)}`);
  await expect(page.getByRole('tab',{name:'Liquidez'})).toHaveAttribute('aria-selected','true');
  const form=page.getByRole('form',{name:'Premissas de liquidez'});
  await expect(page.getByText('Premissas de “Caixa do segundo semestre”')).toBeVisible();
  await expect(form.locator('[name=cash_brl]')).toHaveValue(/900\.?000,5/);
  await expect(form.getByLabel('Descrição 1')).toHaveValue('Venda de equipamento');
  await expect(form.getByLabel('Sentido 1')).toHaveValue('in');
  await expect(form.getByLabel('Mês 1')).toHaveValue('2026-09');
  await expect(page.getByTestId('liquidity-result').getByRole('row').filter({hasText:'set/2026'})).toContainText('+R$ 80.000,00 Venda de equipamento');
});

test('liquidez: prefixada com taxa no cadastro pede só a contagem dos dias, e os juros entram mês a mês',async({page},info)=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const calls=await factorSetup(page,{answer:(body,query)=>liquidityAnswer(body,query,{fixedRate:'18.5'})});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity`);
  const form=page.getByRole('form',{name:'Premissas de liquidez'}),out=page.getByTestId('liquidity-result'),plan=out.getByRole('table',{name:'Plano mês a mês'});
  const basis=form.getByLabel('Juros das prefixadas');
  await expect(out.getByRole('note')).toContainText('como contar os juros de Financiamento sintético');
  await expect(form).toContainText('Pela taxa do cadastro: Financiamento sintético (18,5% ao ano).');
  // A escolha resolve a operação: a tela não pede também um valor digitado, nem escolhe pela pessoa.
  await expect(basis).toHaveValue('');
  await expect(form.locator('[name=other_interest_monthly_brl]')).toBeHidden();
  for(const [name,value] of [['cash_brl','1.000.000'],['cash_source','Saldo dos bancos em 30/06'],['inflow_monthly_brl','50.000,00'],['inflow_source','Orçamento aprovado'],['outflow_source','Tesouraria conferiu a lista']])await form.locator(`[name=${name}]`).fill(value);
  await basis.selectOption({label:'Dias corridos, base 365'});
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect.poll(()=>calls.at(-1).body.args.fixed_rate_basis).toBe('calendar_365');
  // Conta à mão: 750.000 × (1,185^(46/365) − 1) = 16.217,02 em agosto; 50.000 × (1,185^(61/365) − 1) = 1.438,71 em outubro.
  const interest=[750000*(1.185**(46/365)-1),50000*(1.185**(61/365)-1)].map(value=>value.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}));
  await expect(plan.getByRole('row').filter({hasText:'ago/2026'})).toContainText(`juros R$\u00a0${interest[0]}`);
  await expect(plan.getByRole('row').filter({hasText:'out/2026'})).toContainText(`juros R$\u00a0${interest[1]}`);
  await expect(out).toContainText('Menor saldo');
  await expect(basis).toBeVisible();
  expect(await page.locator('#main').innerText()).not.toMatch(/calendar_|business_|fixed_|undefined|NaN/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
  if(process.env.SHOTS)await page.locator('#main').screenshot({path:`${process.env.SHOTS}/liquidez-prefixada-${info.project.name}.png`});
});

test('liquidez: juros sem cálculo dizem se o índice não foi lido ou se o contrato está incompleto',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  await factorSetup(page,{answer:(body,query)=>{const reply=liquidityAnswer(body,query);reply.plan.coverage.without_interest=['Giro A','Linha B','Leasing C','Frota D'];
    reply.plan.coverage.interest_gaps=[{operation:'Giro A',indicator:'CDI',reason:'not_read'},{operation:'Linha B',indicator:'IPCA',reason:'incomplete'},{operation:'Frota D',indicator:null,reason:'rate_missing'}];return reply;}});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity`);
  const note=page.getByTestId('liquidity-result').getByRole('note');
  await expect(note).toContainText('os juros por mês de Giro A: sem leitura completa do CDI do Banco Central nesta data de corte');
  await expect(note).toContainText('os juros por mês de Leasing C');
  await expect(note.getByRole('listitem').filter({hasText:'registrar a taxa de Frota D, ou informar os juros por mês'}).getByRole('link',{name:'Completar o registro'})).toBeVisible();
  await expect(note.getByRole('listitem').filter({hasText:'completar o contrato de Linha B'}).getByRole('link',{name:'Completar o registro'})).toHaveAttribute('href',new RegExp(`data-quality.html\\?entidade=${ENT}`));
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
});

test('liquidez: plano guardado com juros prefixados reabre com a mesma contagem e diz qual foi',async({page})=>{
  const args={horizon_months:6,cash_brl:900000,cash_source:'Saldo dos bancos em 30/06',inflow_monthly_brl:50000,inflow_source:'Orçamento aprovado',outflow_source:'Tesouraria conferiu a lista',fixed_rate_basis:'business_252'};
  const investigation={id:savedId(8),title:'Caixa com o prefixado',state:'open',as_of:'2026-06-30'};
  const steps=[{seq:1,tool:'project_liquidity_position',status:'ok',executed_at:'2026-06-30T12:00:00Z',args,result:{data:{horizon_months:6,months:[{}],position:{status:'not_computable'}}}}];
  expect(JSON.stringify(describeSaved(investigation,steps))).toContain('juros prefixados em dias úteis, base 252');
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  await savedSetup(page,{rows:[{investigation,steps}],answer:(body,query)=>liquidityAnswer(body,query,{fixedRate:'18.5'})});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&reabrir=${savedId(8)}`);
  const basis=page.getByRole('form',{name:'Premissas de liquidez'}).getByLabel('Juros das prefixadas');
  await expect(basis).toHaveValue('business_252');
  await expect(page.getByTestId('liquidity-result').getByRole('row').filter({hasText:'ago/2026'})).toContainText('juros');
});

test('liquidez com propostas: a lista só é lida ao abrir, diz o que falta em cada uma e o caixa sai lado a lado',async({page},info)=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const calls=await factorSetup(page,{answer:liquidityAnswer});
  const reads=await offersRoute(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity`);
  const form=page.getByRole('form',{name:'Premissas de liquidez'});
  const out=page.getByTestId('liquidity-result');
  await expect(out.getByRole('table',{name:'Plano mês a mês'})).toBeVisible();
  expect(reads).toHaveLength(0);
  await form.getByText('Propostas recebidas').click();
  await expect(form.getByRole('checkbox')).toHaveCount(3);
  // O que a instituição não informou é nomeado, e a proposta não pode ser marcada.
  await expect(form.getByRole('checkbox',{name:/Gama/})).toBeDisabled();
  await expect(form).toContainText('Falta a instituição informar: spread sobre o CDI, sistema de amortização e carência.');
  await expect(form.getByRole('link',{name:'Pedir às instituições o que falta em Capital de giro 2027'})).toHaveAttribute('href',`/finance/rfq.html?id=${OFFER_RFQ}&pedir=parcelas#atividade`);
  await expect(form.getByLabel('Crédito entra em')).toBeHidden();
  await form.getByRole('checkbox',{name:/Alfa/}).check();
  await form.getByRole('checkbox',{name:/Beta/}).check();
  await expect(form.getByLabel('Crédito entra em')).toHaveValue('2026-07-28');
  await form.locator('[name=cash_brl]').fill('900.000,00');
  await form.locator('[name=cash_source]').fill('Saldo dos bancos em 30/06');
  await form.locator('[name=inflow_monthly_brl]').fill('50.000,00');
  await form.locator('[name=inflow_source]').fill('Orçamento aprovado');
  await form.locator('[name=outflow_source]').fill('Tesouraria conferiu a lista');
  await form.locator('[name=other_interest_monthly_brl]').fill('10.000,00');
  await form.locator('[name=minimum_cash_brl]').fill('200.000,00');
  // Dia sem parcela mensal correspondente é recusado antes de enviar.
  const sent=calls.length;
  await form.getByLabel('Crédito entra em').fill('2026-07-31');
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect(form.getByRole('alert').filter({hasText:'dia de 1 a 28'})).toBeVisible();
  expect(calls).toHaveLength(sent);
  await form.getByLabel('Crédito entra em').fill('2026-07-15');
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  const offers=out.getByRole('table',{name:'Caixa com cada proposta'});
  await expect(offers.getByRole('row')).toHaveCount(4);
  expect(calls.at(-1).body.args.funding).toEqual({proposal_ids:[OFFERS[0].id,OFFERS[1].id],received_on:'2026-07-15'});
  await expect(offers.getByRole('row').nth(1)).toContainText('Sem proposta');
  await expect(offers.getByRole('row').nth(2)).toContainText('menos R$ 10.000,00 de tarifas');
  await expect(offers.getByRole('row').nth(3)).toContainText('tarifas não informadas');
  await expect(offers.getByRole('link',{name:'Banco Sintético Alfa'})).toHaveAttribute('href',new RegExp(`rfq\\.html\\?id=${OFFER_RFQ}#comparacao$`));
  await expect(out).toContainText('CDI de hoje mantido até o fim do contrato');
  await expect(out).toContainText('Índices usados: CDI de 14,90% a.a.');
  await expect(out).toContainText('Efeito no caixa, não uma indicação');
  // Resultado sem uma parte conhecida é dito na própria célula, e saldo final maior não vira custo menor.
  await expect(offers.getByRole('row').nth(3).getByText(/sem as tarifas/)).toHaveCount(2);
  await expect(offers.getByRole('row').nth(2)).not.toContainText('sem as tarifas');
  await expect(out).toContainText('As propostas têm valores ou prazos diferentes: saldo maior no fim do período não quer dizer custo menor.');
  // No celular os meses com cada proposta ficam recolhidos; no computador a tabela já está aberta.
  const months=out.getByText(/^Ver os \d+ meses com cada proposta$/);
  if(info.project.name.startsWith('mobile')){await expect(out.getByRole('table',{name:'Plano mês a mês'})).toBeHidden();await months.click();}else await expect(months).toHaveCount(0);
  await expect(out.getByRole('table',{name:'Plano mês a mês'}).getByRole('columnheader')).toHaveText(['Mês','Entradas','Dívida','Saldo no fim','Com Banco Sintético Alfa','Com Banco Sintético Beta']);
  const text=await out.innerText();
  expect(text).not.toMatch(UUID);expect(text).not.toMatch(/melhor|recomend|\d{4}-\d{2}/i);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  // Nenhum valor sai da linha da tabela no celular.
  expect(await out.locator('.liq-table td,.liq-offers-table td').evaluateAll(cells=>cells.filter(cell=>cell.scrollWidth>cell.clientWidth+1).map(cell=>cell.innerText))).toEqual([]);
  if(process.env.SHOTS)await page.locator('#main').screenshot({path:`${process.env.SHOTS}/liquidez-propostas-${info.project.name}.png`});
});

test('liquidez com proposta em IPCA: entra no plano ao lado da prefixada, com o índice usado e a hipótese ditos',async({page},info)=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  await factorSetup(page,{answer:liquidityAnswer});
  const incomplete=offer(5,'Fintech Sintética Épsilon',{offered_amount:900000,index:'ipca',term_months:12,grace_months:0,amortization:'sac'});
  await offersRoute(page,{proposals:[OFFERS[0],REAL_OFFER,incomplete]});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity`);
  const form=page.getByRole('form',{name:'Premissas de liquidez'}),out=page.getByTestId('liquidity-result');
  await form.getByText('Propostas recebidas').click();
  await expect(form.getByRole('checkbox',{name:/Épsilon/})).toBeDisabled();
  await expect(form).toContainText('Falta a instituição informar: juros acima do IPCA.');
  await form.getByRole('checkbox',{name:/Alfa/}).check();
  await form.getByRole('checkbox',{name:/Delta/}).check();
  for(const [name,value] of [['cash_brl','900.000,00'],['cash_source','Saldo dos bancos em 30/06'],['inflow_monthly_brl','50.000,00'],['inflow_source','Orçamento aprovado'],['outflow_source','Tesouraria conferiu a lista'],['other_interest_monthly_brl','10.000,00']])await form.locator(`[name=${name}]`).fill(value);
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  const row=out.getByRole('table',{name:'Caixa com cada proposta'}).getByRole('row').filter({hasText:'Delta'});
  await expect(row).toContainText('IPCA + 6,5% a.a., 24 meses, SAC');
  await expect(row).toContainText('R$ 1.500.000,00');
  await expect(out).toContainText('Índices usados: IPCA de 4,43% em 12 meses, até 05/2026.');
  await expect(out).toContainText('IPCA acumulado em 12 meses mantido até o fim do contrato; dívida em IPCA corrigida todo mês');
  await expect(out).not.toContainText('CDI de hoje mantido');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if(process.env.SHOTS)await page.locator('#main').screenshot({path:`${process.env.SHOTS}/liquidez-ipca-${info.project.name}.png`});
});

test('liquidez sem uma instituição: o que ela cobra, quanto falta no caixa, a hipótese dita e o caminho para o refinanciamento',async({page},info)=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const calls=await factorSetup(page,{answer:liquidityAnswer});
  const reads=await boardRoute(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity`);
  const form=page.getByRole('form',{name:'Premissas de liquidez'}),out=page.getByTestId('liquidity-result');
  await expect(out.getByRole('table',{name:'Plano mês a mês'})).toBeVisible();
  expect(reads).toHaveLength(0);
  await form.getByText('Perda de uma instituição').click();
  // Só quem tem dívida em reais, com o peso na dívida; saldo ausente não aparece como zero.
  await expect(form.getByRole('checkbox')).toHaveCount(2);
  expect(reads).toEqual([ENT]);
  await expect(form.locator('.liq-offer').first()).toContainText('100% da dívida em reais');
  await expect(form.locator('.liq-offer').nth(1)).toContainText('1 sem saldo');
  await expect(form.locator('.liq-offer').nth(1)).not.toContainText('R$');
  await expect(form.getByLabel('Quando')).toBeHidden();
  await form.getByRole('checkbox',{name:/Alfa/}).check();
  // O mês do corte já terminou: a cobrança começa no seguinte.
  await expect(form.getByLabel('Quando').locator('option').first()).toHaveText('jul/2026');
  await form.getByLabel('Quando').selectOption('2026-08');
  for(const [name,value] of [['cash_brl','900.000,00'],['cash_source','Saldo dos bancos em 30/06'],['inflow_monthly_brl','10.000,00'],['inflow_source','Orçamento aprovado'],['outflow_source','Tesouraria conferiu a lista'],['other_interest_monthly_brl','10.000,00'],['minimum_cash_brl','200.000,00']])await form.locator(`[name=${name}]`).fill(value);
  await form.getByRole('checkbox',{name:/Beta/}).check();
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  const board=out.getByRole('table',{name:'Caixa sem cada instituição'});
  await expect(board.getByRole('row')).toHaveCount(3);
  expect(calls.at(-1).body.args.line_loss).toEqual({month:'2026-08',institutions:['Banco Sintético Alfa','Banco Sintético Beta']});
  await expect(board.getByRole('row').nth(1)).toContainText('Dívida mantida');
  // 750 mil de principal: 700 mil é a parcela de agosto, que sai do mesmo jeito; os 50 mil de outubro são cobrados no fim do mês.
  await expect(board.getByRole('row').nth(2)).toContainText('Sem Banco Sintético Alfa');
  await expect(board.getByRole('row').nth(2)).toContainText('R$ 50.000,00');
  await expect(board.getByRole('row').nth(2)).toContainText('1 operação; 1 fora da conta');
  await expect(out).toContainText('Sem Banco Sintético Alfa, o caixa paga a cobrança, mas fica R$ 50.000,00 abaixo do mínimo em ago/2026. Com a dívida mantida, isso já aconteceria em out/2026.');
  // Quem só tem dívida em dólar aparece com o motivo, sem número.
  await expect(out).toContainText('Banco Sintético Beta: Nenhuma operação em reais com principal conhecido a vencer depois dessa data.');
  await expect(out).toContainText('também se perdem R$ 300.000,00 de limite contratado e não usado. Limite não é caixa.');
  await expect(out).toContainText('Juros desde a última parcela, multa e encargos ficam fora.');
  await out.getByText('Operações cobradas em ago/2026').click();
  await expect(out.getByRole('link',{name:'Preparar refinanciamento de Financiamento sintético'})).toHaveAttribute('href',new RegExp(`new-rfq\\.html\\?refinance=${FAC}$`));
  const months=out.getByText(/^Ver os \d+ meses sem cada instituição$/);
  if(info.project.name.startsWith('mobile'))await months.click();
  await expect(out.getByRole('table',{name:'Plano mês a mês'}).getByRole('columnheader')).toHaveText(['Mês','Entradas','Dívida','Saldo no fim','Sem Banco Sintético Alfa']);
  const text=await out.innerText();
  expect(text).not.toMatch(UUID);expect(text).not.toMatch(/melhor|recomend|\d{4}-\d{2}/i);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(await out.locator('.liq-table td').evaluateAll(cells=>cells.filter(cell=>cell.scrollWidth>cell.clientWidth+1).map(cell=>cell.innerText))).toEqual([]);
  if(process.env.SHOTS)await page.locator('#main').screenshot({path:`${process.env.SHOTS}/liquidez-perda-${info.project.name}.png`});
  // Com propostas marcadas, a perda é de uma instituição por vez: com duas, a tela diz e nada é enviado.
  const sent=calls.length;
  await offersRoute(page);
  await form.getByText('Propostas recebidas').click();
  await form.locator('[name=proposta]').first().check();
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect(form.getByRole('alert').filter({hasText:'uma instituição por vez'})).toBeVisible();
  expect(calls).toHaveLength(sent);
  // Uma instituição e as propostas no lugar dela: a da própria instituição não responde à perda.
  await form.locator('[name=instituicao]').nth(1).uncheck();
  await form.locator('[name=proposta]').nth(1).check();
  await form.getByLabel('Crédito entra em').fill('2026-08-15');
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect(board.getByRole('row')).toHaveCount(4);
  expect(calls.at(-1).body.args.line_loss).toEqual({month:'2026-08',institutions:['Banco Sintético Alfa']});
  expect(calls.at(-1).body.args.funding.proposal_ids).toEqual([OFFERS[0].id,OFFERS[1].id]);
  await expect(board.getByRole('row').nth(3)).toContainText('Com Banco Sintético Beta no lugar');
  await expect(board.getByRole('row').nth(3)).toContainText('crédito de R$ 1.200.000,00, tarifas não informadas');
  await expect(out).toContainText('Banco Sintético Alfa: A proposta é de Banco Sintético Alfa, a instituição que deixaria de manter a dívida.');
  await expect(out).toContainText('Sem Banco Sintético Alfa e com o crédito de Banco Sintético Beta, o caixa paga a cobrança');
  await expect(out).toContainText('Mostra o efeito no caixa, não uma indicação de proposta.');
  if(info.project.name.startsWith('mobile'))await out.getByText(/^Ver os \d+ meses sem Banco Sintético Alfa e com cada proposta$/).click();
  await expect(out.getByRole('table',{name:'Plano mês a mês'}).getByRole('columnheader')).toHaveText(['Mês','Entradas','Dívida','Saldo no fim','Sem Banco Sintético Alfa','Com Banco Sintético Beta no lugar']);
  expect(await out.innerText()).not.toMatch(/melhor|recomend|\d{4}-\d{2}/i);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if(process.env.SHOTS)await page.locator('#main').screenshot({path:`${process.env.SHOTS}/liquidez-perda-proposta-${info.project.name}.png`});
});

test('liquidez bloqueada: registro que não confere pede correção e o que não existe pede cadastro, cada um com o caminho',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const blocked=(body,query)=>{
    const answer=liquidityAnswer(body,query),position=liquidityPosition({asOf:'2026-06-30',horizonMonths:12,active:[{id:FAC,name:'Financiamento sintético',currency:'BRL'},{id:savedId(8),name:'Linha sem parcelas',currency:'BRL'}],cdi:{facility_ids:[],periods:[]},ipca:{facility_ids:[],periods:[]},
      declared:[{facility_id:FAC,currency:'BRL',status:'unavailable',reasons:['principal_exceeds_balance'],cashflows:[]}]});
    return {...answer,plan:{...answer.plan,base:null,missing:position.position.reasons,coverage:{...answer.plan.coverage,...liquidityPlan({as_of:'2026-06-30',horizon_months:12,...position,events:[]}).coverage}}};
  };
  await factorSetup(page,{answer:blocked});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity`);
  const note=page.getByTestId('liquidity-result').getByRole('note').filter({hasText:'Para ver o saldo de caixa, falta:'});
  const task=(text)=>note.getByRole('listitem').filter({hasText:text});
  await expect(task('cronograma ou condições de Linha sem parcelas').getByRole('link',{name:'Completar o registro'})).toBeVisible();
  await expect(task('corrigir o registro de Financiamento sintético: as parcelas declaradas somam mais que o saldo').getByRole('link',{name:'Conferir os dados'})).toHaveAttribute('href',new RegExp(`data-quality\\.html\\?entidade=${ENT}`));
});

// ARA-51: sem nenhuma parcela calculável, a tela dizia "nenhuma dívida vence", mesmo com a API listando as operações que ficaram de fora.
test('liquidez sem nenhuma parcela calculável: diz quais operações faltam em vez de dizer que nada vence',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  let active=[{id:FAC,name:'Financiamento sintético',currency:'BRL'},{id:savedId(8),name:'Linha sem parcelas',currency:'BRL'}];
  const answer=(body,query)=>{
    const position=liquidityPosition({asOf:'2026-06-30',horizonMonths:12,active,cdi:{facility_ids:[],periods:[]},ipca:{facility_ids:[],periods:[]},declared:active.length>1?[{facility_id:FAC,currency:'BRL',status:'unavailable',reasons:['payments_since_balance_unknown'],cashflows:[]}]:[{facility_id:FAC,currency:'USD',status:'available',cashflows:[{due_on:'2026-08-15',principal:10,principal_cents:1000}]}]});
    return {...liquidityAnswer(body,query),plan:liquidityPlan({as_of:'2026-06-30',horizon_months:12,...position,events:[]})};
  };
  await factorSetup(page,{answer});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity`);
  const out=page.getByTestId('liquidity-result'),note=out.getByTestId('plan-without-months');
  await expect(note).toContainText('Não dá para dizer o que vence neste período: 2 operações em reais ficaram fora da conta. Falta:');
  await expect(note.getByRole('listitem').filter({hasText:'cronograma ou condições de Linha sem parcelas'}).getByRole('link',{name:'Completar o registro'})).toBeVisible();
  await expect(note.getByRole('listitem').filter({hasText:'atualizar o saldo de Financiamento sintético: há parcelas vencidas depois do último saldo'}).getByRole('link',{name:'Atualizar saldos'})).toHaveAttribute('href',`/finance/portfolio.html?acao=atualizar-saldos&entidade=${ENT}`);
  await expect(out).not.toContainText('Nenhuma dívida em reais vence');
  // Várias sem cronograma: um registro em conjunto, em vez de operação por operação.
  active=[...active,{id:savedId(9),name:'Segunda linha',currency:'BRL'}];
  await page.reload();
  await expect(note.getByRole('listitem').filter({hasText:'cronograma ou condições de Linha sem parcelas, Segunda linha'}).getByRole('link',{name:'Registrar cronogramas'})).toHaveAttribute('href',`/finance/portfolio.html?acao=registrar-cronogramas&entidade=${ENT}`);
  // Só dívida em outra moeda: nada vence em reais mesmo, e a outra é dita.
  active=[{id:FAC,name:'Financiamento sintético',currency:'USD'}];
  await page.reload();
  await expect(out).toContainText('Nenhuma dívida em reais vence neste período. Financiamento sintético: parcelas em USD, fora do saldo em reais.');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('liquidez sob estresse: folga das entradas no plano, na perda e na proposta, e a queda declarada ao lado',async({page},info)=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const calls=await factorSetup(page,{answer:liquidityAnswer});
  await boardRoute(page);await offersRoute(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity&perda=${BOARD.by_currency[0].institutions[0].provider_id}`);
  const form=page.getByRole('form',{name:'Premissas de liquidez'}),out=page.getByTestId('liquidity-result');
  await expect(form.getByRole('checkbox',{name:/Alfa/})).toBeChecked();
  // Sem entrada declarada não há folga a medir.
  await expect(out.getByText('Folga das entradas')).toHaveCount(0);
  for(const [name,value] of [['cash_brl','900.000,00'],['cash_source','Saldo dos bancos em 30/06'],['inflow_monthly_brl','100.000,00'],['inflow_source','Orçamento aprovado'],['outflow_source','Tesouraria conferiu a lista'],['other_interest_monthly_brl','10.000,00'],['minimum_cash_brl','200.000,00']])await form.locator(`[name=${name}]`).fill(value);
  await form.getByText('Propostas recebidas').click();
  await form.locator('[name=proposta]').nth(1).check();
  await form.getByText('Estresse: CDI e entradas').click();
  await form.getByLabel('Queda das entradas (%)').fill('120');
  const sent=calls.length;
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect(form.getByRole('alert').filter({hasText:'percentual de 0,01 a 100'})).toBeVisible();
  expect(calls).toHaveLength(sent);
  await form.getByLabel('Queda das entradas (%)').fill('30');
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  // Menor saldo em agosto: 900 + 2×100 − 700 − 2×10 = 380 mil, 180 mil acima do mínimo, ou 90 mil por entrada. Em outubro, depois da parcela de
  // 50 mil, são 310 mil acima do mínimo para quatro entradas: 77,5 mil. Quem limita é outubro, não o mês do menor saldo.
  const facts=out.locator('.liq-facts');
  await expect(facts).toContainText('Folga das entradas');
  await expect(facts).toContainText('77,5%');
  await expect(facts).toContainText('até R$ 77.500,00 por mês; limite em out/2026');
  await expect(facts).toContainText('com entradas −30%, R$ 320.000,00');
  expect(calls.at(-1).body.args.inflow_drop_pct).toBe(30);
  const board=out.getByRole('table',{name:'Caixa sem cada instituição'});
  await expect(board.getByRole('columnheader').last()).toHaveText('Folga das entradas');
  // Sem a Alfa os 50 mil de outubro são cobrados em agosto: 130 mil acima do mínimo para duas entradas.
  await expect(board.getByRole('row').nth(2)).toContainText('até R$ 65.000,00 por mês; limite em ago/2026');
  await expect(board.getByRole('row').nth(2)).toContainText('com entradas −30%');
  await expect(board.getByRole('row').nth(3)).toContainText('Com Banco Sintético Beta no lugar');
  await expect(board.getByRole('row').nth(3)).toContainText('com entradas −30%');
  await expect(out.getByRole('table',{name:'Caixa com cada proposta'}).getByRole('columnheader').last()).toHaveText('Folga das entradas');
  await expect(out).toContainText('igual em todos os meses, antes de o caixa ficar abaixo do mínimo');
  if(info.project.name.startsWith('mobile'))await out.getByText(/^Ver os \d+ meses sem Banco Sintético Alfa/).click();
  await expect(out.getByRole('table',{name:'Plano mês a mês'}).getByRole('columnheader',{name:'entradas −30%'})).toBeAttached();
  const shown=await out.innerText();
  expect(shown).not.toMatch(/melhor|recomend|\d{4}-\d{2}|inflow|undefined/i);
  // Com maiúsculas: sem elas, "Financiamento" também casaria.
  expect(shown).not.toMatch(/NaN/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(await out.locator('.liq-offers-table td').evaluateAll(cells=>cells.filter(cell=>cell.scrollWidth>cell.clientWidth+1).map(cell=>cell.innerText))).toEqual([]);
  if(process.env.SHOTS)await out.screenshot({path:`${process.env.SHOTS}/liquidez-estresse-${info.project.name}.png`});
});

test('liquidez sob estresse: proposta sem conta no estresse é dita, e o resto do plano continua na tela',async({page},info)=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  await factorSetup(page,{answer:(body,query)=>{const out=liquidityAnswer(body,query);for(const row of out.plan.loss?.proposals??[])row.stressed=null;return out;}});
  await boardRoute(page);await offersRoute(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity&perda=${BOARD.by_currency[0].institutions[0].provider_id}`);
  const form=page.getByRole('form',{name:'Premissas de liquidez'}),out=page.getByTestId('liquidity-result');
  await expect(form.getByRole('checkbox',{name:/Alfa/})).toBeChecked();
  for(const [name,value] of [['cash_brl','900.000,00'],['cash_source','Saldo dos bancos em 30/06'],['inflow_monthly_brl','100.000,00'],['inflow_source','Orçamento aprovado'],['outflow_source','Tesouraria conferiu a lista'],['other_interest_monthly_brl','10.000,00']])await form.locator(`[name=${name}]`).fill(value);
  await form.getByText('Propostas recebidas').click();
  await form.locator('[name=proposta]').nth(1).check();
  await form.getByText('Estresse: CDI e entradas').click();
  await form.getByLabel('Queda das entradas (%)').fill('30');
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect(out).toContainText('Há proposta sem conta com entradas −30%.');
  await expect(out.getByRole('table',{name:'Caixa sem cada instituição'}).getByRole('row').nth(3)).toContainText('Com Banco Sintético Beta no lugar');
  if(info.project.name.startsWith('mobile'))await out.getByText(/^Ver os \d+ meses sem Banco Sintético Alfa/).click();
  await expect(out.getByRole('table',{name:'Plano mês a mês'})).toBeVisible();
});

test('liquidez sem uma instituição: chegar pela dívida por instituição já traz ela marcada; link de outra empresa é explicado',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const calls=await factorSetup(page,{answer:liquidityAnswer});
  await boardRoute(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity&perda=${BOARD.by_currency[0].institutions[0].provider_id}`);
  const form=page.getByRole('form',{name:'Premissas de liquidez'}),out=page.getByTestId('liquidity-result');
  await expect(form.getByRole('checkbox',{name:/Alfa/})).toBeChecked();
  // Sem caixa declarado sabe-se o que seria cobrado; o saldo continua faltando.
  const board=out.getByRole('table',{name:'Caixa sem cada instituição'});
  await expect(board.getByRole('row').nth(2)).toContainText('R$ 50.000,00');
  await expect(board.getByRole('columnheader',{name:/[Ss]aldo/})).toHaveCount(0);
  expect(calls.at(-1).body.args.line_loss).toEqual({month:'2026-08',institutions:['Banco Sintético Alfa']});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity&perda=${FAC}`);
  await expect(page.getByText('A instituição do link não tem dívida em reais nesta empresa.')).toBeVisible();
  await expect(out.getByRole('table',{name:'Plano mês a mês'})).toBeVisible();
  await expect(board).toHaveCount(0);
});

test('liquidez com propostas: chegar pela comparação já traz as propostas marcadas; quitar pede o valor do banco',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const calls=await factorSetup(page,{answer:liquidityAnswer});
  await offersRoute(page,{status:503});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&propostas=${OFFERS[0].id},nao-e-id`);
  await expect(page.getByRole('tab',{name:'Liquidez'})).toHaveAttribute('aria-selected','true');
  const form=page.getByRole('form',{name:'Premissas de liquidez'});
  // Sem caixa declarado o plano mostra só as parcelas, e a falha ao ler a lista não perde a escolha.
  await expect(page.getByTestId('liquidity-result').getByRole('table',{name:'Caixa com cada proposta'})).toContainText('Banco Sintético Alfa');
  await expect(page.getByTestId('liquidity-result').getByRole('table',{name:'Caixa com cada proposta'}).getByRole('columnheader',{name:/[Ss]aldo/})).toHaveCount(0);
  expect(calls.at(-1).body.args.funding).toEqual({proposal_ids:[OFFERS[0].id],received_on:'2026-07-28'});
  await form.getByRole('button',{name:'Tentar novamente'}).click();
  await expect(form.getByRole('checkbox',{name:/Alfa/})).toBeChecked();
  await form.getByLabel('Quita uma operação atual?').selectOption({label:'Giro sintético CDI'});
  await expect(form).toContainText('Saldo registrado em 25 de jun de 2026: R$ 400.000,00');
  const sent=calls.length;
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect(form.getByRole('alert').filter({hasText:'informe o valor para quitar'})).toBeVisible();
  await form.getByLabel('Valor para quitar (R$)').fill('410.000,00');
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect.poll(()=>calls.length).toBe(sent+1);
  expect(calls.at(-1).body.args.funding.settles).toEqual({facility_id:FAC,amount_brl:410000});
});

test('liquidez com propostas: validade, prazo de contratação e quitação que não fecham são ditos antes e depois da conta',async({page},info)=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  await factorSetup(page,{answer:liquidityAnswer});
  const limited={...OFFERS[0],valid_until:'2026-07-10',contracting_days:20,terms:{...OFFERS[0].terms,valid_until:'2026-07-10',contracting_days:20}};
  const original=OFFERS[0];OFFERS[0]=limited;
  try{
    await offersRoute(page);
    await page.goto(`/finance/economic-impact.html?entidade=${ENT}&propostas=${limited.id}&quita=${FAC}`);
    const form=page.getByRole('form',{name:'Premissas de liquidez'}),out=page.getByTestId('liquidity-result'),on=form.getByLabel(/^Crédito entra em/);
    await on.fill('2026-07-15');
    await expect(form).toContainText('Banco Sintético Alfa: A proposta vale até 10/07/2026, antes do crédito em 15/07/2026. Confirme com a instituição se as condições continuam.');
    await expect(form).toContainText('A instituição estima 20 dias para contratar: o crédito sairia a partir de 20/07/2026.');
    // Data que respeita a validade ainda esbarra no prazo de contratação: um aviso sai, o outro fica.
    await on.fill('2026-07-08');
    await expect(form.getByText(/vale até/)).toHaveCount(0);
    await expect(form.getByText(/estima 20 dias/)).toBeVisible();
    await on.fill('2026-07-15');
    await form.getByLabel('Valor para quitar (R$)').fill('390.000,00');
    await form.getByRole('button',{name:'Calcular o saldo'}).click();
    // Só o cartão das propostas: a conta sai, com o que a pessoa precisa confirmar.
    await expect(out).toContainText('Giro sintético CDI: O valor para quitar é R$ 5.000,00 menor que o principal que ainda restaria em 15/07/2026 (R$ 395.000,00). Sem um desconto aceito pelo banco, parte da dívida continua.');
    await expect(out).toContainText('Banco Sintético Alfa: A proposta vale até 10/07/2026');
    await form.getByLabel('Valor para quitar (R$)').fill('400.000,00');
    await form.getByRole('button',{name:'Calcular o saldo'}).click();
    await expect(out).toContainText('Principal que ainda restaria em 15/07/2026: R$ 395.000,00. Quitar custa R$ 5.000,00 além dele.');
    await expect(out).not.toContainText('parte da dívida continua');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    if(process.env.SHOTS)await page.locator('#main').screenshot({path:`${process.env.SHOTS}/liquidez-avisos-${info.project.name}.png`});
  }finally{OFFERS[0]=original;}
});

test('liquidez com propostas: chegar de um refinanciamento já escolhe a operação a quitar e espera o valor',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const calls=await factorSetup(page,{answer:liquidityAnswer});
  await offersRoute(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&propostas=${OFFERS[0].id}&quita=${FAC}`);
  const form=page.getByRole('form',{name:'Premissas de liquidez'});
  await expect(form.getByLabel('Quita uma operação atual?')).toHaveValue(FAC);
  await expect(page.getByTestId('liquidity-result')).toContainText('Falta o valor para quitar Giro sintético CDI.');
  await expect(form.getByLabel('Valor para quitar (R$)')).toBeFocused();
  // Sem o valor não há conta: a dívida entraria duas vezes.
  expect(calls.filter(c=>c.body?.args?.funding)).toHaveLength(0);
  await form.getByRole('button',{name:'Usar o saldo registrado'}).click();
  await expect(form.getByLabel('Valor para quitar (R$)')).toHaveValue('400.000,00');
  await expect.poll(()=>calls.at(-1)?.body?.args?.funding?.settles).toEqual({facility_id:FAC,amount_brl:400000});
  await expect(form.getByRole('button',{name:'Usar o saldo registrado'})).toBeHidden();
});

test('liquidez com propostas: quitar a operação cujos juros ninguém calculou dá o saldo com a proposta, ao lado do que falta sem ela',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  let refused=false;
  await factorSetup(page,{answer:(...input)=>refused?{kind:'liquidity',as_of:'2026-06-30',status:'not_calculated',reason:'settlement_not_calculated',coverage:'none',coverage_gaps:[],blocks:[],sources:[]}:liquidityAnswer(...input,{bySchedule:Boolean(input[0].args.funding)})});
  await offersRoute(page,{operations:[{facility_id:FAC,name:'Financiamento sintético',outstanding:'750000.00',balance_as_of:'2026-06-25'}]});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&propostas=${OFFERS[0].id}&quita=${FAC}`);
  const form=page.getByRole('form',{name:'Premissas de liquidez'}),out=page.getByTestId('liquidity-result');
  await form.getByRole('button',{name:'Usar o saldo registrado'}).click();
  await form.getByLabel('Caixa na data de corte (R$)').fill('900.000,00');await form.getByLabel('Entrada líquida por mês (R$)').fill('60.000,00');
  await form.getByLabel('De onde vem').first().fill('Extrato bancário');await form.getByLabel('De onde vem').last().fill('Orçamento aprovado');await form.getByLabel('Quem conferiu as saídas').fill('Tesouraria');
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  // Sem a proposta falta o juro do financiamento; com ela, as parcelas dele não existem mais e o saldo sai.
  await expect(out).toContainText('Para ver o saldo de caixa sem proposta, falta:');
  const table=out.getByRole('table',{name:'Caixa com cada proposta'});
  await expect(table.getByRole('row').nth(1)).toContainText('Sem proposta');await expect(table.getByRole('row').nth(1)).toContainText('Não calculado');
  await expect(table.getByRole('row').nth(2)).not.toContainText('Não calculado');
  await expect(out).toContainText(/Os juros de Financiamento sintético não foram calculados: o valor para quitar precisa trazer os juros até/);
  await expect(out.getByRole('table',{name:'Plano mês a mês',includeHidden:true})).toContainText(/saldo R\$/);
  // O plano com saldo só na proposta também serve de evidência: dá para guardar.
  await expect(out.getByRole('button',{name:'Guardar cenário'})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
  // Sem cronograma que feche com o saldo não há o que tirar do plano: a recusa leva ao registro da operação.
  refused=true;await form.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect(out).toContainText('não tem um cronograma de parcelas que feche com o saldo registrado');
  await expect(out.getByRole('link',{name:'Abrir a operação'})).toHaveAttribute('href',new RegExp(`/finance/portfolio\\.html#facility-${FAC}$`));
});

// ARA-51: contratada antes da liberação. O saldo sai sem ela, a tela diz por quê, e um clique mostra o caixa com o crédito na data do contrato.
test('liquidez com operação que ainda não começou: o plano sai, diz que ela está fora e mostra o caixa com ela sem procurar a proposta',async({page},info)=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const DEAL='00000000-0000-4000-8000-000000000f01',OTHER_DEAL='00000000-0000-4000-8000-000000000f02',contracted={contract_id:DEAL,starts_on:'2026-08-14',text:'Contratada, começa em 14/08/2026'};
  const row=(n,operation,contract_id)=>({facility_id:`00000000-0000-4000-8000-0000000000e${n}`,operation,starts_on:'2026-08-14',contract_id});
  const calls=await factorSetup(page,{answer:(...input)=>{
    const result=liquidityAnswer(...input);
    result.plan.coverage.not_started=[row(1,'Empréstimo novo',DEAL),row(2,'Linha sem proposta',OTHER_DEAL)];
    result.coverage_gaps.push('Empréstimo novo começa em 14/08/2026 e está fora desta conta: nem o crédito nem as parcelas entram');
    for(const offered of result.plan.funding?.proposals??[])if(offered.proposal_id===OFFERS[0].id)offered.contracted=contracted;
    return result;
  }});
  await offersRoute(page,{proposals:[{...OFFERS[0],contracted},...OFFERS.slice(1)]});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity`);
  const form=page.getByRole('form',{name:'Premissas de liquidez'}),out=page.getByTestId('liquidity-result');
  await expect(out).toContainText('Empréstimo novo começa em 14/08/2026 e está fora desta conta: nem o crédito nem as parcelas entram.');
  await out.getByRole('button',{name:'Ver o caixa com Linha sem proposta'}).click();
  await expect(out).toContainText('O contrato dela não veio de uma proposta que dê para calcular aqui.');
  expect(calls.at(-1).body.args.funding).toBeUndefined();
  await out.getByRole('button',{name:'Ver o caixa com Empréstimo novo'}).click();
  await expect(out.getByRole('table',{name:'Caixa com cada proposta'})).toContainText('Banco Sintético Alfa');
  expect(calls.at(-1).body.args.funding).toEqual({proposal_ids:[OFFERS[0].id],received_on:'2026-08-14'});
  await expect(out).toContainText('Empréstimo novo começa em 14/08/2026: entra só no plano com Banco Sintético Alfa.');
  await expect(out.getByRole('button',{name:'Ver o caixa com Empréstimo novo'})).toHaveCount(0);
  // O grupo do formulário abre com a proposta marcada: dá para mudar a data ou tirar.
  await expect(form.getByRole('checkbox',{name:/Alfa/})).toBeVisible();
  await expect(form.getByRole('checkbox',{name:/Alfa/})).toBeChecked();
  await expect(form).toContainText('Contratada, começa em 14/08/2026');
  await expect(form.getByLabel('Crédito entra em')).toHaveValue('2026-08-14');
  if(info.project.name==='mobile-chrome')expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

// ARA-51: a solicitação de refinanciamento sabe qual dívida troca. Quitar continua sendo escolha da pessoa, com o valor do banco.
test('liquidez com proposta de refinanciamento: diz a dívida que troca, avisa que as duas estão na conta e leva à quitação',async({page},info)=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const replaces=[{facility_id:FAC,operation:'Giro sintético CDI',maturity_on:null}];
  const calls=await factorSetup(page,{answer:(...input)=>{
    const result=liquidityAnswer(...input),{funding}=input[0].args;
    for(const row of result.plan.funding?.proposals??[])row.checks=[...(row.checks??[]),...proposalReplaceChecks(replaces,{receivedOn:funding.received_on,settledId:funding.settles?.facility_id})];
    return result;
  }});
  await offersRoute(page,{proposals:[{...OFFERS[0],replaces},...OFFERS.slice(1)]});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity`);
  const form=page.getByRole('form',{name:'Premissas de liquidez'}),out=page.getByTestId('liquidity-result'),hint=form.getByText('A solicitação é para substituir Giro sintético CDI.');
  await form.getByText('Propostas recebidas').click();
  // Proposta de dívida nova não ganha uma operação a quitar.
  await form.getByRole('checkbox',{name:/Beta/}).check();
  await expect(hint).toBeHidden();
  await form.getByRole('checkbox',{name:/Beta/}).uncheck();
  await form.getByRole('checkbox',{name:/Alfa/}).check();
  await expect(hint).toBeVisible();
  await expect(form.locator('[name=settles]')).toHaveValue('');
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect(out).toContainText('A solicitação é para substituir Giro sintético CDI. Sem a quitação, as parcelas dela continuam na conta ao lado das novas.');
  if(info.project.name==='mobile-chrome')expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await out.getByRole('button',{name:'Informar a quitação de Giro sintético CDI'}).click();
  await expect(form.locator('[name=settles]')).toHaveValue(FAC);
  await expect(form.getByLabel('Valor para quitar (R$)')).toBeFocused();
  await expect(form.getByLabel('Valor para quitar (R$)')).toHaveValue('');
  await expect(hint).toBeHidden();
  await form.getByRole('button',{name:'Usar o saldo registrado'}).click();
  await expect(out).toContainText('quitam Giro sintético CDI');
  await expect(out.getByRole('button',{name:/Informar a quitação/})).toHaveCount(0);
  expect(calls.at(-1).body.args.funding.settles).toEqual({facility_id:FAC,amount_brl:400000});
});

test('liquidez com propostas: a data sugerida fica antes do vencimento da operação a quitar, e data tarde demais é explicada',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  await factorSetup(page,{answer:liquidityAnswer});
  await page.route('**/api/finance/economic-scenarios/proposals?**',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,proposals:OFFERS,truncated:false,
    operations:[{facility_id:FAC,name:'Ponte sintética',outstanding:'400000.00',balance_as_of:'2026-06-30',maturity_on:'2026-07-20'}]})}));
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&propostas=${OFFERS[0].id}&quita=${FAC}`);
  const form=page.getByRole('form',{name:'Premissas de liquidez'}), on=form.getByLabel(/^Crédito entra em/);
  await expect(on).toHaveValue('2026-07-19');
  await expect(form.getByText(/seria paga duas vezes/)).toBeHidden();
  await on.fill('2026-07-20');
  await expect(form.getByText(/Ponte sintética vence em 20 de jul de 2026.*seria paga duas vezes/)).toBeVisible();
  // Data escolhida pela pessoa não muda sozinha quando ela troca a operação.
  await form.getByLabel('Quita uma operação atual?').selectOption('');
  await expect(form.getByText(/seria paga duas vezes/)).toBeHidden();
  await expect(on).toHaveValue('2026-07-20');
});

test('liquidez: premissa mudada durante o cálculo recalcula na hora e a resposta velha não volta para a tela',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  await factorSetup(page,{answer:liquidityAnswer});
  await offersRoute(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&propostas=${OFFERS[0].id}`);
  const form=page.getByRole('form',{name:'Premissas de liquidez'}), sent=[]; let release;
  await expect(page.getByTestId('liquidity-result').locator('.liq-card').first()).toBeVisible();
  // Leitor de tela navega por títulos: nenhum nível é pulado, do formulário ao gráfico.
  const levels=await page.locator('main :is(h1,h2,h3,h4)').evaluateAll(nodes=>nodes.filter(node=>node.offsetParent).map(node=>Number(node.tagName[1])));
  expect(levels.length).toBeGreaterThan(3);levels.forEach((level,i)=>expect(level).toBeLessThanOrEqual((levels[i-1]??0)+1));
  const held=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/finance/economic-scenarios/compare?**',async route=>{const body=route.request().postDataJSON();sent.push(body.args.funding.received_on);if(sent.length===1)await held;await route.fallback();});
  await form.getByLabel(/^Crédito entra em/).fill('2026-08-10');
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect.poll(()=>sent.length).toBe(1);
  await form.getByLabel(/^Crédito entra em/).fill('2026-09-10');
  await form.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect.poll(()=>sent).toEqual(['2026-08-10','2026-09-10']);
  await expect(page.getByTestId('liquidity-result')).not.toHaveAttribute('aria-busy','true');
  // Marca o resultado novo: a resposta velha trocaria o cartão. O HTML não serve: o gráfico se redesenha na largura real, com
  // outros rótulos no eixo, e abre o balão se ficar debaixo do ponteiro, sem que a resposta velha tenha chegado.
  const result=page.getByTestId('liquidity-result'),card=result.locator('.liq-card').first();
  const settledText=()=>result.evaluate(node=>{const copy=node.cloneNode(true);for(const tip of copy.querySelectorAll('.eco-tip, .eco-axis'))tip.remove();return copy.textContent;});
  await card.evaluate(node=>{node.dataset.shown='second';});
  const shown=await settledText();
  const late=page.waitForResponse(response=>response.url().includes('/economic-scenarios/compare')&&response.request().postDataJSON().args.funding.received_on==='2026-08-10');
  release();
  await late;
  await page.waitForTimeout(300);
  await expect(card).toHaveAttribute('data-shown','second');
  expect(await settledText()).toBe(shown);
});

test('liquidez com propostas: trocar de empresa leva as propostas dela, zera o caixa e diz quando uma sai do estudo',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const OTHER='00000000-0000-4000-8000-0000000000ee';
  const calls=await factorSetup(page,{answer:liquidityAnswer});
  await page.route('**/api/finance/entities?**',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,rows:[{id:ENT,name:'Entidade Teste 1',legal_name:'Entidade Teste 1 Ltda',status:'active'},{id:OTHER,name:'Entidade Teste 2',legal_name:'Entidade Teste 2 Ltda',status:'active'}],scope:'group',can_admin:true,base_currency:'BRL'})}));
  await page.route('**/api/finance/economic-scenarios/proposals?**',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,proposals:new URL(route.request().url()).searchParams.get('legal_entity_id')===OTHER?OFFERS.slice(0,1):OFFERS,operations:[],truncated:false})}));
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&propostas=${OFFERS[0].id},${OFFERS[1].id}`);
  const form=page.getByRole('form',{name:'Premissas de liquidez'});
  await expect(form.getByRole('checkbox',{name:/Alfa/})).toBeChecked();
  await form.locator('[name=cash_brl]').fill('500.000,00');
  const sent=calls.length;
  await page.getByLabel('Entidade').first().selectOption(OTHER);
  await expect(form).toContainText('1 proposta marcada saiu do estudo: a solicitação não está aberta para esta empresa.');
  await expect(form.getByRole('checkbox',{name:/Alfa/})).toBeChecked();
  await expect(form.locator('[name=cash_brl]')).toHaveValue('');
  await expect.poll(()=>calls.length).toBe(sent+1);
  expect(calls.at(-1).body.args.funding.proposal_ids).toEqual([OFFERS[0].id]);
});

test('cenário refeito: guardar pode continuar do anterior, que é consolidado antes; sem marcar, o anterior fica como está',async({page},info)=>{
  const {calls}=await savedSetup(page,{rows:savedRows.map((row,i)=>i?row:{...row,investigation:{...row.investigation,version:4}})});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&reabrir=${savedId(1)}`);
  const form=page.getByRole('form',{name:'Cenário: Cenário combinado'}),out=page.getByTestId('scenario-result');
  const written=()=>calls.filter(c=>/economic-investigations\/(create|transition)$/.test(c.path)).map(c=>[c.path.split('/').at(-1),c.body.supersedes_id??c.body.investigation_id??null]);
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  const follow=out.getByRole('checkbox',{name:'Continua “Aperto monetário com dólar alto”, que é consolidado e deixa de pedir revisão.'});
  await expect(follow).not.toBeChecked();
  await out.getByRole('button',{name:'Guardar cenário'}).click();
  await expect(out).toContainText('Cenário guardado como');
  expect(written()).toEqual([['create',null]]);
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  await follow.check();
  if(process.env.SHOTS)await out.screenshot({path:`${process.env.SHOTS}/cenario-continua-${info.project.name}.png`});
  await out.getByRole('button',{name:'Guardar cenário'}).click();
  await expect(out).toContainText('“Aperto monetário com dólar alto” foi consolidado e continua na lista.');
  expect(written()).toEqual([['create',null],['transition',savedId(1)],['create',savedId(1)]]);
  expect(calls.findLast(c=>c.path.endsWith('/transition')).body).toMatchObject({version:4,action:'consolidate'});
  // Continuado uma vez, deixa de ser oferecido.
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  await expect(out.getByRole('button',{name:'Guardar cenário'})).toBeVisible();
  await expect(follow).toHaveCount(0);
});

test('cenários guardados: guardar com o nome das hipóteses e achar na lista; o link da investigação reabre o formulário',async({page})=>{
  const {calls,current}=await savedSetup(page,{rows:savedRows.slice(1)});
  await openImpact(page);
  await openTab(page,'Vários fatores');
  const form=page.getByRole('form',{name:'Cenário: Cenário combinado'});
  await form.locator('[name="alternatives.0.shock_pp"]').fill('1');
  await form.getByRole('button',{name:'Calcular cenário'}).click();
  const out=page.getByTestId('scenario-result');
  const name=out.getByLabel('Nome do cenário');
  await expect(name).toHaveValue(/^CDI \+2 p\.p\., Dólar a R\$ 6/);
  await name.fill('Aperto monetário com dólar alto');
  current.unshift(savedRows[0]);
  await out.getByRole('button',{name:'Guardar cenário'}).click();
  await expect(out).toContainText('Cenário guardado como “Aperto monetário com dólar alto”');
  expect(calls.find(c=>c.path.endsWith('/create')).body.title).toBe('Aperto monetário com dólar alto');
  await out.getByRole('button',{name:'Ver cenários guardados'}).click();
  await expect(page.getByRole('tabpanel',{name:'Guardados'}).getByLabel('Aperto monetário com dólar alto',{exact:true})).toBeVisible();

  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&reabrir=${savedId(2)}`);
  await expect(page.locator('#main')).toContainText('Hipóteses de “Alívio de juros”');
  await expect(page.locator('[name="alternatives.0.shock_pp"]')).toHaveValue('-1');
  // Link para algo que não está mais entre os guardados: fica na lista e diz por quê.
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&reabrir=${savedId(9)}`);
  await expect(page.getByText('O cenário do link não está entre os guardados desta entidade.')).toBeVisible();
  await expect(page.getByRole('tab',{name:'Guardados'})).toHaveAttribute('aria-selected','true');
});

// ARA-51: alternativas de estrutura. A resposta simulada sai do MESMO motor do servidor, com a operação sintética abaixo.
const FAC2='00000000-0000-4000-8000-0000000000f2';
const exposureOf=(id,outstanding)=>({classification:'calculable_di_252',currency:'BRL',facility_id:id,balance:{outstanding,as_of:'2026-06-30'},declared_terms:{di_convention:'di_252_effective_multiplicative',di_percentage:100,spread_pct_year:3}});
const schedule={startDate:'2026-06-30',firstPaymentDate:'2026-07-10',termMonths:24,system:'sac',holidays:'2026-09-07,2026-10-12',feesAmount:0,graceMonths:0,source:'contrato'};
const structureOf=(row)=>({term_months:24,system:'sac',rate:{kind:'cdi',percentage:'100',spread_pct_year:'3'},...row});
const operationRows=[{facility_id:FAC,indexer:'cdi',name:'Capital de giro CDI',maturity_on:'2028-06-10',currency:'BRL',outstanding:'2000000.00',balance_as_of:'2026-06-30',status:'available',structure:structureOf()},
  {facility_id:FAC2,indexer:'cdi',name:'Capex da planta 2',maturity_on:'2030-01-15',currency:'BRL',outstanding:'900000.00',balance_as_of:'2026-06-30',status:'schedule_missing',structure:null}];
const FAC_IPCA='00000000-0000-4000-8000-0000000000f7';
const ipcaExposure={classification:'calculable_ipca',facility_id:FAC_IPCA,balance:{outstanding:'1500000.00',as_of:'2026-06-30'},starts_on:'2025-01-15',payment_day:'15',
  contract:{balance:'1500000.00',firstPaymentCompetence:'2026-07',termMonths:30,system:'sac',spreadPctYear:'6',lagMonths:2,negativeAllowed:false}};
const ipcaPublished=[{competence:'2026-05',value:'0.42',basis:'observed'}];
const ipcaRow={facility_id:FAC_IPCA,indexer:'ipca',name:'Debênture IPCA',maturity_on:'2028-12-15',currency:'BRL',outstanding:'1500000.00',balance_as_of:'2026-06-30',status:'available',structure:{term_months:30,system:'sac',rate:{kind:'ipca',spread_pct_year:'6'}}};
const FAC_FIXED='00000000-0000-4000-8000-0000000000f8';
const fixedFlows=Array.from({length:18},(_,i)=>({due_on:new Date(Date.UTC(2026,6+i,20)).toISOString().slice(0,10),principal_cents:4000000}));
const fixedRow={facility_id:FAC_FIXED,indexer:'pre',name:'Financiamento da frota',maturity_on:'2027-12-20',currency:'BRL',outstanding:'720000.00',balance_as_of:'2026-06-30',status:'available',structure:{term_months:18,system:'sac',rate:{kind:'fixed',annual_pct:'16.5'}}};
async function alternativesSetup(page,{operations=operationRows,other_indexers=2,saved=[],covenants=[],unit_covenants=0}={}){
  const calls=await factorSetup(page,{answer:combinedAnswer});
  await page.route(/\/api\/finance\/economic-scenarios\/(operations|alternatives|saved)/,async route=>{
    const request=route.request();const path=new URL(request.url()).pathname.replace('/api/finance/','');
    let body;
    if(path.endsWith('operations'))body={as_of:'2026-06-30',operations,truncated:false,other_indexers,covenants,unit_covenants};
    else if(path.endsWith('saved'))body={truncated:false,saved};
    else if(path.endsWith('saved-changes'))body={until:'2026-06-30T15:00:00Z',changes:saved.map(({id})=>({id,since:'2026-05-29T12:00:00.000Z',unread:[],operations:[],covenants:[]}))};
    else{
      const {args}=request.postDataJSON();calls.push({path,body:request.postDataJSON()});
      if(args.facility_id===FAC_FIXED){
        const {ok:_ok,...values}=projectFixedAlternatives({facility:{currency:'BRL',rate_pct_year:'16.5000',amortization:'sac',starts_on:'2025-01-20'},item:{status:'available',outstanding:720000,as_of:'2026-06-30',cashflows:fixedFlows},
          asOf:'2026-06-30',basis:args.fixed_rate_basis,alternatives:args.alternatives,discountPct:args.discount_rate_pct_year});
        await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,status:'calculated',as_of:'2026-06-30',data:{operation:{facility_id:FAC_FIXED,name:'Financiamento da frota'},schedule_basis:'registered',...values}})});
        return;
      }
      if(args.facility_id===FAC_IPCA){
        const {ok:_ok,published_through,...values}=projectIpcaAlternatives({exposure:ipcaExposure,asOf:'2026-06-30',observations:ipcaPublished,annualIpcaPct:args.ipca_pct??'4.9',alternatives:args.alternatives,discountPct:args.discount_rate_pct_year});
        await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,status:'calculated',as_of:'2026-06-30',data:{operation:{facility_id:FAC_IPCA,name:'Debênture IPCA'},
          ipca:{annual_pct:args.ipca_pct??'4.9',basis:args.ipca_pct?'declared':'observed',from:args.ipca_pct?null:'2025-06',through:args.ipca_pct?null:'2026-05',published_through,index_read:true},schedule_basis:'contract',...values}})});
        return;
      }
      const out=projectDebtAlternatives({exposure:exposureOf(args.facility_id,'2000000.00'),premises:schedule,asOf:'2026-06-30',annualDiPct:args.cdi_pct??'14.15',alternatives:args.alternatives,discountPct:args.discount_rate_pct_year,...(args.covenant?.period_months?{interestMonths:args.covenant.period_months}:{})});
      const {ok,...values}=out;
      if(ok&&args.covenant)values.covenant=structureCovenant({facts:LIMITS[args.covenant.covenant_title],title:args.covenant.covenant_title,values:args.covenant,study:out});
      body=ok?{status:'calculated',as_of:'2026-06-30',data:{operation:{facility_id:args.facility_id,name:'Capital de giro CDI'},cdi:{annual_pct:args.cdi_pct??'14.15',basis:args.cdi_pct?'declared':'observed',window_to:'2026-06-29'},schedule_basis:'contract',...values}}
        :{status:'not_calculated',reason:out.reason,reason_text:'O cálculo não aceita esta combinação de valores.',data:null};
    }
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,...body})});
  });
  return calls;
}
const amountIn=async(row,column)=>{const text=await row.getByRole('cell').nth(column).locator('.alt-value').innerText();return Number(text.replace(/[^\d,-]/g,'').replace(',','.'));};

test('alternativas: compara amortizar e alongar contra a estrutura de hoje, guarda e leva à solicitação sem a taxa',async({page},info)=>{
  const calls=await alternativesSetup(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&operacao=${FAC}`);
  const panel=page.getByRole('tabpanel',{name:'Alternativas'});
  await expect(panel.getByLabel('Operação')).toHaveValue(FAC);
  await expect(panel.getByLabel('Hoje: Capital de giro CDI')).toContainText('CDI + 3% a.a.');
  await expect(panel).toContainText('2 operações ativas usam outro indexador ou outra moeda');
  const first=panel.getByRole('group',{name:'Alternativa 1'});
  await first.getByLabel('Amortizar agora (R$)').fill('500.000,00');
  await panel.getByRole('button',{name:'Comparar com hoje'}).click();
  await expect(panel.getByRole('alert')).toContainText('informe o custo da mudança');
  expect(calls,'sem custo declarado nada é calculado').toHaveLength(0);
  await first.getByLabel(/Custo da mudança/).fill('0');
  await panel.getByRole('button',{name:'Adicionar alternativa'}).click();
  const second=panel.getByRole('group',{name:'Alternativa 2'});
  await expect(second.getByLabel('Amortizar agora (R$)')).toBeFocused();
  await second.getByLabel(/Prazo a partir de hoje/).fill('48');
  await expect(second.getByLabel('Nova taxa')).toBeHidden();
  await second.getByLabel('Taxa',{exact:true}).selectOption('fixed');
  await second.getByLabel('Taxa prefixada (% a.a.)').fill('16,5');
  await second.getByLabel(/Custo da mudança/).fill('12.500');
  await panel.getByRole('button',{name:'Comparar com hoje'}).click();
  const out=page.getByTestId('alternatives-result');
  const board=out.getByRole('table',{name:/hoje e alternativas/});
  await expect(board).toBeVisible();
  expect(calls[0].body.args).toEqual({facility_id:FAC,alternatives:[{label:'Amortizar',prepayment_brl:500000,cost_brl:0},{label:'48 meses, Prefixada',term_months:48,fixed_rate_pct_year:'16.5',cost_brl:12500}]});
  // Os números da tela são os do motor: a diferença mostrada fecha com os dois valores.
  const interest=board.getByRole('row',{name:/Juros e custo até o fim/});
  const [today,shorter,longer]=[await amountIn(interest,1),await amountIn(interest,2),await amountIn(interest,3)];
  expect(shorter).toBeLessThan(today);expect(longer).toBeGreaterThan(today);
  await expect(interest.getByRole('cell').nth(2).locator('.alt-delta')).toHaveText(`−${(today-shorter).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}`);
  await expect(board.getByRole('row',{name:/Caixa agora/}).getByRole('cell').nth(3)).toContainText('R$\u00a012.500,00');
  await expect(out).toContainText('não são oferta nem recomendação');
  await expect(out).not.toContainText(/melhor|vencedor|economia de/i);
  // O gráfico responde ao teclado e mostra o valor de cada série.
  const chart=out.getByRole('group',{name:/Pagamento de cada mês/});
  await chart.focus();await page.keyboard.press('ArrowRight');
  await expect(chart.locator('.eco-tip dt')).toHaveText(['Hoje','Amortizar','48 meses, Prefixada']);
  if(process.env.SHOTS)await page.locator('#main').screenshot({path:`${process.env.SHOTS}/alternativas-${info.project.name}.png`});
  await page.keyboard.press('Escape');await expect(chart.locator('.eco-tip')).toBeHidden();
  // Com o ponteiro parado sobre o gráfico, Esc fecha e continua fechado: o Safari reenvia o movimento na mesma posição.
  // O ponteiro do navegador fica no mesmo lugar do movimento reenviado; em posições diferentes, o reenvio do próprio Safari reabriria o gráfico.
  await chart.scrollIntoViewIfNeeded();
  const at=await chart.evaluate(node=>{const box=node.getBoundingClientRect();return {clientX:Math.round(box.left+box.width*0.8),clientY:Math.round(box.top+60)};});
  const moveTo=dx=>page.mouse.move(at.clientX+dx,at.clientY),resent=()=>chart.dispatchEvent('pointermove',at);
  await moveTo(-20);await moveTo(0);await expect(chart.locator('.eco-tip')).toBeVisible();
  await page.keyboard.press('Escape');await resent();await resent();await expect(chart.locator('.eco-tip')).toBeHidden();
  await moveTo(-40);await expect(chart.locator('.eco-tip')).toBeVisible();
  await page.keyboard.press('Escape');await expect(chart.locator('.eco-tip')).toBeHidden();
  const request=out.getByRole('link',{name:'Solicitar: 48 meses, Prefixada'});
  await expect(request).toHaveAttribute('href',`/finance/new-rfq.html?refinance=${FAC}&valor=2000000.00&prazo=48`);
  await expect(out.getByLabel('Nome do cenário')).toHaveValue(/^Capital de giro CDI: amortiza R\$\s500\.000,00, sem custo ou 48 meses/);
  await out.getByRole('button',{name:'Guardar cenário'}).click();
  await expect(out).toContainText('Cenário guardado como');
  expect(calls.at(-2).body.objective_kind).toBe('refinancing');
  expect(calls.at(-1).body).toMatchObject({tool:'compare_debt_alternatives',args:calls[0].body.args});
  const text=await out.innerText();
  expect(text).not.toMatch(UUID);expect(text).not.toMatch(/\d{4}-\d{2}\b|compare_debt|null|undefined/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
});

// ARA-51: cada estrutura contra um covenant. Cláusulas SINTÉTICAS; o índice sai do mesmo módulo do servidor.
const LIMITS={'Alavancagem máxima':{metric:'Dívida bruta / EBITDA',operator:'le',threshold:'3.0000',unit:'ratio'},'Cobertura de juros':{metric:'EBITDA / despesa financeira',operator:'ge',threshold:'2.0000',unit:'ratio'}};
const limitRows=Object.entries(LIMITS).map(([title,facts])=>({title,kind:structureClause(facts,title).kind,name:structureClause(facts,title).name,limit:limitText(facts)}));
test('alternativas numa unidade: a cláusula da empresa se escolhe pelo nome e pede os valores da empresa; na empresa, a da unidade é apontada',async({page})=>{
  const label='Alavancagem máxima (Vitta Logística)',panel=page.getByRole('tabpanel',{name:'Alternativas'}),open=async()=>{await page.goto(`/finance/economic-impact.html?entidade=${ENT}&operacao=${FAC}`);await panel.getByText('Covenant (opcional)').click();};
  await alternativesSetup(page,{covenants:[{...limitRows[0],title:label,company:'Vitta Logística'},limitRows[1]]});await open();
  await panel.getByLabel('Cláusula').selectOption(label);
  await expect(panel).toContainText('Cláusula de Vitta Logística, a empresa desta unidade: informe os valores da empresa inteira.');
  await panel.getByLabel('Cláusula').selectOption('Cobertura de juros');await expect(panel).not.toContainText('a empresa desta unidade');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
  await alternativesSetup(page,{unit_covenants:2});await open();
  await expect(panel).toContainText('As unidades dela têm covenants próprios: para comparar com eles, escolha a unidade.');
});

test('alternativas: a dívida de hoje da cláusula vem da carteira a pedido; a de cobertura não a oferece',async({page})=>{
  await alternativesSetup(page,{covenants:[{...limitRows[0],debt:{net:false,part:'all',said:'Dívida bruta',entity:null}},{...limitRows[1],debt:null}]});
  const asked=await registeredDebt(page,{currency:'USD',total:'1000000.00'}),panel=page.getByRole('tabpanel',{name:'Alternativas'}),known=panel.getByTestId('registered-debt');
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&operacao=${FAC}`);await panel.getByText('Covenant (opcional)').click();
  await panel.getByLabel('Cláusula').selectOption('Alavancagem máxima');await known.getByRole('button').click();
  await known.getByRole('button',{name:'Usar esta dívida'}).click();await expect(known.getByRole('alert')).toHaveText('Informe quantos reais valia um dólar nessa data.');
  await known.getByLabel(/^Dólar em/).fill('5,5');await known.getByRole('button',{name:'Usar esta dívida'}).click();
  await expect(panel.getByLabel('Dívida bruta hoje (R$)')).toHaveValue('5.500.000,00');expect(asked).toEqual([[null,new Date().toISOString().slice(0,10)]]);
  await panel.getByLabel('Cláusula').selectOption('Cobertura de juros');await expect(known).toHaveCount(0);await expect(panel.getByLabel('Despesa financeira do período (R$)')).toHaveValue('');
  await panel.getByLabel('Cláusula').selectOption('Alavancagem máxima');await expect(known.getByRole('button',{name:/^Ver a dívida registrada/})).toBeVisible();await expect(panel.getByLabel('Dívida bruta hoje (R$)')).toHaveValue('');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
});

test('alternativas contra o covenant: os valores são da pessoa, o índice aparece com cada estrutura e o guardado volta inteiro',async({page},info)=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const covenant={covenant_title:'Cobertura de juros',ebitda_brl:1500000,interest_expense_brl:800000,period_months:12};
  const saved=[describeSaved({id:savedId(5),title:'Alongar e a cobertura',state:'open',as_of:'2026-05-29'},[{seq:1,tool:'compare_debt_alternatives',status:'ok',executed_at:'2026-05-29T12:00:00Z',args:{facility_id:FAC,alternatives:[{label:'Mais prazo',term_months:60,cost_brl:0}],covenant},result:{data:{}}}])];
  const calls=await alternativesSetup(page,{covenants:limitRows,saved});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&operacao=${FAC}`);
  const panel=page.getByRole('tabpanel',{name:'Alternativas'}),result=page.getByTestId('alternatives-result');
  const first=panel.getByRole('group',{name:'Alternativa 1'});
  await first.getByLabel('Amortizar agora (R$)').fill('600.000,00');await first.getByLabel(/Custo da mudança/).fill('0');
  await panel.getByText('Covenant (opcional)').click();
  await panel.getByLabel('Cláusula').selectOption('Alavancagem máxima');
  await panel.getByRole('button',{name:'Comparar com hoje'}).click();
  await expect(panel.getByRole('alert')).toHaveText('Covenant: informe o EBITDA, acima de zero.Covenant: informe a dívida bruta. Se não houver, escreva 0.');
  await panel.getByLabel('EBITDA (R$)').fill('2.000.000,00');await panel.getByLabel('Dívida bruta hoje (R$)').fill('6.400.000,00');await panel.getByLabel('Queda do EBITDA (%)').fill('10');
  await panel.getByRole('button',{name:'Comparar com hoje'}).click();
  const table=result.getByRole('table',{name:'Alavancagem máxima, limite ≤ 3x'});
  await expect(table.getByRole('row',{name:/^Hoje/})).toContainText(/3,2x, acima do limite em R\$\s400\.000,00/);
  await expect(table.getByRole('row',{name:/^Amortizar/})).toContainText(/2,9x, folga de R\$\s200\.000,00/);
  await expect(table.getByRole('row',{name:/^Amortizar/})).toContainText(/3,22x, acima do limite em R\$\s400\.000,00/);
  await expect(result).toContainText(/Para chegar ao limite, a dívida bruta precisa cair R\$\s400\.000,00\. Não confirma conformidade nem prevê EBITDA\./);
  expect(calls.at(-1).body.args.covenant).toEqual({covenant_title:'Alavancagem máxima',ebitda_brl:2000000,debt_brl:6400000,ebitda_drop_pct:10});
  expect(await result.innerText()).not.toMatch(/undefined|null|NaN\b|recomendamos/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
  if(process.env.SHOTS)await panel.screenshot({path:`${process.env.SHOTS}/covenant-estrutura-${info.project.name}.png`});
  // Outra cláusula, outra natureza: os valores são pedidos de novo.
  await panel.getByLabel('Cláusula').selectOption('Cobertura de juros');
  await expect(panel.getByLabel('EBITDA do período (R$)')).toHaveValue('');
  await expect(panel.getByLabel('Despesa financeira do período (R$)')).toHaveValue('');
  // Cenário guardado: a cláusula, os valores e o período voltam, e o cálculo usa os mesmos.
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&reabrir=${savedId(5)}`);
  await expect(panel.getByLabel('Cláusula')).toHaveValue('Cobertura de juros');
  await expect(panel.getByLabel('Despesa financeira do período (R$)')).toHaveValue('800.000,00');
  await panel.getByRole('button',{name:'Comparar com hoje'}).click();
  await expect(result.getByRole('table',{name:'Cobertura de juros, mínimo ≥ 2x'}).getByRole('row',{name:/^Mais prazo/})).toContainText(/abaixo do mínimo: R\$\s[\d.,]+ de despesa a mais do que ele permite/);
  await expect(result).toContainText('em 12 meses, informados por você. Troca, nessa despesa, os juros desta operação até 10/06/2027 pelos de cada estrutura.');
  expect(calls.at(-1).body.args.covenant).toEqual(covenant);
});

// ARA-51: a estrutura estudada dentro do plano de caixa. Estruturas, parcelas e saldo saem dos mesmos módulos do servidor.
function structureAnswer({args},query){
  const asOf=query.get('as_of'),study=args.restructure,annualDiPct='14.15';
  const compared=(alternatives,di)=>projectDebtAlternatives({exposure:exposureOf(FAC,'2000000.00'),premises:{...schedule,startDate:asOf},asOf,annualDiPct:di,alternatives});
  const part=di=>({channel:'cdi',flows:compared([{label:'x',term_months:12,cost_brl:0}],di).schedules[0].map(row=>({due_on:row.on,principal:BigInt(row.principal),interest:BigInt(row.interest)}))});
  const channel=own=>({facility_ids:[FAC],periods:own.flows.map(row=>({period_end:row.due_on,installment_cents:row.principal+row.interest,interest_cents:row.interest}))});
  const now=part(annualDiPct),worseDi=args.cdi_shock_pp?String(Number(annualDiPct)+Number(args.cdi_shock_pp)):null;
  const engine=own=>hypothesis=>liquidityPosition({asOf,horizonMonths:args.horizon_months,active:[{id:FAC,name:'Capital de giro CDI',currency:'BRL'}],cdi:channel(own),ipca:{facility_ids:[],periods:[]},declared:[],
    cash:args.cash_brl===undefined?null:{amount:declaredAmount(args.cash_brl),source:args.cash_source},inflow:args.inflow_monthly_brl===undefined?null:{amount:declaredAmount(args.inflow_monthly_brl),source:args.inflow_source},outflows:args.outflow_source?{source:args.outflow_source}:null,
    minimumCash:declaredAmount(args.minimum_cash_brl),events:hypothesis?.events??[],hypothesis:hypothesis?.hypothesis??null});
  const base=engine(now)(),moved=worseDi?part(worseDi):null,stressed=moved?engine(moved)():null;
  const {ok:_ok,...structure}=study?structurePlans({facility_id:FAC,operation:'Capital de giro CDI',asOf,study:compared(study.alternatives,annualDiPct),part:now,project:engine(now),stress:moved?{study:compared(study.alternatives,worseDi),part:moved,project:engine(moved)}:null}):{};
  const dues=monthDues({asOf,months:base.months,position:base.position,operations:[{facility_id:FAC,operation:'Capital de giro CDI',flows:now.flows}]});
  return {kind:'liquidity',as_of:asOf,status:'calculated',reason:null,coverage:'declared_premises',coverage_gaps:['tarifas não são projetadas'],blocks:[],sources:[{source_id:'x',label:'Calendário de liquidez',basis:'simulated',href:'/finance/portfolio.html'}],
    plan:liquidityPlan({as_of:asOf,horizon_months:args.horizon_months,...base,tight_months:dues,scenario:stressed?{cdi_shock_pp:args.cdi_shock_pp,position:stressed.position,months:stressed.months}:null,...(study?{structure}:{})})};
}
const structureSetup=async(page,answer=structureAnswer,options={})=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const calls=await alternativesSetup(page,options);
  await page.route(/\/api\/finance\/economic-scenarios\/compare/,async route=>{const body=route.request().postDataJSON();calls.push({path:'compare',body});await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,...answer(body,new URL(route.request().url()).searchParams)})});});
  return calls;
};
const cashPremises=async(panel,{cash='300.000,00',inflow='60.000,00'}={})=>{
  await panel.getByLabel('Caixa na data de corte (R$)').fill(cash);await panel.getByLabel('De onde vem o caixa').fill('Saldo consolidado dos bancos');
  await panel.getByLabel('Entrada líquida por mês (R$)').fill(inflow);await panel.getByLabel('De onde vem a entrada por mês').fill('Orçamento aprovado');
  await panel.getByLabel('Quem conferiu as saídas').fill('Tesouraria conferiu a lista');
};

test('estrutura no plano de caixa: vai de Alternativas, diz se o mês apertado se resolve, volta para mudar e sai do plano',async({page},info)=>{
  const calls=await structureSetup(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&operacao=${FAC}`);
  const alternatives=page.getByRole('tabpanel',{name:'Alternativas'}),liquidity=page.getByRole('tabpanel',{name:'Liquidez'});
  const first=alternatives.getByRole('group',{name:'Alternativa 1'});
  await first.getByLabel(/Prazo a partir de hoje/).fill('60');await first.getByLabel(/Custo da mudança/).fill('8.000');
  await alternatives.getByRole('button',{name:'Adicionar alternativa'}).click();
  const second=alternatives.getByRole('group',{name:'Alternativa 2'});
  await second.getByLabel('Amortizar agora (R$)').fill('600.000,00');await second.getByLabel(/Custo da mudança/).fill('0');
  await alternatives.getByRole('button',{name:'Comparar com hoje'}).click();
  await page.getByTestId('alternatives-result').getByRole('button',{name:'Ver no plano de caixa'}).click();
  await expect(page.getByRole('tab',{name:'Liquidez'})).toHaveAttribute('aria-selected','true');
  const out=page.getByTestId('liquidity-result'),table=out.getByRole('table',{name:'Caixa com cada estrutura'});
  // Sem caixa declarado ainda não há saldo: o quadro mostra o que a dívida leva com cada estrutura.
  await expect(table.getByRole('columnheader')).toHaveText(['Estrutura','Pago agora','Parcelas da operação','Dívida no período']);
  await expect(out).toContainText('Para ver o saldo de caixa, falta');
  await cashPremises(liquidity);
  await liquidity.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect(table.getByRole('columnheader').nth(3)).toHaveText('Menor saldo');
  const args=calls.at(-1).body.args;
  expect(args.restructure).toEqual({facility_id:FAC,alternatives:[{label:'60 meses',term_months:60,cost_brl:8000},{label:'Amortizar',prepayment_brl:600000,cost_brl:0}]});
  const reading=out.locator('.liq-card').filter({has:page.getByRole('table',{name:'Caixa com cada estrutura'})}).getByRole('note');
  await expect(reading.getByRole('listitem').first()).toHaveText(/^Com “60 meses”, o saldo deixa de ficar abaixo de zero até mai\/2027: o menor saldo é R\$\s[\d.,]+, em .*Depois de mai\/2027 a operação ainda paga R\$\s[\d.,]+; hoje, R\$\s[\d.,]+\.$/);
  await expect(reading.getByRole('listitem').nth(1)).toHaveText(/^Com “Amortizar”, o saldo ainda fica abaixo de zero: no pior mês, .*, faltam R\$\s[\d.,]+\. Hoje faltam R\$\s[\d.,]+ em mai\/2027\./);
  await expect(table.getByRole('row',{name:/^Hoje/})).toContainText('24 meses, SAC, CDI + 3% a.a.');
  await expect(table.getByRole('row',{name:/Amortizar/})).toContainText(/R\$\s600\.000,00/);
  const chart=out.getByRole('group',{name:/Saldo de caixa no fim de cada mês/});
  await chart.focus();await page.keyboard.press('ArrowRight');
  await expect(chart.locator('.eco-tip dt')).toHaveText(['Estrutura de hoje','Com 60 meses','Com Amortizar']);
  await page.keyboard.press('Escape');
  await expect(out).toContainText('não é oferta nem recomendação');
  const text=await out.innerText();
  expect(text).not.toMatch(UUID);expect(text).not.toMatch(/undefined|null|NaN\b|melhor|recomendamos/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
  if(process.env.SHOTS)await page.locator('#main').screenshot({path:`${process.env.SHOTS}/estrutura-caixa-${info.project.name}.png`});
  // O próximo passo leva o saldo e o prazo da estrutura à solicitação, nunca a taxa testada.
  await expect(out.getByRole('link',{name:'Solicitar: 60 meses'})).toHaveAttribute('href',new RegExp(`new-rfq\\.html\\?refinance=${FAC}&valor=2000000\\.00&prazo=60`));
  await expect(out.getByRole('link',{name:'Solicitar: Amortizar'})).toHaveAttribute('href',/valor=1400000\.00&prazo=24/);
  // Guardar leva a estrutura junto, com o nome dela.
  await expect(out.getByLabel('Nome do cenário')).toHaveValue(/^12 meses, estruturas “60 meses” ou “Amortizar”, caixa de/);
  // De volta a Alternativas com o que está no plano, e de novo ao plano com o caixa ainda preenchido.
  await liquidity.getByRole('button',{name:'Mudar em Alternativas'}).click();
  await expect(alternatives).toContainText('Estruturas que estão no plano de caixa');
  await expect(first.getByLabel(/Prazo a partir de hoje/)).toHaveValue('60');
  await first.getByLabel(/Prazo a partir de hoje/).fill('48');await first.getByLabel('Nome').fill('');
  await alternatives.getByRole('button',{name:'Comparar com hoje'}).click();
  await page.getByTestId('alternatives-result').getByRole('button',{name:'Ver no plano de caixa'}).click();
  await expect(table.getByRole('row',{name:/48 meses/})).toBeVisible();
  await expect(liquidity.getByLabel('Caixa na data de corte (R$)')).toHaveValue('300.000,00');
  await liquidity.getByRole('button',{name:'Tirar do plano'}).click();
  await expect(table).toHaveCount(0);
  expect(calls.at(-1).body.args).not.toHaveProperty('restructure');
  await expect(liquidity.getByRole('button',{name:'Montar em Alternativas'})).toBeVisible();
});

test('estrutura no plano de caixa: o mês do menor saldo leva à operação que vence nele, e o choque aparece ao lado',async({page},info)=>{
  const calls=await structureSetup(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity`);
  const liquidity=page.getByRole('tabpanel',{name:'Liquidez'}),alternatives=page.getByRole('tabpanel',{name:'Alternativas'}),out=page.getByTestId('liquidity-result');
  await cashPremises(liquidity,{cash:'5.000.000,00'});
  await liquidity.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect(out).toContainText('Menor saldo');
  await expect(out.getByRole('button',{name:/Estudar outra estrutura/}),'sem aperto, sem atalho').toHaveCount(0);
  await liquidity.getByLabel('Caixa na data de corte (R$)').fill('300.000,00');
  await liquidity.getByText('Estresse: CDI e entradas').click();await liquidity.getByLabel('Mudança no CDI (p.p.)').fill('2');
  await liquidity.getByRole('button',{name:'Calcular o saldo'}).click();
  if(process.env.SHOTS){await expect(out.getByRole('button',{name:/Estudar outra estrutura/})).toBeVisible();await out.screenshot({path:`${process.env.SHOTS}/estrutura-atalho-${info.project.name}.png`});}
  await out.getByRole('button',{name:'Estudar outra estrutura para Capital de giro CDI'}).click();
  await expect(alternatives.getByLabel('Operação')).toHaveValue(FAC);
  const first=alternatives.getByRole('group',{name:'Alternativa 1'});
  await first.getByLabel('Taxa',{exact:true}).selectOption('fixed');await first.getByLabel('Taxa prefixada (% a.a.)').fill('15');
  await first.getByLabel(/Prazo a partir de hoje/).fill('60');await first.getByLabel(/Custo da mudança/).fill('0');
  await alternatives.getByText('CDI e valor presente (opcional)').click();await alternatives.getByLabel('CDI até o fim (% a.a.)').fill('10');
  await alternatives.getByRole('button',{name:'Comparar com hoje'}).click();
  const result=page.getByTestId('alternatives-result');
  await expect(result).toContainText('O plano usa o índice de hoje para toda a dívida, não o que você informou aqui.');
  await result.getByRole('button',{name:'Ver no plano de caixa'}).click();
  const table=out.getByRole('table',{name:'Caixa com cada estrutura'});
  await expect(table.getByRole('row',{name:/^Hoje/})).toContainText(/com CDI \+2/);
  await expect(liquidity.getByLabel('Mudança no CDI (p.p.)')).toHaveValue('2');
  expect(calls.at(-1).body.args).toMatchObject({cdi_shock_pp:'2',cash_brl:300000,restructure:{facility_id:FAC}});
  expect(calls.at(-1).body.args).not.toHaveProperty('cdi_pct');
});

test('estrutura no plano de caixa: recusa diz o que corrigir, a contagem de dias que falta aparece e o guardado volta inteiro',async({page})=>{
  const args={horizon_months:12,cash_brl:900000,cash_source:'Saldo consolidado dos bancos',restructure:{facility_id:FAC,alternatives:[{label:'Mais prazo',term_months:60,cost_brl:0}]}};
  const saved=[describeSaved({id:savedId(4),title:'Alongar o giro no caixa',state:'open',as_of:'2026-05-29'},[{seq:1,tool:'project_liquidity_position',status:'ok',executed_at:'2026-05-29T12:00:00Z',args,result:{data:{}}}])];
  let reason='basis_required',text='Escolha como o contrato conta os juros desta operação prefixada.';
  const calls=await structureSetup(page,(body,query)=>reason?{status:'not_calculated',reason:'structure_not_applied',structure_reason:reason,reason_text:text,plan:null,blocks:[],sources:[],coverage_gaps:[]}:structureAnswer(body,query),{saved});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&reabrir=${savedId(4)}`);
  const liquidity=page.getByRole('tabpanel',{name:'Liquidez'}),out=page.getByTestId('liquidity-result');
  await expect(out).toContainText(text);
  expect(calls.at(-1).body.args.restructure).toEqual(args.restructure);
  await expect(liquidity).toContainText('Mais prazo: 60 meses, sem custo');
  await expect(liquidity.getByLabel('Juros das prefixadas')).toBeVisible();
  reason=null;
  await liquidity.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect(out.getByRole('table',{name:'Caixa com cada estrutura'})).toContainText('Mais prazo');
  await expect(liquidity.locator('.liq-structure')).toContainText('Capital de giro CDI');
  // Uma pergunta por vez: com uma perda marcada junto, a tela pede para escolher.
  await boardRoute(page);
  await liquidity.getByText('Perda de uma instituição').click();
  await liquidity.getByLabel(/Banco Sintético Alfa/).check();
  await liquidity.getByRole('button',{name:'Calcular o saldo'}).click();
  await expect(liquidity.getByRole('alert')).toContainText('Uma pergunta por vez');
});

test('alternativas: link para operação que não dá para comparar avisa, em vez de abrir outra no lugar dela',async({page})=>{
  await alternativesSetup(page,{operations:[operationRows[0],ipcaRow],other_indexers:1});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&operacao=00000000-0000-4000-8000-0000000000fe`);
  const panel=page.getByRole('tabpanel',{name:'Alternativas'}),warning=panel.getByText('A operação do link não está entre as que dá para comparar aqui. Ela pode estar encerrada, em outra moeda, em outro indexador ou em outra empresa. A escolhida abaixo é “Capital de giro CDI”.');
  await expect(warning).toBeVisible();
  await expect(panel.getByLabel('Operação')).toHaveValue(FAC);
  // Escolher uma operação responde ao aviso.
  await panel.getByLabel('Operação').selectOption(ipcaRow.facility_id);
  await expect(warning).toHaveCount(0);
});

test('alternativas em IPCA: pede só o que vale para o índice, separa a correção e mantém o que serve ao trocar de operação',async({page},info)=>{
  const calls=await alternativesSetup(page,{operations:[operationRows[0],ipcaRow],other_indexers:1});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&operacao=${FAC}`);
  const panel=page.getByRole('tabpanel',{name:'Alternativas'});
  const first=panel.getByRole('group',{name:'Alternativa 1'});
  await first.getByLabel(/Prazo a partir de hoje/).fill('48');
  await first.getByLabel(/Custo da mudança/).fill('0');
  await first.getByLabel('Taxa',{exact:true}).selectOption('percentage');
  await first.getByLabel('Percentual do CDI (%)').fill('108');
  // Trocar de operação: prazo e custo valem nas duas; o percentual do CDI não existe em IPCA e sai do formulário.
  await panel.getByLabel('Operação').selectOption(FAC_IPCA);
  await expect(panel.getByLabel('Hoje: Debênture IPCA')).toContainText('IPCA + 6% a.a.');
  await expect(first.getByLabel(/Prazo a partir de hoje/)).toHaveValue('48');
  await expect(first.getByLabel('Taxa',{exact:true})).toHaveValue('');
  await expect(first.getByLabel('Taxa',{exact:true}).locator('option')).toHaveText(['Manter como está','Mudar o spread','Trocar por prefixada']);
  await expect(panel.getByText('CDI até o fim')).toHaveCount(0);
  await first.getByLabel('Taxa',{exact:true}).selectOption('real');
  await first.getByLabel('Spread sobre o IPCA (% a.a.)').fill('5,25');
  await panel.getByRole('button',{name:'Adicionar alternativa'}).click();
  const second=panel.getByRole('group',{name:'Alternativa 2'});
  await second.getByLabel('Taxa',{exact:true}).selectOption('fixed');
  await second.getByLabel('Taxa prefixada (% a.a.)').fill('11,5');
  await second.getByLabel(/Custo da mudança/).fill('3.000');
  await panel.getByRole('button',{name:'Comparar com hoje'}).click();
  const out=page.getByTestId('alternatives-result');
  await expect(out).toContainText('IPCA publicado até 05/2026 e, depois, 4,9% em 12 meses, acumulado de 06/2025 a 05/2026');
  expect(calls.at(-1).body.args).toEqual({facility_id:FAC_IPCA,alternatives:[{label:'48 meses, Novo spread',term_months:48,real_rate_pct_year:'5.25',cost_brl:0},{label:'Prefixada',fixed_rate_pct_year:'11.5',cost_brl:3000}]});
  const board=out.getByRole('table',{name:/hoje e alternativas/});
  await expect(board.getByRole('row',{name:/Juros, correção e custo até o fim/})).toBeVisible();
  await expect(board).toContainText('IPCA + 5,25% a.a.');
  await expect(out).toContainText('Nos meses sem índice publicado, o IPCA fica constante até o fim. A taxa prefixada é convertida em doze meses iguais.');
  if(process.env.SHOTS)await page.locator('#main').screenshot({path:`${process.env.SHOTS}/alternativas-ipca-${info.project.name}.png`});
  const text=await out.innerText();
  expect(text).not.toMatch(/CDI|melhor|vencedor|null|undefined/);expect(text).not.toMatch(UUID);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
  await out.getByRole('button',{name:'Guardar cenário'}).click();
  await expect(out).toContainText('Cenário guardado como “Debênture IPCA: 48 meses, IPCA + 5,25% a.a.');
  expect(calls.at(-1).body).toMatchObject({tool:'compare_debt_alternatives',args:{facility_id:FAC_IPCA}});
});

test('alternativas em IPCA: cenário guardado volta com o IPCA e o spread; operação incompleta leva ao registro',async({page})=>{
  const args={facility_id:FAC_IPCA,ipca_pct:'4.2',alternatives:[{label:'Menos juros',real_rate_pct_year:'5.5',cost_brl:0}]};
  const saved=[describeSaved({id:savedId(4),title:'Juros da debênture',state:'open',as_of:'2026-05-29'},[{seq:1,tool:'compare_debt_alternatives',status:'ok',executed_at:'2026-05-29T12:00:00Z',args,result:{data:{}}}])];
  const calls=await alternativesSetup(page,{saved,operations:[operationRows[0],ipcaRow]});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&reabrir=${savedId(4)}`);
  const panel=page.getByRole('tabpanel',{name:'Alternativas'});
  await expect(panel).toContainText('Hipóteses de “Juros da debênture”');
  await expect(panel.getByLabel(/IPCA até o fim/)).toHaveValue('4,2');
  await expect(panel.getByRole('group',{name:'Alternativa 1'}).getByLabel('Spread sobre o IPCA (% a.a.)')).toHaveValue('5,5');
  await panel.getByRole('button',{name:'Comparar com hoje'}).click();
  await expect.poll(()=>calls.length).toBe(1);
  expect(calls[0].body.args).toEqual(args);
  await page.unrouteAll({behavior:'wait'});
  await alternativesSetup(page,{operations:[{...ipcaRow,status:'incomplete',structure:null}],other_indexers:0});
  await page.goto('about:blank');await page.goto(`/finance/economic-impact.html?entidade=${ENT}#alternativas`);
  await expect(panel).toContainText('Faltam termos do contrato ou um saldo válido');
  await expect(panel.getByRole('link',{name:'Abrir a operação'})).toHaveAttribute('href',`/finance/portfolio.html#facility-${FAC_IPCA}`);
  await expect(panel.getByRole('button',{name:'Comparar com hoje'})).toBeHidden();
});

test('alternativas em prefixada: a contagem de dias é da pessoa, não há índice, e o que falta no registro leva à operação',async({page},info)=>{
  const calls=await alternativesSetup(page,{operations:[fixedRow,{...fixedRow,facility_id:FAC2,name:'Máquinas',status:'schedule_short',structure:null}],other_indexers:1});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&operacao=${FAC_FIXED}`);
  const panel=page.getByRole('tabpanel',{name:'Alternativas'});
  await expect(panel.getByLabel('Hoje: Financiamento da frota')).toContainText('16,5% a.a. prefixada');
  await expect(panel).toContainText('1 operação ativa usa outro indexador ou outra moeda e não entra aqui.');
  const first=panel.getByRole('group',{name:'Alternativa 1'});
  await expect(first.getByLabel('Taxa',{exact:true}).locator('option')).toHaveText(['Manter como está','Mudar a taxa']);
  await first.getByLabel(/Prazo a partir de hoje/).fill('36');
  await first.getByLabel(/Custo da mudança/).fill('0');
  await panel.getByRole('button',{name:'Comparar com hoje'}).click();
  await expect(panel.getByRole('alert')).toContainText('Escolha como o contrato conta os juros');
  expect(calls,'sem a contagem de dias nada é calculado').toHaveLength(0);
  await panel.getByLabel('Como o contrato conta os juros').selectOption({label:'Dias úteis, base 252'});
  await panel.getByRole('button',{name:'Adicionar alternativa'}).click();
  const second=panel.getByRole('group',{name:'Alternativa 2'});
  await second.getByLabel('Taxa',{exact:true}).selectOption('fixed');
  await second.getByLabel('Taxa prefixada (% a.a.)').fill('14');
  await second.getByLabel(/Custo da mudança/).fill('4.000');
  await panel.getByRole('button',{name:'Comparar com hoje'}).click();
  const out=page.getByTestId('alternatives-result');
  await expect(out).toContainText('juros em dias úteis, base 252, contagem informada por você');
  expect(calls.at(-1).body.args).toEqual({facility_id:FAC_FIXED,fixed_rate_basis:'business_252',alternatives:[{label:'36 meses',term_months:36,cost_brl:0},{label:'Nova taxa',fixed_rate_pct_year:'14',cost_brl:4000}]});
  await expect(out).toContainText('Os juros correm da data de corte e são pagos junto com cada parcela de principal. Novo prazo ou sistema refaz as parcelas uma vez por mês');
  if(process.env.SHOTS)await page.locator('#main').screenshot({path:`${process.env.SHOTS}/alternativas-pre-${info.project.name}.png`});
  const text=await out.innerText();
  expect(text).not.toMatch(/CDI|IPCA|melhor|vencedor|null|undefined|business_252|registered/);expect(text).not.toMatch(UUID);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
  // Trocar de operação e voltar mantém o que a pessoa escreveu, inclusive a contagem de dias.
  await panel.getByLabel('Operação').selectOption(FAC2);
  await expect(panel).toContainText('As parcelas registradas não cobrem o saldo desta operação');
  await expect(panel.getByRole('button',{name:'Comparar com hoje'})).toBeHidden();
  await expect(panel.getByRole('link',{name:'Registrar cronograma'})).toHaveAttribute('href',`/finance/portfolio.html?acao=registrar-cronograma#facility-${FAC2}`);
  await panel.getByLabel('Operação').selectOption(FAC_FIXED);
  await expect(panel.getByLabel('Como o contrato conta os juros')).toHaveValue('business_252');
  await expect(first.getByLabel(/Prazo a partir de hoje/)).toHaveValue('36');
});

test('alternativas: operação sem cronograma diz o que falta e leva à declaração; entidade sem CDI explica',async({page})=>{
  const calls=await alternativesSetup(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}#alternativas`);
  const panel=page.getByRole('tabpanel',{name:'Alternativas'});
  await panel.getByLabel('Operação').selectOption(FAC2);
  await expect(panel).toContainText('não traz um cronograma mensal completo');
  await expect(panel.getByRole('button',{name:'Comparar com hoje'})).toBeHidden();
  await panel.getByRole('button',{name:'Declarar o cronograma'}).click();
  await expect(page.getByRole('tab',{name:'Juros (CDI)'})).toHaveAttribute('aria-selected','true');
  expect(calls.filter(call=>call.path.includes('alternatives'))).toHaveLength(0);
  await page.unrouteAll({behavior:'wait'});
  await alternativesSetup(page,{operations:[],other_indexers:1});
  await page.goto('about:blank');await page.goto(`/finance/economic-impact.html?entidade=${ENT}#alternativas`);
  await expect(page.getByRole('tabpanel',{name:'Alternativas'})).toContainText('A única operação ativa usa outro indexador ou outra moeda');
});

test('alternativas: saldo anterior à última parcela pede o saldo, não o cronograma',async({page})=>{
  await alternativesSetup(page,{operations:[{...operationRows[0],status:'balance_behind',structure:null}]});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}#alternativas`);
  const panel=page.getByRole('tabpanel',{name:'Alternativas'});
  await expect(panel).toContainText('O saldo registrado é anterior à última parcela vencida. Com um saldo mais novo, dá para comparar estruturas.');
  await expect(panel.getByRole('link',{name:'Registrar saldo'})).toHaveAttribute('href',`/finance/portfolio.html?acao=registrar-saldo#facility-${FAC}`);
  await expect(panel.getByRole('button',{name:'Declarar o cronograma'})).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'Comparar com hoje'})).toBeHidden();
});

test('alternativas: cenário guardado volta ao formulário na aba certa, sem calcular sozinho',async({page})=>{
  const args={facility_id:FAC,cdi_pct:'12.5',discount_rate_pct_year:'13',alternatives:[{label:'Alongar',term_months:36,spread_pct_year:'1.8',cost_brl:0}]};
  const saved=[describeSaved({id:savedId(4),title:'Alongar o giro',state:'open',as_of:'2026-05-29'},[{seq:1,tool:'compare_debt_alternatives',status:'ok',executed_at:'2026-05-29T12:00:00Z',args,result:{data:{}}}])];
  const calls=await alternativesSetup(page,{saved});
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&reabrir=${savedId(4)}`);
  const panel=page.getByRole('tabpanel',{name:'Alternativas'});
  await expect(panel).toContainText('Hipóteses de “Alongar o giro”, calculadas com corte em');
  const card=panel.getByRole('group',{name:'Alternativa 1'});
  await expect(card.getByLabel(/Prazo a partir de hoje/)).toHaveValue('36');
  await expect(card.getByLabel('Spread sobre o CDI (% a.a.)')).toHaveValue('1,8');
  await expect(panel.getByLabel(/CDI até o fim/)).toHaveValue('12,5');
  expect(calls,'reabrir não calcula nem grava').toHaveLength(0);
  await panel.getByRole('button',{name:'Comparar com hoje'}).click();
  await expect.poll(()=>calls.length).toBe(1);
  expect(calls[0].body.args).toEqual(args);
  await expect(page.getByTestId('alternatives-result').getByRole('row',{name:/Valor presente/})).toContainText('Descontado a 13% a.a.');
});

// ARA-51: o que a pessoa digitou nos estudos fica nesta aba do navegador, por empresa, enquanto ela vai completar um registro.
const ENT_B='00000000-0000-4000-8000-0000000000ee';
const twoCompanies=(page)=>page.route('**/api/finance/entities?**',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,rows:[{id:ENT,name:'Entidade Teste 1',legal_name:'Entidade Teste 1 Ltda',status:'active'},{id:ENT_B,name:'Entidade Teste 2',legal_name:'Entidade Teste 2 Ltda',status:'active'}],scope:'group',can_admin:true,base_currency:'BRL'})}));

test('alternativas: sair para completar um dado e voltar não perde as condições; cada empresa tem as suas',async({page},info)=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  await alternativesSetup(page,{covenants:limitRows,operations:[...operationRows,ipcaRow]});await twoCompanies(page);
  const url=`/finance/economic-impact.html?entidade=${ENT}`,panel=page.getByRole('tabpanel',{name:'Alternativas'}),note=page.getByTestId('alternatives-memory');
  const first=panel.getByRole('group',{name:'Alternativa 1'}),second=panel.getByRole('group',{name:'Alternativa 2'});
  await page.goto(`${url}#alternativas`);
  await expect(panel.getByLabel('Operação')).toHaveValue(FAC);
  await expect(note).toHaveCount(0);
  await first.getByLabel('Amortizar agora (R$)').fill('500.000,00');await first.getByLabel(/Custo da mudança/).fill('0');
  await panel.getByRole('button',{name:'Adicionar alternativa'}).click();
  await second.getByLabel('Taxa',{exact:true}).selectOption('spread');await second.getByLabel('Spread sobre o CDI (% a.a.)').fill('1,8');
  await panel.getByText('CDI e valor presente (opcional)').click();await panel.getByLabel(/CDI até o fim/).fill('12,5');
  await panel.getByText('Covenant (opcional)').click();await panel.getByLabel('Cláusula').selectOption('Alavancagem máxima');await panel.getByLabel('EBITDA (R$)').fill('2.000.000,00');
  await page.goto('/finance/portfolio.html');await page.goto(`${url}#alternativas`);
  await expect(note).toContainText('Condições que você deixou aqui, nesta aba do navegador.');
  await expect(note).not.toContainText('Foram escritas para');
  await expect(first.getByLabel('Amortizar agora (R$)')).toHaveValue('500.000,00');
  await expect(second.getByLabel('Spread sobre o CDI (% a.a.)')).toHaveValue('1,8');
  await expect(panel.getByLabel(/CDI até o fim/)).toHaveValue('12,5');
  await expect(panel.getByLabel('Cláusula')).toHaveValue('Alavancagem máxima');
  await expect(panel.getByLabel('EBITDA (R$)')).toHaveValue('2.000.000,00');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
  if(process.env.SHOTS)await panel.screenshot({path:`${process.env.SHOTS}/alternativas-memoria-${info.project.name}.png`});
  // Outra empresa começa limpa; voltar traz as da primeira.
  await page.getByLabel('Entidade').first().selectOption(ENT_B);
  await expect(first.getByLabel('Amortizar agora (R$)')).toHaveValue('');await expect(second).toHaveCount(0);
  await expect(panel.getByLabel('Cláusula')).toHaveValue('');await expect(panel.getByLabel('EBITDA (R$)')).toBeHidden();await expect(note).toHaveCount(0);
  await page.getByLabel('Entidade').first().selectOption(ENT);
  await expect(first.getByLabel('Amortizar agora (R$)')).toHaveValue('500.000,00');
  await expect(panel.getByLabel('EBITDA (R$)')).toHaveValue('2.000.000,00');
  // Link para outra operação: as condições vão junto, menos a taxa do índice que ela não usa, e a tela diz de onde vieram.
  await page.goto('about:blank');await page.goto(`${url}&operacao=${FAC_IPCA}#alternativas`);
  await expect(panel.getByLabel('Operação')).toHaveValue(FAC_IPCA);
  await expect(note).toContainText('Foram escritas para “Capital de giro CDI”.');
  await expect(first.getByLabel('Amortizar agora (R$)')).toHaveValue('500.000,00');
  await expect(second.getByLabel('Taxa',{exact:true})).toHaveValue('');
  await note.getByRole('button',{name:'Começar do zero'}).click();
  await expect(note).toHaveCount(0);await expect(first.getByLabel('Amortizar agora (R$)')).toHaveValue('');await expect(second).toHaveCount(0);
  expect(await page.evaluate(()=>sessionStorage.getItem('arandu-alternativas'))).toBe('{}');
});

test('cenário combinado: hipóteses voltam depois de outra tela ou de outro tipo; o EBITDA de uma empresa não vai para outra',async({page},info)=>{
  await page.clock.setFixedTime(new Date('2026-06-30T15:00:00Z'));
  const calls=await factorSetup(page,{answer:combinedAnswer,factors:allFactors});await twoCompanies(page);
  const url=`/finance/economic-impact.html?entidade=${ENT}&cenario=combined`,form=page.getByRole('form',{name:'Cenário: Cenário combinado'}),note=page.getByTestId('scenario-memory');
  const at=(name)=>form.locator(`[name="${name}"]`),kind=page.locator('[name=scenario_kind]'),entity=page.getByLabel('Entidade').first();
  await page.goto(url);
  await expect(at('covenant.covenant_title').locator('option')).not.toHaveCount(0);
  await expect(note).toHaveCount(0);
  await at('alternatives.0.label').fill('Aperto');await at('alternatives.0.shock_pp').fill('2');await at('alternatives.0.rate').fill('6,20');
  const clause=await at('covenant.covenant_title').locator('option').nth(1).getAttribute('value');
  await at('covenant.covenant_title').selectOption(clause);await at('covenant.ebitda_brl').fill('10.000.000,00');
  await page.goto('/finance/covenants.html');await page.goto(url);
  await expect(note).toHaveText(/Hipóteses que você deixou aqui, nesta aba do navegador\.\s*Começar do zero/);
  await expect(at('alternatives.0.label')).toHaveValue('Aperto');await expect(at('alternatives.0.shock_pp')).toHaveValue('2');
  await expect(at('covenant.covenant_title')).toHaveValue(clause);await expect(at('covenant.ebitda_brl')).toHaveValue('10.000.000,00');
  expect(calls,'voltar não calcula sozinho').toHaveLength(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
  if(process.env.SHOTS)await page.locator('[role=tabpanel]:visible').first().screenshot({path:`${process.env.SHOTS}/cenario-memoria-${info.project.name}.png`});
  await kind.selectOption('fx');await expect(form).toHaveCount(0);await expect(note).toHaveCount(0);
  await kind.selectOption('combined');await expect(at('alternatives.0.rate')).toHaveValue('6,20');
  // Mexer aqui e trocar de empresa: juros e dólar continuam valendo; EBITDA e cláusula são da outra.
  await at('alternatives.0.shock_pp').fill('3');await entity.selectOption(ENT_B);
  await expect(at('covenant.ebitda_brl')).toHaveValue('');await expect(at('covenant.covenant_title')).toHaveValue('');
  await expect(at('alternatives.0.shock_pp')).toHaveValue('3');await expect(note).toHaveCount(0);
  await entity.selectOption(ENT);
  await expect(at('covenant.ebitda_brl')).toHaveValue('10.000.000,00');await expect(at('covenant.covenant_title')).toHaveValue(clause);
  await page.goto('about:blank');await page.goto(url);
  await note.getByRole('button',{name:'Começar do zero'}).click();
  await expect(note).toHaveCount(0);await expect(at('alternatives.0.shock_pp')).toHaveValue('');await expect(at('alternatives.0.label')).toHaveValue('Alternativa 1');
});

test('rastreia o impacto do CDI até operação, versão e contrato sem nova simulação', async ({ page }) => {
  const posts = await setup(page, { responder: () => ({ ...calculated, operation_names: { [FAC]: 'Capital de giro Banco Atlas' } }) });
  await openImpact(page);
  await page.getByRole('button', { name: 'Calcular impacto' }).click();
  const trace = page.getByRole('table', { name: 'Exposições elegíveis' }).locator('details');
  await expect(trace.locator('summary')).toHaveText('Capital de giro Banco Atlas · conferir origem');
  await trace.locator('summary').click();
  await expect(trace).toContainText('Versão do contrato no corte: 2');
  await expect(trace).toContainText(/Juros: R\$\s*9\.000,00 · Principal: R\$\s*1\.000,00/);
  await expect(trace.getByText('Abrir operação')).toHaveAttribute('data-record', 'operacao:' + FAC);
  await expect(trace.getByText('Abrir contrato')).toHaveAttribute('data-record', 'contrato:' + FAC);
  expect(posts).toHaveLength(1);
});
