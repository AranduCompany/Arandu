import { buildOperationsQueue } from '../../lib/finance/economic-operations-queue.mjs';
import {test,expect} from '@playwright/test';
import {eventDisposition} from '../../lib/finance/economic-event-disposition.mjs';

// Central econômica (ARA-31): a tela conversa com o Economic Agent; aqui a API é simulada com dados SINTÉTICOS.
// Cobre jornada com análise, indisponibilidade real do modelo, missão preparada com confirmação humana
// e ausência de UUID/enum/ISO na tela. A resposta simulada NÃO valida nenhum modelo real.

const ORG='00000000-0000-4000-8000-000000000001';
const ENT='00000000-0000-4000-8000-0000000000e1';
const MISSION='00000000-0000-4000-8000-0000000000d9';
const UUID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const ISO_TIMESTAMP=/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

const answer={
  ok:true,state:'completed',as_of:'2026-12-14',entity:'Entidade Teste 1',persistence:'not_persisted',
  notice:'Texto gerado por modelo. Os valores dos blocos vêm das ferramentas.',
  answer:{summary:'Um choque de 1 ponto percentual no CDI aumenta o serviço da dívida em CDI.',
    findings:[{text:'O aumento estimado é de R$ 10.000,00 no horizonte.',source_ids:['impact:1'],bases:['simulated']}],
    assumptions:['CDI constante no horizonte.'],coverage_gaps:['Uma exposição está sem premissa de cronograma.'],follow_ups:['E se o CDI cair 2 pontos?']},
  blocks:[
    {type:'metrics',title:'Choque de 1 p.p. no CDI',basis:'simulated',items:[{label:'Variação do serviço',value:'R$ 10.000,00'},{label:'CDI observado',value:'14,15% a.a.',hint:'Banco Central'}]},
    {type:'chart',title:'Parcelas: base versus choque',kind:'line',unit:'BRL',basis:'simulated',series:[{label:'Base',points:[{x:'2026-12-31',y:100000},{x:'2027-01-31',y:99000}]},{label:'Com choque',points:[{x:'2026-12-31',y:101000},{x:'2027-01-31',y:100000}]}]},
    {type:'table',title:'Contratos mais sensíveis',basis:'simulated',columns:[{key:'name',label:'Contrato'},{key:'delta',label:'Variação',align:'end'}],rows:[{name:'Capital de giro Alfa',delta:'R$ 7.000,00',href:'/finance/contracts.html'}]}
  ],
  sources:[{source_id:'impact:1',label:'Impacto de choque no CDI',basis:'simulated',href:'/finance/economic-impact.html'}],
  prepared_actions:[],trace:[{tool:'calculate_cdi_impact',status:'ok'}],numeric_check:{checked:2,unsupported:[]}
};
const withMission={...answer,prepared_actions:[{type:'propose_economic_mission',method:'POST',confirmation_required:true,endpoint:`/api/finance/economic-missions/propose?organization_id=${ORG}&legal_entity_id=${ENT}&as_of=2026-12-14`,body:{shock_pp:'1'},summary:'Revisar a exposição ao CDI após a variação material.',notice:'Ao confirmar, o servidor recalcula a leitura.'}]};
const briefing={ok:true,model_used:false,entity:'Entidade Teste 1',as_of:'2026-12-14',monitor:{enabled:false,note:'O monitor do CDI está pausado para esta entidade.'},material_events:[],pending_decisions:[{mission_id:MISSION,objective:'Revisar a exposição ao CDI',priority:'high',origin:'automatic'}],pending_decisions_total:1,in_flight:[],recent_results:[],suggestions:[],boundary:'Resumo determinístico dos eventos e missões já registrados.'};

async function setup(page,{available=true,reply=answer,askStatus=200,interrupted=false,briefingData=briefing,operations=null,structure=null,twin=null,changes=null}={}){
  const calls={asks:[],proposals:[]};
  await page.route('**/api/finance/**',async route=>{
    const request=route.request();
    const path=new URL(request.url()).pathname.replace('/api/finance/','');
    let data={rows:[]},status=200;
    if(path==='organizations')data={rows:[{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'}]};
    if(path==='overview')data={organization:{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'},providers:[],contracts:[],rfqs:[],tasks:[]};
    if(path==='members')data={rows:[{user_id:'u1',role:'admin'}],viewer_id:'u1'};
    if(path==='entities')data={rows:[{id:ENT,name:'Entidade Teste 1',legal_name:'Entidade Teste 1 Ltda',status:'active'}],scope:'group',can_admin:true,base_currency:'BRL'};
    if(path==='economic-agent/status')data={available,notice:available?'Modelo habilitado.':'Nenhum modelo de IA está habilitado neste ambiente. As análises determinísticas e o briefing continuam disponíveis.'};
    if(path==='economic-agent/briefing')data=briefingData;
    if(path==='economic-missions'&&operations&&new URL(request.url()).searchParams.get('queue')==='operations')data=operations;
    if(path==='economic-twin/structure'&&structure)data=structure;
    if(path==='economic-twin/changes'&&changes){calls.changes=Object.fromEntries(new URL(request.url()).searchParams);data=changes;}
    if(path==='economic-twin/di-exposures'&&twin)data=twin;
    if(path==='economic-agent/ask'){calls.asks.push(request.postDataJSON());status=askStatus;data=askStatus===200?reply:{error:'Nenhum modelo de IA está habilitado neste ambiente. Nenhuma análise foi inventada.',code:'agent_not_configured'};}
    if(path.startsWith('economic-missions/propose')){calls.proposals.push(request.postDataJSON());data={mission:{id:MISSION}};}
    if(path==='economic-agent/ask'&&status===200){
      const lines=interrupted?[{type:'progress',phase:'tool_start',tool:'calculate_cdi_impact',seq:1}]:[{type:'progress',phase:'tool_start',tool:'calculate_cdi_impact',seq:1},{type:'progress',phase:'tool_end',tool:'calculate_cdi_impact',seq:1,status:'ok'},{type:'progress',phase:'stage',stage:'verifying'},{type:'result',ok:true,...data}];
      await route.fulfill({status:200,contentType:'application/x-ndjson',body:lines.map(l=>JSON.stringify(l)).join('\n')+'\n'});
      return;
    }
    await route.fulfill({status,contentType:'application/json',body:JSON.stringify(status===200?{ok:true,...data}:data)});
  });
  return calls;
}
async function open(page){
  await page.goto('/finance/economic-center.html');
  await expect(page.getByRole('heading',{level:1,name:'Central econômica'})).toBeVisible();
}

const cdiTab=(page)=>page.getByRole('tab',{name:/^Mudanças do CDI/}).click();
const savedList=(page)=>page.locator('#main').getByRole('region',{name:'Investigações salvas'});

// ARA-55: a Central mostra o que o motor fez com cada evento material do CDI. Dados SINTÉTICOS; os textos vêm do módulo
// que o servidor usa, então a tela e a API não divergem. Sem UUID, enum, SQLSTATE nem data ISO na tela.
test('eventos materiais do CDI mostram o que o motor fez: proposta ligada, sem autorização, falha, encerrado e não consultado',async({page})=>{
  const next=new Date(Date.now()+10*60000).toISOString();
  const event=(n,disposition,minute)=>({id:`00000000-0000-4000-8000-0000000000f${n}`,happened_at:`2026-12-14T1${n}:${minute}:00.000Z`,metadata:{},disposition});
  const withMission=(over)=>({...eventDisposition({outcome:'proposed',attempts:1,mission_id:MISSION}),mission:{mission_id:MISSION,legal_entity_id:ENT,objective:'Revisar o serviço da dívida após o CDI',state:'proposed',state_label:'Aguardando aprovação',...over}});
  const material_events=[
    event(1,withMission(),'05'),
    event(2,{...eventDisposition({outcome:'skipped_not_authorized',attempts:1}),mission:null},'10'),
    event(3,{...eventDisposition({outcome:'failed',attempts:2,next_attempt_at:next}),mission:null},'15'),
    event(4,{...eventDisposition({outcome:'dead',attempts:5}),mission:null},'20'),
    event(5,{...eventDisposition(null),mission:null},'25'),
    event(6,{...eventDisposition(null,{available:false}),mission:null},'30')
  ];
  await setup(page,{briefingData:{...briefing,monitor:{enabled:true,note:null},material_events}});
  await open(page);
  await cdiTab(page);
  const rows=page.getByTestId('center-material-event');
  await expect(rows).toHaveCount(6);
  // Proposta: tag, link para a missão (com a entidade) e o estado dela; "nada foi executado" fica dito.
  const proposed=rows.nth(0);
  await expect(proposed.getByText('Missão proposta')).toBeVisible();
  await expect(proposed.getByRole('link',{name:'Revisar o serviço da dívida após o CDI'})).toHaveAttribute('href',new RegExp(`missao=${MISSION}`));
  await expect(proposed.getByText('Aguardando aprovação')).toBeVisible();
  await expect(proposed.getByText(/nada foi executado/i)).toBeVisible();
  // Sem proposta não é sem risco: o texto diz e o botão de investigar continua ao alcance.
  const skipped=rows.nth(1);
  await expect(skipped.getByText('Sem autorização de propostas')).toBeVisible();
  await expect(skipped.getByText(/não significa sem risco/i)).toBeVisible();
  await expect(skipped.getByRole('link')).toHaveCount(0);
  await expect(skipped.getByRole('button',{name:'Investigar'})).toBeVisible();
  // Falha com retentativa: tentativas e próxima tentativa formatada; encerrada: sem prometer nova tentativa.
  const failed=rows.nth(2);
  await expect(failed.getByText('Falha ao processar')).toBeVisible();
  await expect(failed.getByText(/2 tentativas até agora\. Próxima tentativa automática:/)).toBeVisible();
  const dead=rows.nth(3);
  await expect(dead.getByText('Processamento encerrado')).toBeVisible();
  await expect(dead.getByText(/5 tentativas até encerrar/)).toBeVisible();
  await expect(dead.getByText(/Próxima tentativa/)).toHaveCount(0);
  await expect(dead.getByText(/operador/i)).toBeVisible();
  // Sem registro e leitura que falhou são coisas diferentes, e nenhuma delas vira "sem proposta".
  await expect(rows.nth(4).getByText('Ainda não processado')).toBeVisible();
  await expect(rows.nth(5).getByText('Processamento não consultado')).toBeVisible();
  const all=(await rows.allInnerTexts()).join('\n');
  expect(all).not.toMatch(UUID);
  expect(all).not.toMatch(ISO_TIMESTAMP);
  expect(all).not.toMatch(/skipped_|rejected_evidence|SQLSTATE|undefined|null/);
});

test('evento material sem informação de processamento (resposta antiga) continua legível e investigável',async({page})=>{
  await setup(page,{briefingData:{...briefing,monitor:{enabled:true,note:null},material_events:[{id:'00000000-0000-4000-8000-0000000000f1',happened_at:'2026-12-14T11:05:00.000Z',metadata:{}}]}});
  await open(page);
  await cdiTab(page);
  const row=page.getByTestId('center-material-event');
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('button',{name:'Investigar'})).toBeVisible();
  await expect(page.getByTestId('center-event-disposition')).toHaveCount(0);
});

test('pergunta livre mostra resumo, blocos, fontes e como foi feito, sem UUID nem ISO',async({page})=>{
  const calls=await setup(page);
  await open(page);
  await page.getByLabel('Pergunta').fill('E se o CDI subir 1 ponto?');
  await page.getByRole('button',{name:'Perguntar'}).click();
  const main=page.locator('#main');
  await expect(main.getByText('Um choque de 1 ponto percentual')).toBeVisible();
  await expect(main.getByRole('heading',{name:'Choque de 1 p.p. no CDI'})).toBeVisible();
  await expect(main.getByText('Contratos mais sensíveis')).toBeVisible();
  await expect(main.getByRole('link',{name:'Impacto de choque no CDI'})).toBeVisible();
  await expect(main.getByText('Lacunas de cobertura')).toBeVisible();
  expect(calls.asks[0].messages.at(-1).content).toBe('E se o CDI subir 1 ponto?');
  expect(calls.asks[0].legal_entity_id).toBe(ENT);
  const text=await main.innerText();
  expect(text).not.toMatch(UUID);
  expect(text).not.toMatch(ISO_TIMESTAMP);
  await expect(main.locator('svg.eco-chart-svg')).toBeVisible();
});

test('leitura parcial do modelo em listas longas é avisada à pessoa; sem corte, nenhum aviso',async({page})=>{
  await setup(page,{reply:{...answer,model_view:{truncated_lists:[{tool:'get_realized_payments',path:'by_currency[].by_operation',shown:0,total:100,lists:1}]}}});
  await open(page);
  await page.getByLabel('Pergunta').fill('Quanto pagamos de juros?');
  await page.getByRole('button',{name:'Perguntar'}).click();
  const main=page.locator('#main');
  await expect(main.getByText('Um choque de 1 ponto percentual')).toBeVisible();
  const notice=main.locator('[data-eco-partial-read]');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('detalhes limitados em uma lista longa');
  await expect(notice).toContainText('indicações de cobertura');
  // O aviso fala em linguagem de gente: nada de caminho técnico, nome de ferramenta, UUID nem ISO.
  const text=await notice.innerText();
  expect(text).not.toMatch(/by_currency|get_realized_payments|\[\]/);
  expect(text).not.toMatch(UUID);
  expect(text).not.toMatch(ISO_TIMESTAMP);
});

test('sem corte na leitura do modelo, a Central não mostra aviso de leitura parcial',async({page})=>{
  await setup(page,{reply:{...answer,model_view:{truncated_lists:[]}}});
  await open(page);
  await page.getByLabel('Pergunta').fill('E se o CDI subir 1 ponto?');
  await page.getByRole('button',{name:'Perguntar'}).click();
  await expect(page.locator('#main').getByText('Um choque de 1 ponto percentual')).toBeVisible();
  await expect(page.locator('[data-eco-partial-read]')).toHaveCount(0);
});

test('resposta degradada por limite de contexto diz o que foi e o que não foi analisado, o que segue válido e o que fazer',async({page})=>{
  const degraded={...answer,state:'degraded',answer:null,limit_reached:'context_limit',
    notice:'A análise atingiu um limite de segurança antes de concluir. Os blocos abaixo trazem o que foi calculado.',
    trace:[{tool:'calculate_cdi_impact',status:'ok'},{tool:'get_facilities',status:'refused',code:'context_limit'}]};
  await setup(page,{reply:degraded});
  await open(page);
  await page.getByLabel('Pergunta').fill('Quanto pagamos de juros em todas as unidades?');
  await page.getByRole('button',{name:'Perguntar'}).click();
  const main=page.locator('#main');
  const report=main.locator('[data-eco-limits]');
  await expect(report).toBeVisible();
  await expect(report.getByRole('heading',{name:'Analisado',exact:true})).toBeVisible();
  await expect(report.getByRole('heading',{name:'Não analisado',exact:true})).toBeVisible();
  await expect(report.getByText('Impacto de um choque no CDI')).toBeVisible();
  await expect(report.getByText(/Operações de dívida: não coube/)).toBeVisible();
  await expect(report).toContainText('continuam válidos');
  await expect(report).toContainText('nenhuma conclusão foi liberada');
  await expect(report).toContainText('recorte menor');
  // Os blocos calculados seguem na tela e nenhum resumo escrito é apresentado como conclusão.
  await expect(main.getByRole('heading',{name:'Choque de 1 p.p. no CDI'})).toBeVisible();
  await expect(main.locator('.eco-summary')).toHaveCount(0);
  const text=await report.innerText();
  expect(text).not.toMatch(/context_limit|get_facilities|calculate_cdi_impact|limit_reached/);
  expect(text).not.toMatch(UUID);
  expect(text).not.toMatch(ISO_TIMESTAMP);
});

test('resposta completa não mostra o relatório de limite',async({page})=>{
  await setup(page);
  await open(page);
  await page.getByLabel('Pergunta').fill('E se o CDI subir 1 ponto?');
  await page.getByRole('button',{name:'Perguntar'}).click();
  await expect(page.locator('#main').getByText('Um choque de 1 ponto percentual')).toBeVisible();
  await expect(page.locator('[data-eco-limits]')).toHaveCount(0);
});

test('gráfico de barras: barras dentro da área do gráfico e meses e datas sem ISO na tela',async({page})=>{
  const bars={type:'chart',title:'Juros pagos por mês (BRL)',kind:'bar',unit:'BRL',basis:'observed',series:[{label:'Juros pagos',points:[{x:'2026-11',y:24000},{x:'2026-12',y:23500}]}]};
  const table={type:'table',title:'Principal pago × cronograma declarado',basis:'observed',columns:[{key:'month',label:'Mês'},{key:'note',label:'Situação'}],rows:[{month:'2026-11',note:'Igual ao cronograma'},{month:'2026-12-15',note:'2026-12 informado'}]};
  await setup(page,{reply:{...answer,blocks:[answer.blocks[1],bars,table]}});
  await open(page);
  await page.getByLabel('Pergunta').fill('Quanto pagamos de juros?');
  await page.getByRole('button',{name:'Perguntar'}).click();
  const main=page.locator('#main');
  const chart=main.locator('figure.eco-chart').filter({has:page.locator('rect.eco-bar')});
  await expect(chart).toBeVisible();
  // O desenho usa a largura real do lugar (sem escala). Ele nasce numa largura padrão e é refeito na real: a leitura espera
  // esse ajuste e pega a área e as barras do mesmo desenho.
  const read=()=>chart.locator('svg').evaluate((node)=>({box:node.viewBox.baseVal.width,real:node.getBoundingClientRect().width,
    extents:[...node.querySelectorAll('rect.eco-bar')].map((r)=>[Number(r.getAttribute('x')),Number(r.getAttribute('x'))+Number(r.getAttribute('width'))])}));
  await expect.poll(async()=>{const now=await read();return Math.abs(now.box-now.real);}).toBeLessThanOrEqual(1);
  const {box,extents}=await read();
  expect(extents.length).toBe(2);
  // Nenhuma barra começa antes da área do gráfico (56 px, rótulos do eixo à esquerda) nem passa de 14 px antes da borda direita.
  for(const [x0,x1] of extents){ expect(x0).toBeGreaterThanOrEqual(56); expect(x1).toBeLessThanOrEqual(box-14); }
  const axis=await main.locator('text.eco-axis').allTextContents();
  expect(axis).toEqual(expect.arrayContaining(['nov/2026','dez/2026','31/12/2026']));
  await expect(main.getByRole('cell',{name:'nov/2026'})).toBeVisible();
  await expect(main.getByRole('cell',{name:'15/12/2026'})).toBeVisible();
  // Texto livre que só contém um mês não é reescrito.
  await expect(main.getByRole('cell',{name:'2026-12 informado'})).toBeVisible();
  expect(axis.join(' ')).not.toMatch(/\d{4}-\d{2}/);
});

test('modelo indisponível: aviso real, sem resposta inventada',async({page})=>{
  await setup(page,{available:false,askStatus:503});
  await open(page);
  await expect(page.locator('#main').getByText(/Nenhum modelo de IA está habilitado/).first()).toBeVisible();
  // Sem modelo não há a quem perguntar: o campo sai da tela em vez de ficar ali desabilitado.
  await expect(page.getByRole('button',{name:'Perguntar'})).toBeHidden();
  await expect(page.getByRole('textbox',{name:'Pergunta'})).toBeHidden();
  // A fila não depende do modelo: a decisão pendente segue à vista.
  await expect(page.getByTestId('center-item').filter({hasText:'Revisar a exposição ao CDI'})).toContainText('Aguardando decisão');
});

test('missão preparada só é proposta depois da confirmação da pessoa',async({page})=>{
  const calls=await setup(page,{reply:withMission});
  await open(page);
  await page.getByLabel('Pergunta').fill('Prepare uma missão');
  await page.getByRole('button',{name:'Perguntar'}).click();
  await expect(page.getByRole('heading',{name:'Missão preparada'})).toBeVisible();
  expect(calls.proposals.length).toBe(0);
  await page.getByRole('button',{name:'Revisar e propor missão'}).click();
  await expect(page.getByText(/precisará ser aprovada por outra pessoa/)).toBeVisible();
  await page.getByRole('button',{name:'Propor missão',exact:true}).click();
  await expect.poll(()=>calls.proposals.length).toBe(1);
});

test('mobile 390px: sem rolagem horizontal da página',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await setup(page);
  await open(page);
  await page.getByLabel('Pergunta').fill('E se o CDI subir 1 ponto?');
  await page.getByRole('button',{name:'Perguntar'}).click();
  await expect(page.locator('#main').getByText('Um choque de 1 ponto percentual')).toBeVisible();
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test('relatório da conversa usa só os resultados validados e permite copiar',async({page})=>{
  await page.context().grantPermissions(['clipboard-read','clipboard-write']).catch(()=>{});
  await setup(page);
  await open(page);
  await page.getByLabel('Pergunta').fill('E se o CDI subir 1 ponto?');
  await page.getByRole('button',{name:'Perguntar'}).click();
  await expect(page.locator('#main').getByText('Um choque de 1 ponto percentual')).toBeVisible();
  await page.getByRole('button',{name:'Gerar relatório da conversa'}).click();
  const report=page.locator('.eco-report');
  await expect(report).toContainText('Resumo executivo');
  await expect(report).toContainText('R$ 10.000,00');
  await expect(report).toContainText('Limitações');
  const text=await report.innerText();
  expect(text).not.toMatch(UUID);
});

test('fluxo interrompido não apresenta valores nem "análise concluída"',async({page})=>{
  await setup(page,{interrupted:true});
  await open(page);
  await page.getByLabel('Pergunta').fill('E se o CDI subir 1 ponto?');
  await page.getByRole('button',{name:'Perguntar'}).click();
  await expect(page.getByText('Não foi possível concluir a análise')).toBeVisible();
  await expect(page.locator('#main').getByText('R$ 10.000,00')).toHaveCount(0);
});

test('entrada contextual preenche a pergunta e a entidade sem enviar',async({page})=>{
  const calls=await setup(page);
  await page.goto(`/finance/economic-center.html?entidade=${ENT}&pergunta=${encodeURIComponent('Explique a exposição desta carteira')}`);
  await expect(page.getByLabel('Pergunta')).toHaveValue('Explique a exposição desta carteira');
  expect(calls.asks.length).toBe(0);
});

test('cenários declarados: campos montam a pergunta visível, sem valor oculto, e recusam entrada incompleta',async({page})=>{
  const calls=await setup(page);
  await open(page);
  const main=page.locator('#main');
  await main.getByText('Comparar cenários declarados').click();
  await main.getByRole('button',{name:'Comparar cenários'}).click();
  await expect(main.getByRole('alert').filter({hasText:'ao menos dois cenários'})).toBeVisible();
  expect(calls.asks.length).toBe(0);
  await main.getByLabel('CDI (% a.a.), cenário 1').fill('12');
  await main.getByLabel('IPCA (% a.a.), cenário 1').fill('5');
  await main.getByLabel('CDI (% a.a.), cenário 2').fill('15');
  await main.getByLabel('Variação do EBITDA (%), cenário 2').fill('-15');
  await main.getByRole('button',{name:'Comparar cenários'}).click();
  await expect(main.getByRole('alert').filter({hasText:'EBITDA em reais'})).toBeVisible();
  expect(calls.asks.length).toBe(0);
  await main.getByLabel('EBITDA (R$)').fill('3.000.000,00');
  await main.getByLabel('Denominador do índice (R$)').fill('1.600.000,00');
  await main.getByLabel('Covenant').fill('Cobertura de juros');
  await main.getByRole('button',{name:'Comparar cenários'}).click();
  await expect(main.getByText('Um choque de 1 ponto percentual')).toBeVisible();
  const sent=calls.asks[0].messages.at(-1).content;
  expect(sent).toContain('CDI 12%');
  expect(sent).toContain('IPCA 5%');
  expect(sent).toContain('EBITDA -15%');
  expect(sent).toContain('R$ 3.000.000,00');
  expect(sent).not.toMatch(/Dólar/);
  await expect(main.getByText(sent)).toBeVisible();
});

test('mobile 390px: painel de cenários aberto não gera rolagem horizontal da página',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await setup(page);
  await open(page);
  await page.locator('#main').getByText('Comparar cenários declarados').click();
  await expect(page.locator('#main').getByLabel('CDI (% a.a.), cenário 1')).toBeVisible();
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test('trabalhos completos: um clique envia o pedido literal e o plano é do servidor',async({page})=>{
  const calls=await setup(page);
  await open(page);
  const main=page.locator('#main');
  await expect(main.getByRole('heading',{name:'Trabalhos completos'})).toBeVisible();
  await main.getByRole('button',{name:'Faça um diagnóstico financeiro da empresa.'}).click();
  await expect(main.getByText('Um choque de 1 ponto percentual')).toBeVisible();
  expect(calls.asks[0].messages.at(-1).content).toBe('Faça um diagnóstico financeiro da empresa.');
  expect(calls.asks[0].declared).toEqual({});
});

// ───────── Investigações salvas (ARA-31): API simulada com dados SINTÉTICOS; o servidor real grava e atesta cada etapa ─────────
const INV='00000000-0000-4000-8000-0000000000a7';
const HASH='f'.repeat(64);
const costBlocks=[{type:'metrics',title:'Custo pago no semestre',basis:'observed',tool:'get_financial_costs',items:[{label:'Juros pagos',value:'R$ 120.000,00'},{label:'Tarifas observadas',value:'R$ 3.500,00'}]}];
const planStep={seq:1,tool:'plan_investigation',args:{goal:'costs'},as_of:'2026-12-14',premises_version:1,premises_hash:HASH,status:'ok',error_code:null,coverage:'complete',coverage_gaps:[],methodologies:[],sources:[{source_id:'plan:1',label:'Plano de investigação',basis:'computed'}],result:{data:{},blocks:[{type:'metrics',title:'Plano de investigação',basis:'computed',items:[{label:'Etapas executáveis',value:'3'}]}]},result_hash:HASH,executed_at:'2026-12-14T12:00:00Z'};
const costStep={seq:2,tool:'get_financial_costs',args:{},as_of:'2026-12-14',premises_version:1,premises_hash:HASH,status:'ok',error_code:null,coverage:'partial',coverage_gaps:['Pagamentos realizados lançados só para 2 de 3 operações.'],methodologies:['financial-costs-v1'],sources:[{source_id:'costs:1',label:'Pagamentos realizados',basis:'observed',href:'/finance/portfolio.html'}],result:{data:{},blocks:costBlocks},result_hash:'a1b2c3d4e5f6'+'0'.repeat(52),executed_at:'2026-12-14T12:05:00Z'};
const nextAll=[
  {n:1,tool:'get_financial_costs',competence:'Cost Intelligence',why:'Custos financeiros observados',ready:true,note:null,done:false,needs_input:false},
  {n:2,tool:'get_payment_divergences',competence:'Cost Intelligence',why:'Divergências entre principal pago e cronograma',ready:false,note:'Nenhum pagamento realizado lançado para a entidade.',done:false,needs_input:false},
  {n:3,tool:'compare_cdi_scenarios',competence:'Scenario & Stress Testing',why:'Choques de CDI declarados',ready:true,note:null,done:false,needs_input:true}
];
async function mockInvestigations(page,{conflictOnce=false,createConflictOnce=false,loseResponseOnce=false,newRecord=true}={}){
  const db={rows:[],steps:[],state:'open',version:1,premisesVersion:1,calls:[],verifyOutcome:'diverged'};
  const info=()=>({id:INV,organization_id:ORG,legal_entity_id:ENT,objective_kind:db.origin?'event':'costs',title:db.origin?'Evento material do CDI de 13/12/2026':'Custos do semestre',as_of:db.origin?'2026-12-13':'2026-12-14',origin_event_id:db.origin?.event_id??null,origin:db.origin??null,state:db.state,version:db.version,premises:{},premises_version:db.premisesVersion,consolidation:db.state==='consolidated'?{steps:db.steps.length,ok:db.steps.filter(s=>s.status==='ok').length,no_coverage:0,error:0,stale_premises:0,results_digest:HASH}:null,cancel_reason:null,created_at:'2026-12-14T11:00:00Z',updated_at:'2026-12-14T12:05:00Z'});
  let conflict=conflictOnce;
  await page.route('**/api/finance/economic-investigations**',async route=>{
    const request=route.request();
    const url=new URL(request.url());
    const sub=url.pathname.replace(/^.*economic-investigations\/?/,'');
    const json=(status,body)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
    if(request.method()==='GET'&&!url.searchParams.get('investigation_id')){
      return json(200,{ok:true,investigations:db.rows,objective_kinds:['full_review','costs','debt_service']});
    }
    if(request.method()==='GET'){
      const planned=db.steps.some(s=>s.tool==='plan_investigation');
      const next=planned?{planned:true,plan_seq:1,plan_stale:false,steps:nextAll.map(n=>{const ran=db.steps.some(s=>s.tool===n.tool);return {...n,done:ran,outcome:ran?'partial':'pending',waiting_on:[]};}),sufficiency:{executable:2,with_result:db.steps.filter(s=>s.tool!=='plan_investigation').length,partial:db.steps.filter(s=>s.tool!=='plan_investigation').length,no_coverage:0,error:0,pending:db.steps.some(s=>s.tool==='get_financial_costs')?1:2,uncovered_in_plan:1,complete:false}}:{planned:false,steps:[]};
      const freshness={unchecked:['fee_recorded'],steps:db.steps.map(s=>({seq:s.seq,premises_changed:false,records_after_step:newRecord&&s.seq===2?['payment_recorded']:[],possibly_stale:newRecord&&s.seq===2}))};
      return json(200,{ok:true,entity:'Entidade Teste 1',investigation:info(),steps:db.steps,events:[],freshness,next,tools:{},...(db.missions?{missions:db.missions}:{})});
    }
    const body=request.postDataJSON();
    db.calls.push({sub,body});
    if(sub==='create'){
      if(createConflictOnce){createConflictOnce=false;return json(409,{error:'Já existe uma investigação com esta chave e conteúdo diferente.',code:'investigation_conflict'});}
      if(db.rows.length&&db.lastKey===body.request_key)return json(200,{ok:true,created:false,reused:true,investigation:info()});
      db.lastKey=body.request_key;
      db.rows=[{id:INV,objective_kind:body.objective_kind,title:body.title,as_of:body.as_of,state:'open',version:1,premises_version:1,created_at:'2026-12-14T11:00:00Z',updated_at:'2026-12-14T12:05:00Z'}];
      return json(201,{ok:true,created:true,reused:false,investigation:info()});
    }
    if(sub==='from-event'){
      const existing=Boolean(db.origin);
      db.origin={kind:'economic_event',event_id:body.event_id,reference_date:'2026-12-13',capture:'1'.repeat(64),baseline_capture:'2'.repeat(64),exposures:2,threshold_cents:100000,evidence_hash:'3'.repeat(64)};
      if(!existing)db.rows=[{id:INV,objective_kind:'event',title:'Evento material do CDI de 13/12/2026',as_of:'2026-12-13',state:'open',version:1,premises_version:1,origin_event_id:body.event_id,created_at:'2026-12-14T11:00:00Z',updated_at:'2026-12-14T11:00:00Z'}];
      return json(existing?200:201,{ok:true,created:!existing,linked:existing?'existing':'created',investigation:info()});
    }
    if(sub==='steps'){
      if(conflict){conflict=false;db.version+=1;return json(409,{error:'A investigação mudou desde que você a abriu. Recarregue antes de continuar.',code:'investigation_version_conflict'});}
      const step=body.tool==='plan_investigation'?{...planStep,seq:db.steps.length+1}:{...costStep,seq:db.steps.length+1};
      db.steps.push(step);db.version+=1;
      // Gravou no servidor e a resposta se perdeu no caminho.
      if(loseResponseOnce&&body.tool!=='plan_investigation'){loseResponseOnce=false;return json(502,{error:'Fonte indisponível. Tente novamente.',code:'upstream_unavailable'});}
      return json(201,{ok:true,version:db.version,step:{seq:step.seq,tool:body.tool,status:'ok'}});
    }
    if(sub==='verify')return json(200,{ok:true,seq:body.seq,tool:'get_financial_costs',outcome:db.verifyOutcome,recorded_hash:HASH,current_hash:'0'.repeat(64),note:db.verifyOutcome==='diverged'?'Resultado diferente com os mesmos parâmetros, corte e premissas: houve registro novo, revisão de fonte ou mudança de metodologia depois da etapa.':'Mesmo resultado com os mesmos parâmetros, corte e premissas.',current:db.verifyOutcome==='diverged'?{coverage:'partial',coverage_gaps:[],methodologies:[],result:{data:{},blocks:[{type:'metrics',title:'Custo pago no semestre',basis:'observed',items:[{label:'Juros pagos',value:'R$ 131.000,00'}]}]}}:null});
    if(sub==='transition'){db.state=body.action==='consolidate'?'consolidated':body.action==='pause'?'paused':body.action==='resume'?'open':'cancelled';db.version+=1;return json(200,{ok:true,investigation:info()});}
    return json(404,{error:'x'});
  });
  return db;
}
// Evento material → investigação: o vínculo vem do servidor (persistido); a Central mostra o estado e a ação legítima.
test('evento material: sem investigação oferece abrir, ligada oferece ver, não consultada não oferece nada; abrir planeja o objetivo do evento',async({page})=>{
  const EV1='00000000-0000-4000-8000-0000000000f1',EV2='00000000-0000-4000-8000-0000000000f2',EV3='00000000-0000-4000-8000-0000000000f3';
  const event=(id,minute,investigation)=>({id,happened_at:`2026-12-14T11:${minute}:00.000Z`,metadata:{},disposition:{...eventDisposition(null),mission:null},investigation});
  const material_events=[
    event(EV1,'05',{status:'none',label:'Sem investigação',tone:'neutral',text:'Ninguém abriu uma investigação deste evento. Abrir não decide nada: analisa o impacto na carteira com a data do evento. Sem investigação não significa sem risco.',investigation:null}),
    event(EV2,'10',{status:'linked',label:'Investigação concluída',tone:'success',text:'A investigação deste evento foi consolidada.',investigation:{id:INV,legal_entity_id:ENT,state:'consolidated',title:'Evento material do CDI'}}),
    event(EV3,'15',{status:'unavailable',label:'Investigação não consultada',tone:'neutral',text:'Não foi possível consultar se há investigação deste evento. Tente de novo; isso não indica que não haja.',investigation:null})
  ];
  await setup(page,{briefingData:{...briefing,monitor:{enabled:true,note:null},material_events}});
  const db=await mockInvestigations(page);
  await open(page);
  await cdiTab(page);
  const rows=page.getByTestId('center-material-event');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0).getByText('Sem investigação',{exact:true})).toBeVisible();
  await expect(rows.nth(0).getByText(/não significa sem risco/)).toBeVisible();
  await expect(rows.nth(1).getByRole('button',{name:'Ver investigação'})).toBeVisible();
  await expect(rows.nth(1).getByRole('button',{name:'Abrir investigação'})).toHaveCount(0);
  await expect(rows.nth(2).getByText('Investigação não consultada')).toBeVisible();
  await expect(rows.nth(2).getByRole('button',{name:/investigação/i})).toHaveCount(0);
  const texts=(await rows.allInnerTexts()).join('\n');
  expect(texts).not.toMatch(UUID); expect(texts).not.toMatch(/linked|unavailable|undefined|null/);
  // Abrir: o cliente só aponta o evento; organização e entidade vêm do escopo; o plano pedido é o do objetivo "evento".
  await rows.nth(0).getByRole('button',{name:'Abrir investigação'}).click();
  const main=page.locator('#main');
  await expect(main.getByRole('heading',{name:'Evento material do CDI de 13/12/2026'})).toBeVisible();
  expect(db.calls[0]).toMatchObject({sub:'from-event',body:{organization_id:ORG,legal_entity_id:ENT,event_id:EV1}});
  expect(Object.keys(db.calls[0].body).sort()).toEqual(['event_id','legal_entity_id','organization_id','request_key']);
  await expect.poll(()=>db.calls.filter(c=>c.sub==='steps').length).toBe(1);
  expect(db.calls.find(c=>c.sub==='steps')).toMatchObject({body:{tool:'plan_investigation',args:{goal:'event'}}});
  // A origem registrada aparece com a ressalva de que o evento não estabelece impacto.
  const origin=main.getByTestId('investigation-origin');
  await expect(origin.getByText(/data de referência 13\/12\/2026/)).toBeVisible();
  await expect(origin.getByText(/impacto sobre a carteira só fica estabelecido/)).toBeVisible();
  const shown=await origin.innerText();
  expect(shown).not.toMatch(UUID); expect(shown).not.toMatch(/\d{4}-\d{2}-\d{2}/);
});

async function openSaved(page){
  await open(page);
  await page.locator('#main').getByRole('button',{name:'Investigações salvas'}).click();
}

// A lista de análises é o plano com a situação de cada uma; o resultado abre na própria linha.
const analyses=(main)=>main.getByRole('list',{name:'Análises do plano'});
const step=(main,name)=>main.locator('.inv-row').filter({has:main.page().locator('summary strong',{hasText:name})});

test('investigações salvas: abrir, planejar, executar, ler lacunas e defasagem, verificar e consolidar',async({page})=>{
  await setup(page);
  const db=await mockInvestigations(page);
  await openSaved(page);
  const main=page.locator('#main');
  await expect(main.getByText('Nenhuma investigação salva')).toBeVisible();
  await main.getByLabel('Título').fill('ab');
  await main.getByRole('button',{name:'Abrir investigação'}).click();
  await expect(main.getByRole('alert').filter({hasText:'Título'})).toBeVisible();
  expect(db.calls.length).toBe(0);
  await main.getByLabel('Objetivo').selectOption({label:'Custos'});
  await main.getByLabel('Título').fill('Custos do semestre');
  await main.getByRole('button',{name:'Abrir investigação'}).click();
  await expect(main.getByRole('heading',{name:'Custos do semestre'})).toBeVisible();
  expect(db.calls[0].sub).toBe('create');
  expect(db.calls[0].body).toMatchObject({organization_id:ORG,legal_entity_id:ENT,objective_kind:'costs',title:'Custos do semestre',premises:{}});
  expect(db.calls[0].body.request_key).toMatch(UUID);
  await expect(main.getByText('Aberta',{exact:true})).toBeVisible();
  // Abrir já pede o plano ao servidor; nenhuma análise roda sem a pessoa.
  await expect(analyses(main).getByRole('listitem').first()).toBeVisible();
  expect(db.calls).toHaveLength(2);
  expect(db.calls[1]).toMatchObject({sub:'steps',body:{tool:'plan_investigation',args:{goal:'costs'},version:1}});
  await expect(analyses(main).getByRole('listitem').first()).toBeVisible();
  await expect(main.getByText('Sem cobertura',{exact:true}).first()).toBeVisible();
  const trail=main.getByTestId('resolution-trail');
  await expect(trail.getByRole('list')).toHaveAccessibleName('Passos da resolução: 2 de 8 feitos');
  await expect(trail.getByRole('heading',{name:'1 análise pronta para executar'})).toBeVisible();
  await expect(trail.locator('[data-step="evidence"]')).toHaveAttribute('aria-current','step');
  await expect(main.getByRole('button',{name:'Informar parâmetros'})).toBeVisible();
  await expect(main.getByText('faça-as na conversa por enquanto')).toHaveCount(0);

  await main.getByRole('button',{name:'Executar',exact:true}).click();
  expect(db.calls[2]).toMatchObject({sub:'steps',body:{tool:'get_financial_costs',version:2}});
  await expect(main.locator('.inv-result').getByText('R$ 120.000,00')).toBeVisible();
  await expect(trail.locator('[data-step="evidence"]')).toHaveAttribute('data-state','partial');
  await expect(main.locator('.inv-result .eco-gaps').getByText('Pagamentos realizados lançados só para 2 de 3 operações.')).toBeVisible();
  await expect(main.getByText('Resultado parcial',{exact:true})).toBeVisible();
  await expect(trail.locator('[data-step="evidence"]')).toContainText('1 de 2 análises com resultado, 1 parcial; 1 sem dado.');
  // O pagamento lançado depois da etapa pede para refazer antes de qualquer hipótese nova.
  await expect(trail.getByRole('heading')).toHaveText('Há registro novo para usar');
  await expect(trail.getByRole('button',{name:'Refazer a análise'})).toBeVisible();
  await expect(main.getByText(/Houve registro novo depois dela \(pagamento lançado\)/)).toBeVisible();
  await expect(main.getByText(/Não foi possível conferir registros novos de: tarifa lançada/)).toBeVisible();

  await main.getByText('Evidência desta etapa').last().click();
  await expect(main.locator('.inv-result').getByText('Metodologia registrada (financial-costs-v1)')).toBeVisible();
  await expect(main.getByText('a1b2c3d4e5f6…')).toBeVisible();

  await main.getByRole('button',{name:'Verificar etapa'}).last().click();
  await expect(main.getByText('Resultado diferente',{exact:true})).toBeVisible();
  await expect(main.getByText(/houve registro novo, revisão de fonte/)).toBeVisible();
  await main.getByText('Ver o resultado de agora (não foi gravado)').click();
  await expect(main.getByText('R$ 131.000,00')).toBeVisible();

  const text=await main.innerText();
  expect(text).not.toMatch(UUID);
  expect(text).not.toMatch(ISO_TIMESTAMP);
  expect(text).not.toMatch(/\b(get_|compare_|plan_investigation|payment_recorded|no_coverage)\b/);
  await expect(main.getByRole('link',{name:'Baixar registro (.md)'})).toHaveAttribute('href',new RegExp(`economic-investigations\\?.*investigation_id=${INV}.*format=markdown`));

  await main.getByRole('button',{name:'Consolidar',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Consolidar'}).click();
  await expect(main.getByText('Consolidada',{exact:true}).first()).toBeVisible();
  expect(db.calls.at(-1)).toMatchObject({sub:'transition',body:{action:'consolidate',version:3}});
  await expect(main.getByText(/2 de 2 etapas com resultado/)).toBeVisible();
  await expect(main.getByRole('button',{name:'Consolidar'})).toHaveCount(0);
  await expect(main.getByRole('button',{name:'Executar',exact:true})).toHaveCount(0);
  await expect(main.getByRole('link',{name:'Relatório do CFO (.csv)'})).toHaveAttribute('href',/format=cfo-csv/);
  await expect(main.getByRole('link',{name:'Briefing de decisão (.md)'})).toHaveAttribute('href',/format=briefing-markdown/);
  await expect(main.getByRole('link',{name:'Briefing de decisão (.csv)'})).toHaveAttribute('href',/format=briefing-csv/);
});

test('trabalho completo continua como investigação salva: refaz o plano no servidor e não copia a resposta',async({page})=>{
  const calls=await setup(page);
  const db=await mockInvestigations(page);
  await open(page);
  const main=page.locator('#main');
  await main.getByRole('button',{name:'Investigue a evolução dos custos financeiros.'}).click();
  await expect(main.getByText('Um choque de 1 ponto percentual')).toBeVisible();
  expect(calls.asks.length).toBe(1);
  await main.getByRole('button',{name:'Continuar como investigação salva'}).click();
  await expect(analyses(main).getByRole('listitem').first()).toBeVisible();
  expect(db.calls[0]).toMatchObject({sub:'create',body:{objective_kind:'costs',premises:{}}});
  expect(db.calls[0].body.title).toMatch(/^Custos financeiros · corte em \d{2}\/\d{2}\/\d{4}$/);
  expect(db.calls[1]).toMatchObject({sub:'steps',body:{tool:'plan_investigation',args:{goal:'costs'}}});
  expect(JSON.stringify(db.calls)).not.toContain('Um choque de 1 ponto percentual');
  expect(db.calls.length).toBe(2);
  expect(calls.asks.length).toBe(1);
});

test('investigação interrompida: a trilha diz onde parou e retoma do mesmo ponto, sem repetir etapa',async({page})=>{
  await setup(page);
  const db=await mockInvestigations(page,{newRecord:false});
  await openSaved(page);
  const main=page.locator('#main');
  await main.getByLabel('Título').fill('Custos do semestre');
  await main.getByRole('button',{name:'Abrir investigação'}).click();
  await main.getByRole('button',{name:'Executar',exact:true}).click();
  await expect(main.locator('.inv-result')).toHaveCount(1);
  await main.getByRole('button',{name:'Mais ações da investigação'}).click();
  await page.getByRole('menuitem',{name:'Interromper'}).click();
  if (await page.getByRole('dialog').isVisible()) await page.getByRole('dialog').getByRole('button',{name:'Interromper'}).click();
  const trail=main.getByTestId('resolution-trail');
  await expect(trail.getByRole('heading',{name:'Interrompida'})).toBeVisible();
  await expect(trail.locator('[data-step="evidence"]')).toHaveAttribute('data-state','stopped');
  await expect(main.getByRole('button',{name:'Informar parâmetros'})).toHaveCount(0);
  // O resultado gravado continua à vista enquanto está parada.
  await expect(main.locator('.inv-result').getByText('R$ 120.000,00')).toBeVisible();
  const steps=db.steps.length;
  await trail.getByRole('button',{name:'Retomar'}).click();
  await expect(trail.getByRole('heading',{name:'Faltam valores seus'})).toBeVisible();
  await expect(trail.getByRole('button',{name:'Informar valores'})).toBeVisible();
  expect(db.steps.length).toBe(steps);
  await trail.getByRole('button',{name:'Informar valores'}).click();
  await expect(main.locator('.eco-params')).toBeVisible();
});

test('explorador de evidências: fontes por natureza, metodologias com nome legível, lacunas e etapas sob premissas anteriores',async({page})=>{
  await setup(page);
  const db=await mockInvestigations(page);
  db.rows=[{id:INV,objective_kind:'costs',title:'Custos do semestre',as_of:'2026-12-14',state:'open',version:1,premises_version:1,created_at:'2026-12-14T11:00:00Z',updated_at:'2026-12-14T12:05:00Z'}];
  await openSaved(page);
  const main=page.locator('#main');
  await savedList(page).getByRole('button',{name:'Custos do semestre',exact:true}).click();
  await expect(main.getByText('Nenhuma etapa ainda')).toBeVisible();
  await expect(main.getByText('Explorador de evidências')).toHaveCount(0);
  expect(await main.innerText()).not.toMatch(/\bnull\b|\bundefined\b/);
  await main.getByRole('button',{name:'Planejar investigação'}).click();
  await main.getByRole('button',{name:'Executar',exact:true}).click();
  await main.getByRole('tab',{name:/Evidências/}).click();
  await expect(main.getByRole('heading',{name:'Explorador de evidências'})).toBeVisible();
  await expect(main.getByText('2 etapas registradas · 2 fontes · 1 metodologia · 1 lacuna distinta.')).toBeVisible();
  const sources=main.locator('[data-evidence="sources"]');
  await sources.locator('summary').click();
  await expect(sources.getByRole('heading',{name:'Observadas (1)'})).toBeVisible();
  await expect(sources.getByRole('heading',{name:'Calculadas (1)'})).toBeVisible();
  await expect(sources.getByRole('link',{name:'Pagamentos realizados'})).toHaveAttribute('href','/finance/portfolio.html');
  await expect(sources.getByText('etapa 2')).toBeVisible();
  const methods=main.locator('[data-evidence="methodologies"]');
  await methods.locator('summary').click();
  // Identificador sem nome cadastrado: aparece como registrado, sem descrição inventada.
  await expect(methods.getByText('Metodologia registrada')).toBeVisible();
  const gaps=main.locator('[data-evidence="gaps"]');
  await expect(gaps.getByText('Pagamentos realizados lançados só para 2 de 3 operações.')).toBeVisible();
  await expect(gaps.getByText(/etapa 2/)).toBeVisible();
  await expect(main.getByText(/foi executada sob premissas anteriores/)).toHaveCount(0);
  // As premissas mudam depois: as etapas gravadas passam a ser histórico, e o explorador diz isso.
  db.premisesVersion=2;
  await main.getByRole('button',{name:'Voltar à lista'}).click();
  await savedList(page).getByRole('button',{name:/Custos do semestre/}).first().click();
  await expect(main.getByText(/Etapas 1 e 2 foram executadas sob premissas anteriores às vigentes: vale como histórico, não como o estado atual\./)).toBeVisible();
  await expect(main.locator('[data-evidence="gaps"]').getByText(/só em etapa de premissas anteriores/)).toBeVisible();
  const text=await main.innerText();
  expect(text).not.toMatch(UUID);
  expect(text).not.toMatch(ISO_TIMESTAMP);
  expect(text).not.toMatch(/\b(get_|compare_|plan_investigation|no_coverage|source_id)\b/);
  expect(text).not.toMatch(/\bnull\b|\bundefined\b/);
});

test('investigações salvas: conflito de versão recarrega em vez de sobrescrever',async({page})=>{
  await setup(page);
  const db=await mockInvestigations(page,{conflictOnce:true});
  await openSaved(page);
  const main=page.locator('#main');
  await main.getByLabel('Título').fill('Custos do semestre');
  await main.getByRole('button',{name:'Abrir investigação'}).click();
  await expect(page.getByRole('alert').filter({hasText:'A investigação mudou desde que você a abriu'})).toBeVisible();
  expect(db.steps.length).toBe(0);
  await main.getByRole('button',{name:'Planejar investigação'}).click();
  // O clique volta antes de o pedido chegar à API simulada: espera o pedido novo, que precisa levar a versão recarregada.
  await expect.poll(()=>db.calls.at(-1).body.version).toBe(2);
  await expect(analyses(main).getByRole('listitem').first()).toBeVisible();
});

test('lista de investigações: cada uma diz onde está e o que falta; a que virou missão leva a ela; leitura que falhou é dita',async({page})=>{
  await setup(page);
  const db=await mockInvestigations(page);
  const MISSION='00000000-0000-4000-8000-0000000000c9';
  const row=(n,title,state,progress,more={})=>({id:`00000000-0000-4000-8000-0000000001a${n}`,objective_kind:'costs',title,as_of:'2026-12-14',state,version:1,premises_version:1,created_at:'2026-12-14T11:00:00Z',updated_at:'2026-12-14T12:05:00Z',...more,progress});
  const at=(group,title,text,tone,more={})=>({group,title,text,tone,steps_done:3,steps_total:8,results:2,planned:5,mission:null,...more});
  db.rows=[
    row(1,'Custos do trimestre','open',at('act','3 análises prontas para executar','Usam só os registros da empresa.','accent')),
    row(2,'Dívida sob alta do CDI','open',at('mission','Missão: aguardando aprovação','A resolução segue na missão que saiu desta investigação.','accent',{mission:{id:MISSION,legal_entity_id:ENT,state:'proposed'}})),
    row(3,'Leitura sem passo','open',null),
    row(4,'Custos de setembro','consolidated',at('closed','Consolidada','O registro foi fechado sem missão proposta.','neutral')),
    row(5,'Custos de outubro','open',at('older','Já há uma mais recente','Siga por ela; esta fica guardada como está.','neutral'))
  ];
  await openSaved(page);
  const list=page.getByTestId('investigation-list');
  await expect(list).toContainText('Precisam de alguém: 2 · seguem numa missão: 1 · já têm uma mais recente: 1 · encerradas: 1');
  const act=list.getByRole('list',{name:'Precisam de alguém'});
  await expect(act.getByRole('listitem')).toHaveCount(2);
  await expect(act.getByRole('listitem').first()).toContainText('3 análises prontas para executar');
  await expect(act.getByRole('listitem').first()).toContainText('2 de 5 análises com resultado');
  await expect(act.getByRole('listitem').last()).toContainText('O passo atual não pôde ser lido agora.');
  await expect(list.getByRole('link',{name:'Abrir a missão de Dívida sob alta do CDI'})).toHaveAttribute('href',`/finance/missions.html?entidade=${ENT}&missao=${MISSION}`);
  await expect(list.getByText('Custos de setembro',{exact:true})).toBeHidden();
  // A que já tem outra mais recente não pede nada: fica recolhida, ainda ao alcance.
  await list.getByText('Já têm uma mais recente (1)').click();
  await expect(list.getByRole('button',{name:'Abrir Custos de outubro'})).toBeVisible();
  await list.getByText('Encerradas (1)').click();
  await expect(list.getByText('Custos de setembro',{exact:true})).toBeVisible();
  expect(await list.innerText()).not.toMatch(UUID);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  // O passo foi montado sem conferir tudo: a lista diz o que pode estar faltando nele.
  const unread=list.getByTestId('investigation-list-unread');await expect(unread).toHaveCount(0);
  db.rows=[row(1,'Custos do trimestre','open',at('act','3 análises prontas para executar','Usam só os registros da empresa.','accent',{unchecked:['balance_recorded','payment_recorded'],missions_unread:true}))];
  await openSaved(page);await expect(unread).toHaveText(['Não foi possível conferir registros novos de saldo e pagamento: uma investigação que precisa ser refeita pode aparecer sem isso.','As missões das investigações não puderam ser lidas agora: uma que já segue numa missão pode aparecer sem ela.']);
});

test('nova investigação sem título usa o objetivo e a data; um clique abre com o plano',async({page})=>{
  await setup(page);
  const db=await mockInvestigations(page);
  await openSaved(page);
  const main=page.locator('#main');
  await main.getByLabel('Objetivo').selectOption({label:'Custos'});
  await main.getByRole('button',{name:'Abrir investigação'}).click();
  await expect(analyses(main).getByRole('listitem').first()).toBeVisible();
  expect(db.calls[0].body.title).toMatch(/^Custos · corte em \d{2}\/\d{2}\/\d{4}$/);
  expect(db.calls.map(c=>c.sub)).toEqual(['create','steps']);
  expect(db.calls[1].body).toMatchObject({tool:'plan_investigation',args:{goal:'costs'}});
});

test('investigação igual já em curso é oferecida antes de abrir outra; títulos iguais se separam na lista',async({page})=>{
  await setup(page);
  const db=await mockInvestigations(page);
  await openSaved(page);
  const main=page.locator('#main');
  const same=page.getByTestId('investigation-same');
  await expect(main.getByRole('button',{name:'Abrir investigação'})).toBeVisible();
  await expect(same).toBeHidden();
  const day=await page.evaluate(()=>new Date().toISOString().slice(0,10));
  const title=`Custos · corte em ${day.split('-').reverse().join('/')}`;
  const row=(n,more={})=>({id:`00000000-0000-4000-8000-0000000001b${n}`,objective_kind:'costs',title,as_of:day,state:'open',version:1,premises_version:1,created_at:`2026-12-14T1${n}:00:00Z`,updated_at:`2026-12-14T1${n}:30:00Z`,...more});
  db.rows=[row(1),row(2),row(3,{state:'consolidated'})];
  await page.reload();
  await openSaved(page);
  await main.getByLabel('Objetivo').selectOption({label:'Serviço da dívida'});
  await expect(same).toBeHidden();
  await main.getByLabel('Objetivo').selectOption({label:'Custos'});
  await expect(same).toContainText('Já há 2 investigações em curso com este objetivo e este corte. A última foi atualizada em');
  const first=savedList(page).getByRole('listitem').first();
  await expect(first).toContainText('aberta em 14 de dez');
  // O título já traz objetivo e corte: a linha de baixo não repete.
  expect((await first.innerText()).match(/corte em/g)).toHaveLength(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  // Abrir outra continua possível, com um título que não se confunde.
  await main.getByRole('button',{name:'Abrir investigação'}).click();
  await expect.poll(()=>db.calls.find(c=>c.sub==='create')?.body.title).toBe(`${title} (2)`);
});

test('mobile 390px: investigação salva aberta não gera rolagem horizontal da página',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await setup(page);
  await mockInvestigations(page);
  await openSaved(page);
  const main=page.locator('#main');
  await main.getByLabel('Título').fill('Custos do semestre');
  await main.getByRole('button',{name:'Abrir investigação'}).click();
  await main.getByRole('button',{name:'Executar',exact:true}).click();
  await expect(main.locator('.inv-result').getByText('R$ 120.000,00')).toBeVisible();
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test('investigações salvas indisponíveis no ambiente: aviso claro e a conversa continua',async({page})=>{
  await setup(page);
  await page.route('**/api/finance/economic-investigations**',route=>route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({error:'Recurso não encontrado.',code:'not_found'})}));
  await openSaved(page);
  const main=page.locator('#main');
  await expect(main.getByText('Investigações salvas indisponíveis neste ambiente')).toBeVisible();
  await main.getByRole('button',{name:'Conversa',exact:true}).click();
  await expect(main.getByLabel('Pergunta')).toBeVisible();
});

test('continuar como investigação: repetir o clique reaproveita; consolidada é recuperada sem etapa nova; conflito abre outra',async({page})=>{
  await setup(page);
  const db=await mockInvestigations(page,{createConflictOnce:true});
  await open(page);
  const main=page.locator('#main');
  await main.getByRole('button',{name:'Investigue a evolução dos custos financeiros.'}).click();
  await main.getByRole('button',{name:'Continuar como investigação salva'}).click();
  await expect(analyses(main).getByRole('listitem').first()).toBeVisible();
  const creates=()=>db.calls.filter(c=>c.sub==='create');
  expect(creates().length).toBe(2);
  expect(creates()[1].body.request_key).not.toBe(creates()[0].body.request_key);
  const key=creates()[1].body.request_key;
  db.state='consolidated';
  await main.getByRole('button',{name:'Conversa',exact:true}).click();
  await main.getByRole('button',{name:'Continuar como investigação salva'}).click();
  await expect(main.getByText('Consolidada',{exact:true}).first()).toBeVisible();
  expect(creates().length).toBe(3);
  expect(creates()[2].body.request_key).toBe(key);
  expect(db.calls.filter(c=>c.sub==='steps').length).toBe(1);
});

test('investigação: parâmetros declarados na própria etapa e execução coordenada das análises disponíveis',async({page})=>{
  await setup(page);
  const db=await mockInvestigations(page);
  await openSaved(page);
  const main=page.locator('#main');
  await main.getByLabel('Objetivo').selectOption({label:'Custos'});
  await main.getByLabel('Título').fill('Custos do semestre');
  await main.getByRole('button',{name:'Abrir investigação'}).click();
  await expect(main.getByRole('heading',{name:'1 análise pronta para executar'})).toBeVisible();
  await expect(main.getByText('faça-as na conversa por enquanto')).toHaveCount(0);

  await main.getByRole('button',{name:'Executar análises disponíveis'}).click();
  await expect(main.locator('.inv-result').getByText('R$ 120.000,00')).toBeVisible();
  const runs=db.calls.filter(c=>c.sub==='steps'&&c.body.tool!=='plan_investigation');
  expect(runs.map(c=>c.body.tool)).toEqual(['get_financial_costs']);
  expect(runs[0].body.args).toEqual({});
  await expect(main.getByRole('button',{name:'Executar análises disponíveis'})).toHaveCount(0);

  await main.getByRole('button',{name:'Informar parâmetros'}).click();
  await main.getByRole('button',{name:'Executar com estes valores'}).click();
  await expect(main.getByRole('alert').filter({hasText:'Informe ao menos 2 cenários.'})).toBeVisible();
  const before=db.calls.length;
  const params=main.locator('.eco-params');
  await params.getByLabel('Nome do cenário').nth(0).fill('Base');
  await params.getByLabel('Choque (p.p.)').nth(0).fill('0');
  await params.getByLabel('Nome do cenário').nth(1).fill('Alta de 2 pontos');
  await params.getByLabel('Choque (p.p.)').nth(1).fill('2');
  await main.getByRole('button',{name:'Executar com estes valores'}).click();
  await expect.poll(()=>db.calls.length).toBe(before + 2);
  expect(db.calls.at(-2)).toMatchObject({sub:'steps',body:{tool:'plan_investigation',args:{cdi_scenarios:[{label:'Base',shock_pp:'0'},{label:'Alta de 2 pontos',shock_pp:'2'}]}}});
  expect(db.calls.at(-1)).toMatchObject({sub:'steps',body:{tool:'compare_cdi_scenarios',args:{scenarios:[{label:'Base',shock_pp:'0'},{label:'Alta de 2 pontos',shock_pp:'2'}]}}});
});

test('investigação → missão: etapa de choque no CDI prepara proposta só com confirmação e o servidor decide o vínculo',async({page})=>{
  await setup(page);
  const db=await mockInvestigations(page);
  db.rows=[{id:INV,objective_kind:'debt_service',title:'Custos do semestre',as_of:'2026-12-14',state:'open',version:1,premises_version:1,created_at:'2026-12-14T11:00:00Z',updated_at:'2026-12-14T12:05:00Z'}];
  db.steps.push({...costStep,seq:1,tool:'calculate_cdi_impact',args:{shock_pp:'1'},coverage:'complete',coverage_gaps:[],result:{data:{},blocks:[{type:'metrics',title:'Choque de 1 p.p. no CDI',basis:'simulated',items:[{label:'Diferença nas parcelas',value:'R$ 25.000,00'}]}]}});
  db.steps.push({...costStep,seq:2});
  const sent=[];
  await page.route('**/api/finance/economic-investigations/propose-mission',async route=>{
    sent.push(route.request().postDataJSON());
    await route.fulfill({status:201,contentType:'application/json',body:JSON.stringify({ok:true,created:true,reused:false,investigation_linked:true,mission:{id:'m1',state:'proposed'}})});
  });
  await openSaved(page);
  const main=page.locator('#main');
  await savedList(page).getByRole('button',{name:/Custos do semestre/}).first().click();
  // Só a etapa de choque tem proposta: a trilha leva até ela com o formulário aberto, e a de custos não oferece.
  const rows=main.locator('details.inv-step');
  await expect(rows).toHaveCount(2);
  for (const row of await rows.all()) if (!(await row.evaluate(node=>node.open))) await row.locator('summary').first().click();
  await expect(main.getByRole('button',{name:'Preparar proposta de missão'})).toHaveCount(1);
  await main.getByTestId('resolution-trail').getByRole('button',{name:'Propor missão'}).click();
  const form=main.getByRole('form',{name:'Preparar proposta de missão'});
  await form.getByRole('button',{name:'Confirmar e preparar proposta'}).click();
  await expect(form.getByRole('alert')).toContainText('Limite');
  expect(sent).toHaveLength(0);
  await form.getByLabel('Limite de materialidade (R$)').fill('10.000,00');
  await form.getByLabel('Fonte do limite').fill('Política de tesouraria, item 3');
  await form.getByRole('button',{name:'Confirmar e preparar proposta'}).click();
  await expect(form.getByRole('status')).toContainText('aguarda aprovação de outra pessoa');
  expect(sent).toEqual([{organization_id:ORG,investigation_id:INV,investigation_version:1,seq:1,threshold_amount:'10000.00',threshold_source:'Política de tesouraria, item 3',confirm:true}]);
});

test('investigação → missão: a cadeia do dólar com valor calculado propõe missão; a cadeia que parou não',async({page})=>{
  await setup(page);
  const db=await mockInvestigations(page);
  db.rows=[{id:INV,objective_kind:'full_review',title:'Efeito da mudança do dólar',as_of:'2026-12-14',state:'open',version:1,premises_version:1,created_at:'2026-12-14T11:00:00Z',updated_at:'2026-12-14T12:05:00Z'}];
  const chain=(seq,indicator,effect,label)=>({...costStep,seq,tool:'trace_economic_impact',args:{indicator},coverage:'complete',coverage_gaps:[],
    result:{data:{indicator,effect},blocks:[{type:'metrics',title:'Efeito estimado na dívida',basis:'simulated',items:[{label,value:effect.status==='calculated'?'R$ 50.000,00':'Sem valor'}]}]}});
  db.steps.push(chain(1,'fx',{status:'calculated',installments_brl:'50000.00',balance_brl:'50000.00'},'Parcelas'),chain(2,'selic',{status:'not_calculated',reason:'indirect_link'},'Efeito'));
  const sent=[];
  await page.route('**/api/finance/economic-investigations/propose-mission',async route=>{
    sent.push(route.request().postDataJSON());
    const small=sent.length===1;
    await route.fulfill({status:small?200:201,contentType:'application/json',body:JSON.stringify(small?{ok:false,reason:'below_materiality'}:{ok:true,created:true,reused:false,investigation_linked:true,mission:{id:'m1',state:'proposed'}})});
  });
  await openSaved(page);
  const main=page.locator('#main');
  await savedList(page).getByRole('button',{name:/Efeito da mudança do dólar/}).first().click();
  const rows=main.locator('details.inv-step');
  await expect(rows).toHaveCount(2);
  for (const row of await rows.all()) if (!(await row.evaluate(node=>node.open))) await row.locator('summary').first().click();
  await expect(main.getByRole('button',{name:'Preparar proposta de missão'})).toHaveCount(1);
  await main.getByTestId('resolution-trail').getByRole('button',{name:'Propor missão'}).click();
  const form=main.getByRole('form',{name:'Preparar proposta de missão'});
  await expect(form).toContainText('Vale nas parcelas; sem parcela no período, no saldo em reais.');
  await form.getByLabel('Limite de materialidade (R$)').fill('60.000,00');
  await form.getByLabel('Fonte do limite').fill('Política de tesouraria, item 3');
  await form.getByRole('button',{name:'Confirmar e preparar proposta'}).click();
  await expect(form).toContainText('abaixo do limite');
  await form.getByLabel('Limite de materialidade (R$)').fill('10.000,00');
  await form.getByRole('button',{name:'Confirmar e preparar proposta'}).click();
  await expect(form.getByRole('status')).toContainText('aguarda aprovação de outra pessoa');
  expect(sent.map(b=>[b.seq,b.threshold_amount])).toEqual([[1,'60000.00'],[1,'10000.00']]);
  // O valor da cadeia nunca sai da tela: o servidor recalcula.
  expect(JSON.stringify(sent)).not.toContain('50000');
});

test('investigação aberta sem ligação com a economia: a pessoa segue um indicador até a dívida e pode propor missão',async({page})=>{
  await setup(page);
  const db=await mockInvestigations(page);
  db.rows=[{id:INV,objective_kind:'full_review',title:'Custos do semestre',as_of:'2026-12-14',state:'open',version:1,premises_version:1,created_at:'2026-12-14T11:00:00Z',updated_at:'2026-12-14T12:05:00Z'}];
  db.steps.push({...costStep,seq:1});db.missions=[];
  const sent=[];
  await page.route('**/api/finance/economic-investigations/steps',async route=>{
    sent.push(route.request().postDataJSON());
    db.steps.push({...costStep,seq:2,tool:'trace_economic_impact',args:{indicator:'fx'},coverage:'complete',coverage_gaps:[],
      result:{data:{indicator:'fx',effect:{status:'calculated',installments_brl:'50000.00'}},blocks:[{type:'metrics',title:'Efeito estimado na dívida',basis:'simulated',items:[{label:'Parcelas',value:'R$ 50.000,00'}]}]}});
    db.version+=1;
    await route.fulfill({status:201,contentType:'application/json',body:JSON.stringify({ok:true,version:db.version,step:{seq:2,tool:'trace_economic_impact',status:'ok'}})});
  });
  await openSaved(page);
  const main=page.locator('#main');
  await savedList(page).getByRole('button',{name:/Custos do semestre/}).first().click();
  await expect(main.getByRole('button',{name:'Propor missão'})).toHaveCount(0);
  // A aba Missões diz o que origina uma proposta e leva ao formulário que serve a qualquer investigação.
  await main.getByRole('tab',{name:/^Missões/}).click();
  await expect(main.getByText('Nenhuma etapa desta investigação origina missão.')).toBeVisible();
  await main.getByRole('button',{name:'Seguir um acontecimento até a dívida'}).click();
  await expect(main.getByRole('tab',{name:/^Análises/})).toHaveAttribute('aria-selected','true');await expect(main.getByLabel('Indicador')).toBeFocused();
  await expect(main.getByText('O servidor lê a última publicação do Banco Central')).toBeVisible();
  await main.getByRole('button',{name:'Registrar caminho'}).click();
  await expect(main.getByRole('alert').filter({hasText:'Falta: Indicador.'})).toBeVisible();
  await main.getByLabel('Indicador').selectOption({label:'Dólar'});
  await main.getByRole('button',{name:'Registrar caminho'}).click();
  await expect(main.locator('details.inv-step',{hasText:'R$ 50.000,00'}).first()).toBeVisible();
  await expect(main.getByTestId('resolution-trail').getByRole('button',{name:'Propor missão'})).toBeVisible();
  expect(sent).toEqual([{organization_id:ORG,investigation_id:INV,version:1,tool:'trace_economic_impact',args:{indicator:'fx'}}]);
  // Outra missão de dívida em andamento: a recusa leva até ela.
  await page.route('**/api/finance/economic-investigations/propose-mission',route=>route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({ok:false,code:'mission_other_indicator_open',error:'Esta entidade já tem uma missão do CDI em andamento.'})}));
  await main.getByTestId('resolution-trail').getByRole('button',{name:'Propor missão'}).click();
  const form=main.getByRole('form',{name:'Preparar proposta de missão'});
  await form.getByLabel('Limite de materialidade (R$)').fill('10.000,00');
  await form.getByLabel('Fonte do limite').fill('Política de tesouraria, item 3');
  await form.getByRole('button',{name:'Confirmar e preparar proposta'}).click();
  await expect(form.getByRole('alert')).toContainText('já tem uma missão do CDI em andamento');
  await expect(form.getByRole('link',{name:'Ver as missões em andamento'})).toHaveAttribute('href',/\/finance\/missions\.html/);
});

test('sem IA: as cinco jornadas abrem como investigação determinística e o estado de cada capacidade é explícito',async({page})=>{
  const calls=await setup(page,{available:false,askStatus:503});
  const db=await mockInvestigations(page);
  await open(page);
  const main=page.locator('#main');
  await expect(main.getByText('Investigações determinísticas: disponíveis, sem IA (os trabalhos completos abrem como investigação salva). Interpretação assistida por IA: indisponível.')).toBeVisible();
  for(const title of ['Diagnóstico financeiro','Custos financeiros','Compromissos dos próximos 12 meses','Exposição a juros, inflação e câmbio','Análise de refinanciamento'])
    await expect(main.getByRole('button',{name:`Iniciar: ${title}`})).toBeVisible();
  // Sem modelo não aparece a lista que depende dele: seria um segundo caminho para a mesma investigação.
  await expect(main.getByRole('heading',{name:'Trabalhos completos'})).toHaveCount(0);
  await expect(main.getByText('Perguntas rápidas')).toHaveCount(0);
  // A resposta rápida também existe sem modelo, já na empresa em foco e sem gravar nada.
  const entity=await main.getByLabel('Entidade',{exact:true}).inputValue();
  await main.getByRole('button',{name:'Abrir consultas'}).click();
  const queries=page.getByRole('dialog',{name:'Consultas do Arandu'});
  await expect(queries.getByRole('button',{name:'Quanto devemos e a que índice?'})).toBeVisible();
  if(await queries.getByLabel('Empresa').count())await expect(queries.getByLabel('Empresa')).toHaveValue(entity);
  await page.keyboard.press('Escape');
  await expect(queries).toHaveCount(0);
  await main.getByRole('button',{name:'Iniciar: Custos financeiros'}).click();
  await expect.poll(()=>db.calls.map(c=>c.sub)).toEqual(['create','steps']);
  expect(db.calls[0].body).toMatchObject({objective_kind:'costs'});
  expect(db.calls[1].body).toMatchObject({tool:'plan_investigation',args:{goal:'costs'}});
  await expect(main.getByRole('button',{name:'Executar análises disponíveis'})).toBeVisible();
  expect(calls.asks).toHaveLength(0);
});

test('sem IA, quem só consulta fica com a leitura: consultas e investigações salvas, sem abrir nada',async({page},info)=>{
  await setup(page,{available:false,askStatus:503});
  const db=await mockInvestigations(page);
  await page.route('**/api/finance/members?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({rows:[{user_id:'u1',role:'viewer'}],viewer_id:'u1'})}));
  await open(page);
  const main=page.locator('#main');
  await expect(main.getByText('Consultas aos registros e investigações já abertas: disponíveis, sem IA. Interpretação assistida por IA: indisponível.')).toBeVisible();
  await expect(main.getByText('Abrir uma investigação cabe a quem analisa, gerencia ou administra as finanças do grupo.')).toBeVisible();
  await expect(main.getByRole('button',{name:/^(Iniciar|Abrir investigação|Investigar)/})).toHaveCount(0);
  if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/central-leitor-${info.project.name}.png`,fullPage:true});
  await main.getByRole('button',{name:'Abrir consultas'}).click();
  await expect(page.getByRole('dialog',{name:'Consultas do Arandu'}).getByRole('button',{name:'Quanto devemos e a que índice?'})).toBeVisible();
  await page.keyboard.press('Escape');
  await main.getByRole('button',{name:'Investigações salvas'}).click();
  await expect(page.getByTestId('investigation-reader')).toBeVisible();
  await expect(main.getByLabel('Título')).toHaveCount(0);
  expect(db.calls).toHaveLength(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('execução coordenada: resposta perdida depois da gravação para, recarrega o estado real e não repete a etapa',async({page})=>{
  await setup(page);
  const db=await mockInvestigations(page,{loseResponseOnce:true});
  await openSaved(page);
  const main=page.locator('#main');
  await main.getByLabel('Objetivo').selectOption({label:'Custos'});
  await main.getByLabel('Título').fill('Custos do semestre');
  await main.getByRole('button',{name:'Abrir investigação'}).click();
  await main.getByRole('button',{name:'Executar análises disponíveis'}).click();
  await expect(page.getByText(/Execução parada na primeira falha \(.+\): 0 etapas registradas; 1 não concluída\. O estado foi recarregado do servidor/)).toBeVisible();
  await expect(main.locator('.inv-result').getByText('R$ 120.000,00')).toBeVisible();
  expect(db.calls.filter(c=>c.sub==='steps'&&c.body.tool==='get_financial_costs')).toHaveLength(1);
});

test('compara investigações com evidência e mostra o motivo quando não são comparáveis', async ({ page }) => {
  await setup(page);
  const db = await mockInvestigations(page);
  const other = '00000000-0000-4000-8000-0000000000a8';
  db.rows = [{ id: INV, title: 'Custos do semestre', objective_kind: 'costs', as_of: '2026-12-14', state: 'open', updated_at: '2026-12-14T12:05:00Z' }, { id: other, title: 'Custos anteriores', objective_kind: 'costs', as_of: '2026-11-14', state: 'open', updated_at: '2026-11-14T12:05:00Z' }];
  db.steps = [costStep];
  let requestBody;
  await page.route('**/api/finance/economic-investigations**', async route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() === 'GET' && url.searchParams.get('investigation_id') === other) return route.fulfill({ status: 200, json: { investigation: { id: other, version: 3 }, steps: [costStep] } });
    if (url.pathname.endsWith('/compare')) {
      requestBody = req.postDataJSON();
      return route.fulfill({ status: 200, json: { comparison: { comparable: false, reasons: ['Períodos de custos diferentes.'], evidence: [{title:'Custos do semestre', as_of:'2026-12-14', premises_version:1, seq:2, result_hash:HASH, sources:[]}, {title:'Custos anteriores', as_of:'2026-11-14', premises_version:1, seq:2, result_hash:HASH, sources:[]}], methodology:'financial-cost-observed-v1', gaps:[[],[]], metrics:[], note:'Sem atribuição de causa.' } } });
    }
    return route.fallback();
  });
  await openSaved(page);
  const main = page.locator('#main');
  await savedList(page).getByRole('button', { name: 'Custos do semestre', exact: true }).click();
  await main.getByRole('tab', { name: 'Comparar' }).click();
  await expect(main.getByLabel('Etapa comparada').locator('option')).toHaveCount(1);
  await main.getByRole('button', { name: 'Comparar investigações' }).click();
  await expect(main.getByText('Períodos de custos diferentes.')).toBeVisible();
  expect(requestBody).toMatchObject({ reference_id: INV, reference_seq: 2, compared_id: other, compared_version: 3, compared_seq: 2 });
  await expect(main.getByTestId('briefing-with-comparison')).toHaveCount(0);
});

test('investigação consolidada: o briefing com a comparação leva só os identificadores; o servidor refaz a comparação', async ({ page }) => {
  await setup(page);
  const db = await mockInvestigations(page);
  const other = '00000000-0000-4000-8000-0000000000a8';
  db.rows = [{ id: INV, title: 'Custos do semestre', objective_kind: 'costs', as_of: '2026-12-14', state: 'open', updated_at: '2026-12-14T12:05:00Z' }, { id: other, title: 'Custos anteriores', objective_kind: 'costs', as_of: '2026-11-14', state: 'open', updated_at: '2026-11-14T12:05:00Z' }];
  db.steps = [costStep];
  db.state = 'consolidated';
  let requestBody;
  await page.route('**/api/finance/economic-investigations**', async route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() === 'GET' && url.searchParams.get('investigation_id') === other) return route.fulfill({ status: 200, json: { investigation: { id: other, version: 3 }, steps: [costStep] } });
    if (url.pathname.endsWith('/compare')) {
      requestBody = req.postDataJSON();
      return route.fulfill({ status: 200, json: { comparison: { comparable: false, reasons: ['Períodos de custos diferentes.'], evidence: [{title:'Custos do semestre', as_of:'2026-12-14', premises_version:1, seq:2, result_hash:HASH, sources:[]}, {title:'Custos anteriores', as_of:'2026-11-14', premises_version:1, seq:2, result_hash:HASH, sources:[]}], methodology:'financial-cost-observed-v1', gaps:[[],[]], metrics:[], note:'Sem atribuição de causa.' } } });
    }
    return route.fallback();
  });
  await openSaved(page);
  const main = page.locator('#main');
  await savedList(page).getByRole('button', { name: 'Custos do semestre', exact: true }).click();
  await main.getByRole('tab', { name: 'Comparar' }).click();
  await expect(main.getByLabel('Etapa comparada').locator('option')).toHaveCount(1);
  await main.getByRole('button', { name: 'Comparar investigações' }).click();
  await expect(main.getByText('Períodos de custos diferentes.')).toBeVisible();
  expect(requestBody).toMatchObject({ reference_id: INV, reference_seq: 2, compared_id: other, compared_version: 3, compared_seq: 2 });
  const link = main.getByTestId('briefing-with-comparison');
  await expect(link).toHaveText('Briefing de decisão com esta comparação (.md)');
  const href = new URL(await link.getAttribute('href'), 'https://x.example');
  expect(href.pathname).toBe('/api/finance/economic-investigations');
  expect(Object.fromEntries(href.searchParams)).toEqual({ organization_id: ORG, investigation_id: INV, format: 'briefing-markdown', reference_seq: '2', compared_id: other, compared_version: '3', compared_seq: '2' });
});

// ARA-58: o calendário declarado na Central também vale para a janela do CDI; sem ele, um feriado na janela deixava a
// linha de base incompleta e as perguntas sobre o CDI paravam sem cálculo. Só entra por ação da pessoa.
test('premissas: feriados bancários nacionais entram por botão e seguem como calendário declarado da janela do CDI',async({page})=>{
  const calls=await setup(page);
  await open(page);
  const main=page.locator('#main');
  await main.getByText('Premissas e limiar declarados').click();
  const field=main.locator('input[name="holidays"]');
  await expect(field).toHaveValue('nenhum');
  await main.getByRole('button',{name:'Usar feriados bancários nacionais'}).click();
  await expect(field).toHaveValue(/20\/11\/\d{4}/);
  await main.locator('input[name="source"]').fill('Calendário bancário nacional, conferido pela tesouraria');
  await main.getByRole('button',{name:'Aplicar às exposições em CDI'}).click();
  await expect(page.getByText(/Nenhuma exposição precisa de premissa|Premissas aplicadas/).first()).toBeVisible();
  await main.getByRole('button',{name:'Faça um diagnóstico financeiro da empresa.'}).click();
  await expect(main.getByText('Um choque de 1 ponto percentual')).toBeVisible();
  expect(calls.asks[0].declared.holidays).toMatch(/\d{4}-11-20/);
  expect(calls.asks[0].declared.holidays).not.toMatch(/\s/);
});

test('premissas: num dia 30, o início sugerido é o dia 28, que o cálculo aceita; o que falta é dito no campo',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-12-30T15:00:00Z'));
  await setup(page);
  await open(page);
  const main=page.locator('#main');
  await main.getByText('Premissas e limiar declarados').click();
  const start=main.locator('input[name="start"]'),source=main.locator('input[name="source"]');
  await expect(start).toHaveValue('2026-12-28');
  await start.fill('2026-12-30');
  await main.locator('input[name="threshold"]').fill('50.000,00');
  await main.getByRole('button',{name:'Aplicar às exposições em CDI'}).click();
  await expect(main.getByText(/Escolha um dia de 1 a 28/)).toBeVisible();
  await expect(main.getByText('Descreva de onde vem a premissa (3 a 200 caracteres).')).toBeVisible();
  await expect(main.getByText('Descreva a política que define o limiar.')).toBeVisible();
  await expect(start).toBeFocused();
  await start.fill('2026-12-28');
  await source.fill('Contrato, cláusula 4.1; data aproximada');
  await main.locator('input[name="threshold_source"]').fill('Política de tesouraria');
  await main.getByRole('button',{name:'Aplicar às exposições em CDI'}).click();
  await expect(page.getByText(/Nenhuma exposição precisa de premissa|Premissas aplicadas/).first()).toBeVisible();
});

// ARA-43/ARA-58: fila de operações montada pelo MESMO módulo do servidor, impacto gravado no evento e lacunas declaradas.
test('Central: precisa de ação, operações atingidas pelo CDI e o que ainda não sabemos',async({page})=>{
  const now=Date.now();const at=(min)=>new Date(now+min*60000).toISOString();
  const m=(n,over)=>({id:`00000000-0000-4000-8000-0000000000d${n}`,legal_entity_id:ENT,kind:'debt_service_review',objective:`Revisar a dívida ${n}`,created_at:at(-900),...over});
  const openMissions=[m(1,{state:'approved',decided_at:at(-200),approval_expires_at:at(30)}),m(2,{state:'executing',lease_expires_at:at(-20)}),m(3,{state:'approved',decided_at:at(-400),approval_expires_at:at(-5)})];
  const completed=[m(4,{kind:'payment_divergence_review',state:'completed',task_id:'00000000-0000-4000-8000-0000000000c9',evidence:{task_id:'00000000-0000-4000-8000-0000000000c9'},closed_at:at(-65*1440),objective:'Revisar divergências de principal'})];
  const operations=buildOperationsQueue({open:openMissions,completed,tasks:null,observations:new Map(),now});
  const event={id:'00000000-0000-4000-8000-0000000000f1',happened_at:at(-2000),disposition:null,metadata:{before:{annual_pct:'14.9000'},after:{annual_pct:'14.1500',date:'2026-12-18'},gaps:[{facility_id:'x',reason:'y'}],
    exposures:[{facility_id:'a',name:'Conta garantida',delta_cents:'-90000',horizon_months:12,material:false},{facility_id:'b',name:'Capital de giro',delta_cents:'-1234567',horizon_months:24,material:true}]}};
  const structure={structure:{status:'available',operations_total:3,coverage:[{id:'contract',label:'Contrato vinculado',covered:1,total:3,missing_total:2,missing:[]},{id:'balance',label:'Saldo',covered:3,total:3,missing_total:0,missing:[]}]},covenants:{status:'available',counts:{not_measured:1}},costs:{status:'available'}};
  await setup(page,{operations,structure,briefingData:{...briefing,material_events:[event]}});
  await open(page);
  const queue=page.getByTestId('center-item');
  const missions=queue.filter({has:page.locator('[href*="missions.html"]')}).filter({hasText:/Revisar a dívida \d|divergências/});
  await expect(missions).toHaveCount(4);
  await expect(missions.nth(0)).toContainText('Execução interrompida');
  await expect(missions.nth(0)).toContainText('não cria uma segunda tarefa');
  await expect(missions.filter({hasText:'Aprovação vencida'})).toHaveCount(1);
  await expect(missions.filter({hasText:'Aprovação vence em breve'})).toHaveCount(1);
  const due=missions.filter({hasText:'Reavaliação devida: marco de 60 dias'});
  await expect(due.getByRole('link')).toHaveAttribute('href',new RegExp(`missions\\.html\\?entidade=${ENT}&missao=`));
  await expect(page.getByTestId('center-unread')).toContainText('O estado das tarefas não pôde ser lido');
  // O evento está na fila com taxa e valor; o painel mostra cada operação atingida, em uma leitura só.
  const row=queue.filter({hasText:'14,90% → 14,15%'});
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('−R$');
  await row.locator('.res-title').click();
  const panel=page.getByRole('dialog');
  await expect(panel.getByRole('listitem').filter({hasText:'Capital de giro'})).toContainText('−R$');
  await expect(panel.getByRole('listitem').filter({hasText:'Conta garantida'})).toContainText('abaixo do limite da empresa');
  await expect(panel).toContainText('1 operação ficou fora do cálculo');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(row.locator('.res-title')).toBeFocused();
  // Lacuna de dado diz em quantas operações falta e leva à lista delas; nunca vira zero.
  await page.getByRole('button',{name:/^Completar dados/}).click();
  const gap=queue.filter({hasText:'Contrato vinculado'});
  await expect(gap).toContainText('Falta em 2 de 3');
  await expect(gap.getByRole('link',{name:/^Ver quais/})).toHaveAttribute('href',new RegExp('#cobertura$'));
  await expect(queue.filter({hasText:'Covenants sem medição'})).toContainText('1 sem medição');
  await cdiTab(page);
  const impact=page.getByTestId('center-event-impact');
  await expect(impact).toContainText('CDI anualizado: 14,90% → 14,15%');
  await expect(impact.getByRole('listitem').first()).toContainText('Capital de giro: −R$');
  await expect(impact.getByRole('listitem').nth(1)).toContainText('abaixo do limite da empresa');
  await expect(impact).toContainText('1 operação ficou fora do cálculo');
  expect((await page.locator('#main').innerText())).not.toMatch(/approval_|effect_|[0-9a-f]{8}-[0-9a-f]{4}/);
});
test('Central: fila e estrutura não lidas aparecem como não verificadas, nunca como zero',async({page})=>{
  await setup(page);
  await open(page);
  const unread=page.getByTestId('center-unread');
  await expect(unread).toContainText('cobertura dos dados da dívida não pôde ser lida agora');
  await expect(unread).toContainText('Isso não indica que não existam');
  await expect(page.locator('.eco-queue')).not.toContainText('Nada pendente');
});

// ARA-51: atribuir pelo painel usa a tarefa que já existe no produto, ligada ao contrato da operação; repetir não duplica.
test('Central: dado que falta é atribuído pelo painel, uma tarefa só, e a linha passa a dizer quem está com ela',async({page})=>{
  const FAC='00000000-0000-4000-8000-0000000000b1',CONTRACT='00000000-0000-4000-8000-0000000000b2';
  const op={facility_id:FAC,legal_entity_id:ENT,operation:'Capital de giro Alfa',provider:'Banco Teste',currency:'BRL',indexer:'cdi',contract_id:CONTRACT,maturity_on:'2027-07-15',next_due_on:null,outstanding:null,as_of:null};
  const missing=[{facility_id:FAC,operation:op.operation,reason:'nenhum saldo registrado até a data de corte'}];
  const structure={structure:{status:'available',operations_total:1,operations:[op],coverage:[{id:'balance',label:'Saldo conhecido na data de corte',covered:0,total:1,missing_total:1,missing}]},covenants:{status:'available',items:[],counts:{not_measured:0}},costs:{status:'available'}};
  await setup(page,{structure});
  const sent=[];let tasks=[];let lose=true;
  await page.route('**/api/finance/tasks**',async route=>{
    const request=route.request();
    if(request.method()!=='POST')return route.fulfill({json:{ok:true,rows:tasks}});
    const body=request.postDataJSON();sent.push(body);
    tasks=[{id:'00000000-0000-4000-8000-0000000000b9',title:body.title,due_on:body.due_on,status:'open',related_type:'contract',related_id:CONTRACT,legal_entity_id:ENT,assignee_id:'u1',assignee_name:'Gestora Teste'}];
    if(lose){lose=false;return route.abort('connectionreset');}
    return route.fulfill({status:200,json:{ok:true,row:tasks[0]}});
  });
  await open(page);
  const row=page.getByTestId('center-item').filter({hasText:'Capital de giro Alfa'});
  await expect(row).toContainText('Falta 1 dado');
  await expect(row).toContainText('Sem responsável');
  await expect(row.getByRole('link',{name:/^Registrar saldo/})).toHaveAttribute('href',`/finance/portfolio.html?acao=registrar-saldo&de=central#facility-${FAC}`);
  await row.locator('.res-title').click();
  const panel=page.getByRole('dialog');
  await expect(panel.getByText('Sem saldo registrado até a data de corte')).toBeVisible();
  const assign=panel.getByRole('button',{name:'Atribuir'});
  await assign.click();
  await expect(panel.getByText('Escolha quem responde.')).toBeVisible();
  expect(sent).toHaveLength(0);
  await panel.getByLabel('Responsável').selectOption('u1');
  await assign.click();
  // Resposta perdida: a tela não afirma nem que gravou nem que falhou; a segunda tentativa leva a mesma chave.
  await expect.poll(()=>sent.length).toBe(1);
  await expect(assign).toBeEnabled();
  await assign.click();
  await expect.poll(()=>sent.length).toBe(2);
  expect(sent[1].idempotency_key).toBe(sent[0].idempotency_key);
  expect(sent[1]).toMatchObject({title:'Registrar saldo: Capital de giro Alfa',related_type:'contract',related_id:CONTRACT});
  await expect(row).toContainText('Gestora Teste');
  const text=await page.locator('#main').innerText();
  expect(text).not.toMatch(UUID);expect(text).not.toMatch(ISO_TIMESTAMP);
});

// ARA-51: situação e contexto ao lado da fila. Dados SINTÉTICOS no formato de economic-twin/structure.
const OPERATION='00000000-0000-4000-8000-0000000000f7';
const debtStructure=(over={})=>({structure:{status:'available',ladder_status:'available',operations_total:3,
  operations:[{facility_id:OPERATION,operation:'Capital de giro Alfa',legal_entity_id:ENT,entity:'Entidade Teste 1',institution:'Banco Alfa',contract_id:null,currency:'BRL',indexer:'cdi',indexer_label:'CDI',outstanding:'9000000.00',balance_state:'known',balance_as_of:'2026-12-14',maturity_on:'2027-10-15',schedule_state:'declared',next_due_on:'2027-01-15'},
    {facility_id:'00000000-0000-4000-8000-0000000000f8',operation:'Linha sem saldo',legal_entity_id:ENT,entity:'Entidade Teste 1',currency:'BRL',outstanding:null,balance_state:'missing',maturity_on:null,schedule_state:'no_balance',next_due_on:null}],
  coverage:[{id:'balance',label:'Saldo conhecido na data de corte',covered:2,total:3,missing_total:0,missing:[]}],
  by_currency:[{currency:'BRL',operations:2,operations_without_balance:1,outstanding:'9000000.00',dimensions:{indexer:[{key:'cdi',label:'CDI',share_bps:7000},{key:'pre',label:'Prefixado',share_bps:3000}],institution:[{key:'a',label:'Banco Alfa',share_bps:7000},{key:'b',label:'Banco Beta',share_bps:3000}]},
    ladder:{buckets:[{key:'d30',amount:'800000.00',entries_total:0,entries:[]},{key:'d90',amount:'800000.10',entries_total:1,entries:[{facility_id:OPERATION,operation:'Capital de giro Alfa',due_on:'2027-01-15',amount:'1600000.10',basis:'schedule'}]}]}},
    {currency:'USD',operations:1,operations_without_balance:0,outstanding:'500000.00',dimensions:{indexer:[],institution:[]},ladder:{buckets:[]}}],...over},
  covenants:{status:'available',counts:{not_measured:0},items:[{title:'Dívida líquida sobre EBITDA',contract_id:null,next:{due_on:'2027-01-31',state:'Aguardando dados'},attention:'ok',last_measurement:null}]},
  costs:{status:'available',window:null,by_currency:[]}});

test('Central: saldo anterior a parcelas vencidas não vira "nenhum a vencer", e a fila pede os saldos uma vez só',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-12-20T15:00:00Z'));
  const OTHER='00000000-0000-4000-8000-0000000000f8',reason='há parcelas vencidas depois do último saldo: atualize o saldo';
  const op=(facility_id,operation,balance_as_of)=>({facility_id,operation,legal_entity_id:ENT,entity:'Entidade Teste 1',institution:'Banco Alfa',contract_id:null,currency:'BRL',indexer:'cdi',indexer_label:'CDI',outstanding:'1000000.00',balance_state:'known',balance_as_of,maturity_on:'2028-10-15',schedule_state:'inconsistent',schedule_reasons:['payments_since_balance_unknown'],next_due_on:null});
  const rows=[op(OPERATION,'Capital de giro Alfa','2026-11-02'),op(OTHER,'Linha Beta','2026-10-15')];
  const structure=debtStructure({operations_total:2,operations:rows,
    coverage:[{id:'schedule',label:'Cronograma de principal coerente com o saldo',covered:0,total:2,missing_total:2,missing:rows.map(row=>({facility_id:row.facility_id,operation:row.operation,reason,fix:'balance'}))}],
    by_currency:[{currency:'BRL',operations:2,operations_without_balance:0,outstanding:'2000000.00',dimensions:{indexer:[],institution:[]},ladder:{buckets:[{key:'d30',amount:'0.00',entries_total:0,entries:[]},{key:'d90',amount:'0.00',entries_total:0,entries:[]}],unallocated:rows.map(row=>({facility_id:row.facility_id,operation:row.operation,amount:'1000000.00',reason})),unallocated_total:'2000000.00'}}]});
  await setup(page,{structure:{...structure,covenants:{status:'available',counts:{not_measured:0},items:[]}}});
  await open(page);
  const principal=page.getByTestId('brief-principal');
  await expect(principal).toContainText('Não dá para dizer');await expect(principal).toContainText('2 operações com o saldo a atualizar');await expect(principal).not.toContainText('Nenhum declarado');
  const agenda=page.getByTestId('rail-agenda'),batch=`/finance/portfolio.html?acao=atualizar-saldos&entidade=${ENT}`;
  await expect(agenda).toContainText('Fora da conta: 2 operações com o saldo a atualizar.');
  await expect(agenda.getByRole('link',{name:'Atualizar saldos'})).toHaveAttribute('href',batch);
  const row=page.getByTestId('center-item').filter({hasText:'Saldos a atualizar'});
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Há parcelas vencidas depois do último saldo de Capital de giro Alfa e Linha Beta.');
  await expect(row).toContainText('O mais antigo é de 15 de out de 2026');
  await expect(row.getByRole('link',{name:/^Atualizar saldos/})).toHaveAttribute('href',batch);
  await expect(page.getByTestId('center-item').filter({hasText:'Falta 1 dado'})).toHaveCount(0);
});

test('Central: situação no topo leva à evidência e filtra a fila; compromissos abrem a operação ao lado, sem sair da tela',async({page})=>{
  // Os compromissos do registro têm data fixa: o dia da leitura também precisa ter.
  const now=new Date('2026-12-20T15:00:00Z');
  await page.clock.setFixedTime(now);
  await setup(page,{structure:debtStructure(),briefingData:{...briefing,pending_decisions:[{...briefing.pending_decisions[0],legal_entity_id:ENT,entity_scope:'entity',proposed_at:now.toISOString()}]}});
  await open(page);
  const debt=page.getByTestId('brief-debt');
  // Moedas aparecem lado a lado, nunca somadas; operação sem saldo é dita.
  await expect(debt).toContainText('R$ 9.000.000,00');await expect(debt).toContainText('US$ 500.000,00');await expect(debt).toContainText('Saldo em 2 de 3 operações');
  await expect(debt).toHaveAttribute('href',new RegExp(`twin\\.html\\?entidade=${ENT}#estrutura$`));
  await expect(page.getByTestId('brief-principal')).toContainText('R$ 1.600.000,10');
  await expect(page.getByTestId('brief-principal')).toContainText('1 operação sem saldo registrado');
  const decisions=page.getByTestId('brief-decisions');
  await expect(decisions).toContainText('Todas nesta entidade');
  await decisions.click();
  await expect(page.getByRole('button',{name:/^Decidir/}).and(page.locator('.chip'))).toHaveAttribute('aria-pressed','true');
  for(const item of await page.getByTestId('center-item').all())await expect(item).toHaveAttribute('data-group','decide');
  const agenda=page.getByTestId('rail-agenda');
  await expect(agenda.getByRole('listitem')).toHaveCount(2);
  await expect(agenda.getByRole('listitem').nth(1)).toContainText('Covenant');
  await expect(agenda).toContainText('Juros não entram');
  await agenda.getByRole('button',{name:'Capital de giro Alfa'}).click();
  const panel=page.getByRole('dialog');
  await expect(panel).toContainText('Banco Alfa');
  await page.keyboard.press('Escape');
  await expect(agenda.getByRole('button',{name:'Capital de giro Alfa'})).toBeFocused();
  await page.getByTestId('brief-changes').click();
  const changes=page.getByTestId('rail-mudancas');
  await expect(changes).toContainText('1 proposta nova espera decisão');
  await expect(changes).toContainText('O monitor do CDI está pausado: a mudança da taxa não gera alerta.');
  const text=await page.locator('#main').innerText();
  expect(text).not.toMatch(UUID);expect(text).not.toMatch(ISO_TIMESTAMP);expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
});

test('Central: estrutura não lida diz que não foi lida, sem zero; e a tela abre sem deslocar o conteúdo',async({page})=>{
  await page.addInitScript(()=>{window.__cls=0;new PerformanceObserver((l)=>{for(const e of l.getEntries())if(!e.hadRecentInput)window.__cls+=e.value;}).observe({type:'layout-shift',buffered:true});});
  await setup(page);
  await open(page);
  await expect(page.getByTestId('brief-debt')).toContainText('Não lida');
  await expect(page.getByTestId('brief-principal')).toContainText('Não calculado');
  await expect(page.getByTestId('rail-agenda')).toContainText('Isso não indica que não existam');
  await expect(page.locator('.brief')).not.toContainText('R$ 0,00');
  await page.waitForLoadState('networkidle');
  expect(await page.evaluate(()=>window.__cls)).toBeLessThanOrEqual(0.1);
});

test('Central: crédito contratado aparece na data em que começa, sem virar parcela nem saldo que falta',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-12-14T15:00:00Z'));
  const base=debtStructure();
  base.structure.operations[1]={facility_id:'00000000-0000-4000-8000-0000000000f8',operation:'Empréstimo novo',legal_entity_id:ENT,entity:'Entidade Teste 1',currency:'BRL',outstanding:null,balance_state:'not_started',starts_on:'2027-01-14',maturity_on:'2028-12-27',schedule_state:'no_balance',next_due_on:null};
  base.structure.coverage[0].total=2;
  await setup(page,{structure:base});
  await open(page);
  await expect(page.getByTestId('brief-debt')).toContainText('Saldo em 2 de 2 operações; 1 ainda não começou');
  await expect(page.getByTestId('brief-principal')).toContainText('Próximo em 15 de jan de 2027');
  await expect(page.getByTestId('brief-principal')).not.toContainText('sem saldo');
  const first=page.getByTestId('rail-agenda').getByRole('listitem').first();
  await expect(first).toContainText('Empréstimo novo');
  await expect(first).toContainText('Início da operação');
  await first.getByRole('button',{name:'Empréstimo novo'}).click();
  await expect(page.getByRole('dialog')).toContainText('Ainda não começou');
});

test('Central: principal em 90 dias diz quando uma operação sem cronograma vence só depois da janela',async({page})=>{
  const base=debtStructure();
  base.structure.operations.push({facility_id:'00000000-0000-4000-8000-0000000000f9',operation:'Financiamento de frota',legal_entity_id:ENT,entity:'Entidade Teste 1',currency:'BRL',outstanding:'980000.00',balance_state:'fresh',maturity_on:'2039-09-15',schedule_state:'missing',maturity_only:true,next_due_on:'2039-09-15'});
  await setup(page,{structure:base});
  await open(page);
  await expect(page.getByTestId('brief-principal')).toContainText('1 operação sem cronograma');
  await expect(page.getByText('1 operação está sem cronograma e só vence depois dessa data. Parcela antes disso não aparece aqui.')).toBeVisible();
});

test('Central: o que mudou separa dívida nova de dado novo e abre a comparação no mesmo período',async({page})=>{
  const op=(n,operation,kind,extra={})=>({facility_id:`00000000-0000-4000-8000-0000000000${n}`,operation,kind,status:{before:kind==='added'?null:'active',after:'active'},balance:null,fields:[],terms:null,schedule:null,payments:null,...extra});
  const changes={comparison:{since:'2026-12-15T23:59:59.999Z',unread:[],covenants:[{title:'Dívida líquida / EBITDA'}],operations:[op('a1','Linha nova','added'),op('a2','Debênture','added'),op('a3','Frota','added'),op('a4','Capital de giro Alfa','continued',{balance:{state:'reconfirmed'},payments:{recorded:2,reversed:1}})]}};
  const calls=await setup(page,{structure:debtStructure(),changes});
  await open(page);
  await page.getByTestId('brief-changes').click();
  const rail=page.getByTestId('rail-mudancas'),row=(kind)=>rail.locator(`[data-kind=${kind}]`);
  await expect(row('entered')).toContainText('3 operações novas');
  await expect(row('entered')).toContainText('Dívida · Linha nova, Debênture e mais 1');
  await expect(row('confirmed')).toContainText('Dados · Capital de giro Alfa');
  await expect(row('payment')).toContainText('2 pagamentos lançados e 1 estorno');
  await expect(row('covenant')).toContainText('1 covenant medido ou revisado');
  await expect(rail).not.toContainText('Não foi possível ler');
  const cutoff=new Date().toISOString().slice(0,10),start=new Date(Date.parse(cutoff)-8*86400000).toISOString().slice(0,10);
  expect(calls.changes).toMatchObject({legal_entity_id:ENT,since:start});
  await expect(row('entered').getByRole('link')).toHaveAttribute('href',`/finance/twin.html?entidade=${ENT}&desde=${start}#mudancas`);
  expect(await rail.innerText()).not.toMatch(/\d{4}-\d{2}-\d{2}/);
});

// ARA-44: a dívida sem empresa não está em nenhuma Central; a coluna diz que existe, sem somar.
test('Central: dívida no nível do grupo aparece como aviso, fora do total da empresa',async({page,isMobile})=>{
  await setup(page,{structure:debtStructure({group_level:{operations:2,without_balance:1,totals:[{currency:'BRL',outstanding:'6000000.00'}]}})});
  await open(page);
  const rail=page.getByTestId('rail-exposicao');
  if(isMobile)await rail.locator('summary').click();
  await expect(rail).toContainText('R$ 9.000.000,00');
  await expect(rail.getByTestId('group-level-debt')).toContainText(/2 operações no nível do grupo, sem uma empresa específica, ficam fora desta leitura: R\$\s6\.000\.000,00 de saldo; 1 sem saldo registrado\./);
  await expect(rail.getByRole('link',{name:'Ver o grupo'})).toHaveAttribute('href',/twin\.html\?entidade=grupo#estrutura$/);
});

// ARA-58: a pessoa escolhe a ordem. Valor só se compara dentro de um bloco de mesma natureza e moeda.
test('Central: fila por valor e por prazo separa o que não se compara e diz o que falta',async({page})=>{
  const base=debtStructure(),gap=(facility_id,operation)=>({facility_id,operation,reason:'vencimento final não informado'}),FROTA='00000000-0000-4000-8000-0000000000f9',DOLAR='00000000-0000-4000-8000-0000000000fa';
  const like=(facility_id,operation,currency,outstanding)=>({...base.structure.operations[0],facility_id,operation,currency,outstanding});
  base.structure.operations.push(like(FROTA,'Financiamento de frota','BRL','980000.00'),like(DOLAR,'Linha em dólar','USD','500000.00'));
  base.structure.coverage=[{id:'maturity',label:'Vencimento final informado',covered:0,total:4,missing_total:3,missing:[gap(FROTA,'Financiamento de frota'),gap(DOLAR,'Linha em dólar'),gap(OPERATION,'Capital de giro Alfa')]}];
  await setup(page,{structure:base,briefingData:{...briefing,pending_decisions:[{...briefing.pending_decisions[0],legal_entity_id:ENT,entity_scope:'entity',proposed_at:new Date().toISOString()}]}});
  await open(page);
  const queue=page.locator('.eco-queue'),order=queue.getByLabel('Ordenar por'),blocks=queue.locator('.res-block h3');
  await expect(blocks).toHaveCount(0);
  await order.selectOption('amount');
  await expect(blocks).toHaveText([/Saldo das operações envolvidas \(R\$\)/,/Saldo das operações envolvidas \(US\$\)/,'Sem valor para comparar']);
  await expect(queue.locator('.card-subtitle')).toContainText('Blocos medem coisas diferentes e não se comparam.');
  const items=page.getByTestId('center-item');
  await expect(items.nth(0)).toContainText('Capital de giro Alfa');await expect(items.nth(0)).toContainText(/R\$\s9\.000\.000,00/);await expect(items.nth(0)).toContainText('saldo da operação');
  await expect(items.nth(1)).toContainText('Financiamento de frota');
  await expect(items.nth(2)).toContainText(/US\$\s500\.000,00/);
  await order.selectOption('deadline');
  await expect(blocks.last()).toHaveText('Sem prazo registrado');
  await expect(queue).toContainText('Não ter prazo registrado não quer dizer que possa esperar.');
  // O filtro continua valendo dentro da ordem escolhida.
  await queue.getByRole('button',{name:/^Decidir/}).click();
  for(const item of await items.all())await expect(item).toHaveAttribute('data-group','decide');
  await order.selectOption('urgency');
  await expect(blocks).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('Central: contratos e cronogramas que faltam em várias operações são um pedido só, que abre a tela de registrar todos',async({page})=>{
  const base=debtStructure(),FROTA='00000000-0000-4000-8000-0000000000f9',gap=(reason,fix)=>[[OPERATION,'Capital de giro Alfa'],[FROTA,'CCB 90']].map(([facility_id,operation])=>({facility_id,operation,reason,...(fix?{fix}:{})}));
  base.structure.operations=[OPERATION,FROTA].map((facility_id,i)=>({...base.structure.operations[0],facility_id,operation:['Capital de giro Alfa','CCB 90'][i],indexer:'cdi',contract_id:null}));
  base.structure.coverage=[{id:'contract',label:'Contrato vinculado',covered:0,total:2,missing_total:2,missing:gap('operação sem contrato vinculado')},{id:'schedule',label:'Cronograma de principal coerente com o saldo',covered:0,total:2,missing_total:2,missing:gap('sem cronograma de principal registrado','schedule_missing')}];
  await setup(page,{structure:base});await open(page);
  const items=page.getByTestId('center-item'),contracts=items.filter({hasText:'Contratos a registrar'}),schedules=items.filter({hasText:'Cronogramas a registrar'});
  await expect(contracts).toHaveCount(1);
  await expect(contracts).toContainText('Sem contrato vinculado: Capital de giro Alfa e CCB 90.');
  await expect(contracts.getByRole('link',{name:/^Registrar contratos/})).toHaveAttribute('href',new RegExp(`portfolio\\.html\\?acao=registrar-contratos&entidade=${ENT}`));
  await expect(schedules.getByRole('link',{name:/^Registrar cronogramas/})).toHaveAttribute('href',new RegExp(`portfolio\\.html\\?acao=registrar-cronogramas&entidade=${ENT}`));
  await expect(items.filter({hasText:'Vincular contrato'})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  // A tela de registro diz de onde a pessoa saiu e volta à mesma empresa.
  await schedules.getByRole('link',{name:/^Registrar cronogramas/}).click();
  const strip=page.getByTestId('return-strip');
  await expect(strip).toContainText('Você saiu da Central econômica (');
  await expect(strip.getByRole('link',{name:'Voltar à Central'})).toHaveAttribute('href',`/finance/economic-center.html?entidade=${ENT}`);
});

test('Central: sem a comparação da dívida, diz que não leu em vez de dizer que nada mudou',async({page})=>{
  await setup(page,{structure:debtStructure()});
  await open(page);
  await page.getByTestId('brief-changes').click();
  await expect(page.getByTestId('rail-mudancas')).toContainText('Não foi possível ler: mudanças da dívida.');
});

// ARA-58: empresa sem dívida em CDI. O passo é o do índice que ela tem, e o monitor do CDI não vira aviso.
test('Central: empresa só com IPCA recebe o passo do IPCA e nenhum aviso de CDI',async({page})=>{
  const twin={exposures:[{facility_id:OPERATION,name:'Debênture IPCA',indexer:'ipca',classification:'outside_di',balance:null}],summary:{di_rows:0,counts:{outside_di:1}},ipca:{coverage:{status:'partial',calculable:0,total:1},exposures:[]}};
  await setup(page,{structure:debtStructure(),twin});
  await open(page);
  const steps=page.getByTestId('center-first-step');
  await expect(steps).toHaveCount(3);
  if(!await steps.first().isVisible())await page.getByText('Primeiros passos',{exact:true}).click();
  await expect(steps.nth(1)).toContainText('Complete termos e saldo de uma operação em IPCA');
  await expect(steps.nth(1).getByRole('link')).toHaveAttribute('href',`/finance/twin.html?entidade=${ENT}#cdi`);
  await page.getByTestId('brief-changes').click();
  await expect(page.getByTestId('rail-mudancas')).toContainText('Comparar com a última análise');
  await expect(page.locator('#main')).not.toContainText('monitor do CDI está pausado');
  await page.getByRole('tab',{name:/^Mudanças do CDI/}).click();
  await expect(page.locator('#main')).toContainText('Nenhuma operação em CDI registrada nesta entidade');
});

// ARA-58: ativar o monitor cabe ao administrador. Para quem analisa, ele não pode ser "o próximo passo".
test('Central: quem não é administrador recebe um próximo passo que consegue fazer',async({page},info)=>{
  const twin={exposures:[{facility_id:OPERATION,name:'Capital de giro',indexer:'cdi',classification:'calculable_di_252',balance:null}],summary:{di_rows:1,counts:{calculable_di_252:1}}};
  await setup(page,{structure:debtStructure(),twin});
  let saved=[];
  await page.route('**/api/finance/economic-investigations?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,objective_kinds:[],investigations:saved})}));
  await page.route('**/api/finance/members?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({rows:[{user_id:'u1',role:'analyst'}],viewer_id:'u1'})}));
  await open(page);
  const first=page.locator('.eco-first'),monitor=first.locator('[data-step=monitor]');
  await expect(first.locator('summary')).toContainText('Próximo: Abra a primeira investigação.');
  if(!await monitor.isVisible())await first.locator('summary').click();
  await expect(monitor).toContainText('Depende de outra pessoa');
  await expect(monitor).toContainText('Quem faz: Administrador do grupo.');
  await expect(first.locator('[data-step=investigation]')).toContainText('A fazer');
  if(process.env.SHOTS)await first.screenshot({path:`${process.env.SHOTS}/primeiros-passos-analista-${info.project.name}.png`});
  // Feito o que cabe a ela, a linha não pede mais nada a ela nem se diz completa.
  saved=[{id:MISSION,title:'Serviço da dívida',state:'open',as_of:'2026-12-14',updated_at:'2026-12-15T10:00:00Z'}];
  await page.reload();
  await expect(first.locator('summary')).toContainText('3 de 4 passos comprovados');
  await expect(first.locator('summary')).toContainText('O que falta depende de outra pessoa.');
});

// ARA-58: parcela sem lançamento e pagamento sem conferência levam a quem resolve; não viram divergência a investigar.
test('Central: pagamentos a lançar e a conferir têm o próprio passo, e a falta de lançamento não pede investigação',async({page},info)=>{
  const fact={id:'payment_divergence',kind:'payment_divergence',title:'Principal pago × cronograma declarado (6 meses)',value:'0 diferenças confirmadas; 2 com dado insuficiente',basis:'observed',detail:'Diferença não é cobrança indevida.',investigate:'x',counts:{confirmed:0,insufficient:2,missing:2}};
  await setup(page,{structure:debtStructure(),briefingData:{...briefing,facts:[fact]}});
  const row={facility_id:OPERATION,operation:'Capital de giro',legal_entity_id:ENT};
  let pending={ok:true,missing:[{...row,count:2,since:'2026-10-10'}],review:[{...row,count:3}]};
  await page.route('**/api/finance/facility-payments/pending?*',route=>route.fulfill({status:pending?200:502,contentType:'application/json',body:JSON.stringify(pending??{ok:false,error:'Fonte indisponível'})}));
  await open(page);
  const item=(text)=>page.getByTestId('center-item').filter({hasText:text});
  await expect(item('Pagamentos à espera da sua conferência')).toContainText('Capital de giro: 3 pagamentos.');
  await expect(item('Pagamentos à espera da sua conferência').getByRole('link',{name:/^Conferir pagamentos/})).toHaveAttribute('href',new RegExp(`acao=conferir-pagamentos&entidade=${ENT}`));
  await page.getByRole('button',{name:/^Completar dados/}).click();
  await expect(item('Parcelas vencidas sem pagamento lançado')).toContainText('Capital de giro: 2 parcelas, desde 10/10/2026.');
  await expect(item('Parcelas vencidas sem pagamento lançado').getByRole('link',{name:/^Registrar pagamentos/})).toHaveAttribute('href',new RegExp(`acao=registrar-pagamentos&entidade=${ENT}`));
  await expect(page.getByTestId('center-item').filter({hasText:'Principal pago × cronograma'})).toHaveCount(0);
  if(process.env.SHOTS)await page.locator('.eco-queue').screenshot({path:`${process.env.SHOTS}/central-pagamentos-${info.project.name}.png`});
  // Sem a leitura, o fato volta e a tela diz o que não leu.
  pending=null;
  await page.reload();
  await expect(page.getByTestId('center-unread')).toContainText('As parcelas vencidas sem pagamento lançado não puderam ser lidas agora.');
  await expect(item('Principal pago × cronograma')).toContainText('Falta dado');
});

// ARA-58: três investigações com o mesmo nome e corte são uma linha; as outras abrem pelo painel. Covenant leva ao cenário.
test('Central: investigação repetida ocupa uma linha, e o covenant leva ao cenário já na cláusula',async({page},info)=>{
  const id=n=>`00000000-0000-4000-8000-0000000000b${n}`,CLAUSE='00000000-0000-4000-8000-0000000000c7',structure=debtStructure();
  structure.covenants={status:'available',counts:{not_measured:0},items:[{obligation_id:CLAUSE,title:'Dívida líquida / EBITDA',legal_entity_id:null,contract_id:null,attention:'awaiting_data',overdue_periods:1,
    metric:'Dívida líquida / EBITDA',operator:'≤',threshold:'2.5',unit:'ratio',last_measurement:{value:'2.1'},next:{due_on:'2027-03-03'}}]};
  await setup(page,{structure});
  const row=n=>({id:id(n),title:'Revisão completa · corte em 14/12/2026',objective_kind:'full_review',state:'open',as_of:'2026-12-14',updated_at:`2026-12-14T1${n}:00:00Z`,progress:{group:'act',title:'Falta o plano',text:'Monte o plano.',tone:'warning',mission:null}});
  let rows=[row(1),row(3),row(2)];
  await page.route('**/api/finance/economic-investigations?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,objective_kinds:[],investigations:rows})}));
  await open(page);
  const item=page.getByTestId('center-item').filter({hasText:'Revisão completa'}),panel=page.getByRole('dialog');
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('Mais 2 com o mesmo nome e corte');
  if(process.env.SHOTS)await item.screenshot({path:`${process.env.SHOTS}/central-repetida-${info.project.name}.png`});
  await item.locator('.res-title').click();
  const others=panel.getByRole('link',{name:/^Atualizada em/});
  await expect(others).toHaveCount(2);
  await expect(others.first()).toHaveAttribute('href',new RegExp(`investigacao=${id(2)}`));
  await page.keyboard.press('Escape');
  // Continuada com corte novo: a linha é a nova, e a anterior com a mesma análise fica no painel dela.
  rows=[{...row(3),title:'Revisão completa · corte em 15/12/2026',as_of:'2026-12-15'},{...row(1),progress:{...row(1).progress,group:'older',title:'Já há uma mais recente',newer:{id:id(3)}}}];
  await page.reload();
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('Mais 1 com a mesma análise, anterior');
  await item.locator('.res-title').click();
  await expect(panel).toContainText('O objetivo e as premissas são os mesmos.');
  await expect(others).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.locator('[data-testid="center-item"][data-kind="covenant"] .res-title').click();
  await expect(panel.getByText('Medição atrasada',{exact:true})).toHaveCount(1);
  await expect(panel.getByRole('link',{name:'Simular em um cenário'})).toHaveAttribute('href',`/finance/economic-impact.html?entidade=${ENT}&cenario=combined&clausula=${CLAUSE}`);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

// ARA-51/ARA-44: a medição boa é de antes da dívida nova. A fila diz isso, sem chamar de descumprimento.
test('Central: covenant dentro do limite, medido antes de uma dívida nova, entra na fila e diz qual dívida ficou de fora',async({page},info)=>{
  const CLAUSE='00000000-0000-4000-8000-0000000000c7',structure=debtStructure(),op=structure.structure.operations[0];
  op.began_on='2026-10-15';op.outstanding='2000000.00';op.balance_state='known';
  const item={obligation_id:CLAUSE,title:'Dívida líquida / EBITDA',legal_entity_id:null,contract_id:null,attention:'ok',overdue_periods:0,metric:'Dívida líquida / EBITDA',operator:'≤',threshold:'3',unit:'ratio',reach:{counts:'debt',currency:null,entities:null},
    last_measurement:{value:'2.1',period_end:'2026-09-30',within_limit:true,headroom:'0.9',waived_until:null},next:{due_on:'2027-03-03'}};
  structure.covenants={status:'available',counts:{not_measured:0},items:[item]};
  await setup(page,{structure});
  await open(page);
  const row=page.locator('[data-testid="center-item"][data-kind="covenant"]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Dívida nova depois da medição');
  await row.locator('.res-title').click();
  const panel=page.getByRole('dialog');
  await expect(panel).toContainText(new RegExp(`O índice medido ficou dentro do limite, com folga de 0,9x\\. A medição de 30/09/2026 não inclui 1 dívida que começou depois: ${op.operation}, R\\$\\s2\\.000\\.000,00\\.`));
  await expect(panel).not.toContainText('descumprimento');
  if(process.env.SHOTS)await panel.screenshot({path:`${process.env.SHOTS}/central-depois-${info.project.name}.png`});
  await expect(panel.getByRole('link',{name:'Simular em um cenário'})).toHaveAttribute('href',new RegExp(`clausula=${CLAUSE}`));
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

// ARA-58/ARA-51: cenário guardado não é pendência. Volta à fila quando os registros mudam, com a ida para refazer.
test('Central: solicitação com o prazo encerrado entra na fila com o passo da empresa; a que espera a instituição, não',async({page})=>{
  await setup(page,{structure:debtStructure()});
  const id=n=>`00000000-0000-4000-8000-0000000000c${n}`;
  const rfq=(n,title,more={})=>({id:id(n),title,product:'credit',status:'collecting',revision:1,owner_id:'u1',legal_entity_id:null,demand:{amount:5000000},response_deadline:'2026-01-03',invites:[{provider_id:id(8),status:'accepted'}],
    proposals:[{id:id(9),provider_id:id(8),provider_name:'Banco Alfa',version:1,rfq_revision:1,terms:{offered_amount:5000000,valid_until:'2026-01-11'}}],...more});
  const rfqs=[rfq(1,'Capital de giro sazonal'),rfq(2,'Linha nova',{response_deadline:'2099-01-01',proposals:[]}),rfq(3,'Capital para estoque',{status:'comparing'})];
  await page.route('**/api/finance/overview?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,organization:{id:ORG,kind:'BUYER',legal_name:'Empresa Teste Ltda'},providers:[],contracts:[],rfqs,tasks:[]})}));
  await open(page);
  const queue=page.getByTestId('center-item'),late=queue.filter({hasText:'Capital de giro sazonal'}),compare=queue.filter({hasText:'Capital para estoque'});
  await expect(late).toContainText('Prazo de resposta encerrado');
  await expect(late).toContainText('1 de 1 respondeu. A validade da proposta recebida venceu: confirme com a instituição ou peça nova versão antes de encerrar. Falta encerrar a coleta e avaliar.');
  await expect(late).toContainText(/R\$\s5\.000\.000,00/);
  await expect(late.getByRole('link',{name:/^Encerrar coleta/})).toHaveAttribute('href',`/finance/rfq.html?id=${id(1)}`);
  await expect(compare.getByRole('link',{name:/^Comparar/})).toHaveAttribute('href',`/finance/rfq.html?id=${id(3)}#comparacao`);
  await expect(queue.filter({hasText:'Linha nova'})).toHaveCount(0);
  await late.locator('.res-title').click();
  await expect(page.getByRole('dialog')).toContainText('Falta encerrar a coleta e avaliar.');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('Central: vários cenários com registros mudados são uma linha, que abre os guardados com o que mudou em cada um',async({page})=>{
  await setup(page,{structure:debtStructure()});
  const id=n=>`00000000-0000-4000-8000-0000000000b${n}`,titles=['Caixa com entrada em março','Dólar a R$ 6,20'];
  const investigations=titles.map((title,n)=>({id:id(n),title,objective_kind:'debt_service',state:'open',as_of:'2026-12-14',updated_at:'2026-12-14T10:00:00Z',progress:{group:'saved',title:'Cenário guardado',text:'x',tone:'neutral',mission:null}}));
  const changes=titles.map((_,n)=>({id:id(n),since:'2026-12-14T10:00:00.000Z',reopens:true,unread:[],operations:[{facility_id:OPERATION,name:'Capital de giro',lines:['Saldo de R$ 2.000.000,00 para R$ 1.800.000,00.']}],covenants:[]}));
  await page.route('**/api/finance/economic-investigations?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,objective_kinds:[],investigations})}));
  await page.route('**/api/finance/economic-scenarios/saved-changes?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,until:'2026-12-15T12:00:00Z',changes})}));
  await open(page);
  const queue=page.getByTestId('center-item'),item=queue.filter({hasText:'Cenários guardados'});
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('2 cenários foram calculados antes de os registros mudarem.');
  await expect(item.getByRole('link',{name:/^Ver cenários/})).toHaveAttribute('href',`/finance/economic-impact.html?entidade=${ENT}#guardados`);
  await expect(queue.filter({hasText:'Calcular de novo'})).toHaveCount(0);
  await item.getByRole('button',{name:'Cenários guardados'}).click();
  for(const title of titles)await expect(page.getByRole('dialog')).toContainText(`${title}: 1 operação mudou`);
});

test('Central: cenário guardado só entra na fila quando os registros mudaram, e leva ao cálculo',async({page},info)=>{
  await setup(page,{structure:debtStructure()});
  const id=n=>`00000000-0000-4000-8000-0000000000b${n}`;
  const row=(n,title,group)=>({id:id(n),title,objective_kind:'debt_service',state:'open',as_of:'2026-12-14',updated_at:'2026-12-14T10:00:00Z',progress:{group,title:group==='saved'?'Cenário guardado':'Falta o plano',text:'Calculado com corte em 14 de dez de 2026.',tone:'neutral',mission:null}});
  let investigations=[row(1,'Compromissos do trimestre','act')],changes=[],status=200,asked=0;
  await page.route('**/api/finance/economic-investigations?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,objective_kinds:[],investigations})}));
  await page.route('**/api/finance/economic-scenarios/saved-changes?*',route=>{asked+=1;return route.fulfill({status,contentType:'application/json',body:JSON.stringify(status===200?{ok:true,until:'2026-12-15T12:00:00Z',changes}:{ok:false,error:'Fonte indisponível. Tente novamente.'})});});
  const change=(n,operations=[])=>({id:id(n),since:'2026-12-14T10:00:00.000Z',reopens:true,unread:[],operations,covenants:[]});
  await open(page);
  const queue=page.getByTestId('center-item');
  await expect(queue.filter({hasText:'Compromissos do trimestre'})).toBeVisible();
  expect(asked).toBe(0);
  investigations=[row(2,'Caixa com entrada em março','saved'),row(3,'Dólar a R$ 6,20','saved')];
  changes=[change(2),change(3,[{facility_id:OPERATION,name:'Capital de giro',lines:['Saldo de R$ 2.000.000,00 para R$ 1.800.000,00.']}])];
  await page.reload();
  const item=queue.filter({hasText:'Dólar a R$ 6,20'});
  await expect(item).toContainText('Registros mudaram');
  await expect(item).toContainText('1 operação mudou desde este cenário. O resultado pode ou não mudar.');
  await expect(queue.filter({hasText:'Caixa com entrada em março'})).toHaveCount(0);
  await expect(item.getByRole('link',{name:'Calcular de novo: Dólar a R$ 6,20'})).toHaveAttribute('href',`/finance/economic-impact.html?entidade=${ENT}&reabrir=${id(3)}`);
  if(process.env.SHOTS)await item.screenshot({path:`${process.env.SHOTS}/central-cenario-${info.project.name}.png`});
  await item.getByRole('button',{name:'Dólar a R$ 6,20'}).click();
  const panel=page.getByRole('dialog');
  await expect(panel).toContainText('Capital de giro: Saldo de R$ 2.000.000,00 para R$ 1.800.000,00.');
  await expect(panel.getByRole('link',{name:'Investigação'})).toBeVisible();
  // Conferência que falhou é dita: não vira pendência nem silêncio.
  status=502;
  await page.reload();
  await expect(page.locator('#main')).toContainText('Não foi possível conferir se os registros mudaram desde os cenários guardados.');
  await expect(item).toHaveCount(0);
});

// ARA-51/ARA-58: vencimento final sem dizer se já existe algo no lugar parecia só mais uma parcela.
test('Central: operação que termina em 90 dias diz quanto vence, em que pé está a substituição e leva ao próximo passo',async({page},info)=>{
  const F='00000000-0000-4000-8000-0000000000d1',F2='00000000-0000-4000-8000-0000000000d2',C='00000000-0000-4000-8000-0000000000d3',R='00000000-0000-4000-8000-0000000000d4',structure=debtStructure();
  const ending=(over)=>({facility_id:F,operation:'Ponte IPCA',legal_entity_id:ENT,contract_id:C,currency:'BRL',maturity_on:'2027-01-15',days:32,outstanding:'4200000.00',balance_state:'known',used:null,last_principal:'4200000.00',limit:null,state:'none',request:null,...over});
  structure.endings={status:'available',items:[ending(),ending({facility_id:F2,operation:'Conta garantida',outstanding:null,balance_state:'missing',last_principal:null,limit:'500000.00',state:'request',request:{id:R,title:'Nova conta garantida',status:'collecting'}})]};
  await setup(page,{structure});
  await open(page);
  const item=page.locator(`[data-key="ending:${F}"]`),going=page.locator(`[data-key="ending:${F2}"]`),panel=page.getByRole('dialog');
  await expect(item).toContainText('Termina sem substituição registrada');
  await expect(item).toContainText(/O saldo inteiro, R\$\s4\.200\.000,00, vence em 15\/01\/2027\. Nenhuma renovação nem solicitação registrada a partir do contrato\./);
  await expect(item.getByRole('link',{name:'Preparar solicitação: Ponte IPCA'})).toHaveAttribute('href',`/finance/new-rfq.html?refinance=${F}`);
  await expect(going).toContainText('Substituição em andamento');
  await expect(going).toContainText(/sem saldo registrado\. O limite de R\$\s500\.000,00 acaba na mesma data\. A solicitação "Nova conta garantida", criada a partir do contrato, está em coleta de propostas\./);
  await expect(going.getByRole('link',{name:'Ver solicitação: Conta garantida'})).toHaveAttribute('href',`/finance/rfq.html?id=${R}`);
  if(process.env.SHOTS)await item.screenshot({path:`${process.env.SHOTS}/central-termina-${info.project.name}.png`});
  await item.locator('.res-title').click();
  await expect(panel.getByRole('link',{name:'Ver no plano de caixa'})).toHaveAttribute('href',`/finance/economic-impact.html?entidade=${ENT}&cenario=liquidity`);
  await expect(panel.getByRole('link',{name:'Ver contrato'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

// ARA-51/ARA-58: "Substituição em andamento" valia até para a solicitação em que nenhuma proposta recebida cabia antes do vencimento.
test('Central: propostas que só ficam prontas depois do vencimento deixam de contar como substituição em andamento',async({page},info)=>{
  const F='00000000-0000-4000-8000-0000000000d1',R='00000000-0000-4000-8000-0000000000d4',structure=debtStructure();
  const offers={received:2,reviewing:0,unknown:0,choice:null,late:[{provider:'Banco Meridian',days:45,available_on:'2027-01-29'},{provider:'Orbe',days:60,available_on:'2027-02-13'}]};
  const request={id:R,title:'Troca da ponte',status:'comparing',offers};
  structure.endings={status:'available',items:[{facility_id:F,operation:'Ponte IPCA',legal_entity_id:ENT,contract_id:null,currency:'BRL',maturity_on:'2027-01-15',days:32,outstanding:'4200000.00',balance_state:'known',used:null,last_principal:'4200000.00',limit:null,state:'request',request}]};
  await setup(page,{structure});
  await open(page);
  const item=page.locator(`[data-key="ending:${F}"]`);
  await expect(item).toContainText('Nenhuma proposta fica pronta antes do vencimento');
  await expect(item).toContainText('está em avaliação. 2 propostas recebidas, e nenhuma ficaria pronta antes do vencimento (escolhida hoje: Banco Meridian em 29/01/2027 e Orbe em 13/02/2027).');
  await expect(item).not.toContainText('Substituição em andamento');
  await expect(item.getByRole('link',{name:'Ver propostas: Ponte IPCA'})).toHaveAttribute('href',`/finance/rfq.html?id=${R}#comparacao`);
  if(process.env.SHOTS)await item.screenshot({path:`${process.env.SHOTS}/central-propostas-tarde-${info.project.name}.png`});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  // Uma delas a tempo: volta a contar como em andamento, e o passo é comparar.
  offers.late.pop();
  await page.reload();
  await expect(item).toContainText('Substituição em andamento');
  await expect(item).toContainText('2 propostas recebidas, 1 com contratação só depois do vencimento (escolhida hoje: Banco Meridian em 29/01/2027).');
});

// ARA-51/ARA-58: com a validade de toda proposta vencida, a Central ainda dizia "Substituição em andamento".
test('Central: proposta com a validade vencida deixa de contar como substituição em andamento',async({page},info)=>{
  const F='00000000-0000-4000-8000-0000000000d1',R='00000000-0000-4000-8000-0000000000d4',structure=debtStructure();
  const offers={received:2,reviewing:0,unknown:0,choice:null,late:[],expired:2,standing:0};
  structure.endings={status:'available',items:[{facility_id:F,operation:'Ponte IPCA',legal_entity_id:ENT,contract_id:null,currency:'BRL',maturity_on:'2027-01-15',days:32,outstanding:'4200000.00',balance_state:'known',used:null,last_principal:'4200000.00',limit:null,state:'request',request:{id:R,title:'Troca da ponte',status:'comparing',offers}}]};
  await setup(page,{structure});
  await open(page);
  const item=page.locator(`[data-key="ending:${F}"]`);
  await expect(item).toContainText('Validade das propostas venceu');
  await expect(item).toContainText('A validade das 2 propostas venceu: confirme com as instituições se as condições continuam valendo.');
  await expect(item).not.toContainText('Substituição em andamento');
  await expect(item.getByRole('link',{name:'Ver propostas: Ponte IPCA'})).toHaveAttribute('href',`/finance/rfq.html?id=${R}#comparacao`);
  if(process.env.SHOTS)await item.screenshot({path:`${process.env.SHOTS}/central-propostas-vencidas-${info.project.name}.png`});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  // Uma delas ainda vale: volta a contar como em andamento, e a outra continua dita.
  Object.assign(offers,{expired:1,standing:1});
  await page.reload();
  await expect(item).toContainText('Substituição em andamento');
  await expect(item).toContainText('A validade de 1 das 2 propostas venceu: confirme com a instituição se as condições continuam valendo.');
});

// ARA-58: a mesma dívida registrada duas vezes dobrava o total no topo da Central sem que a fila dissesse.
test('Central: dívida que parece registrada duas vezes diz quanto conta em dobro e leva à comparação',async({page})=>{
  const TWIN='00000000-0000-4000-8000-0000000000d9',structure=debtStructure();
  structure.structure.operations.push({...structure.structure.operations[0],facility_id:TWIN});
  structure.structure.coverage=[{id:'contract',label:'Contrato vinculado',covered:1,total:3,missing_total:1,missing:[{facility_id:TWIN,operation:'Capital de giro Alfa',reason:'sem contrato vinculado'}]}];
  structure.structure.repeated=[{facility_id:TWIN,first:{facility_id:OPERATION,operation:'Capital de giro Alfa'}}];
  await setup(page,{structure});
  await open(page);
  const item=page.locator(`[data-key="repeated:${TWIN}"]`);
  await expect(item).toContainText('Parece repetida');
  await expect(item).toContainText(/Se for a mesma dívida, R\$\s9\.000\.000,00 contam duas vezes no total\./);
  await expect(item.getByRole('link',{name:'Comparar registros: Capital de giro Alfa'})).toHaveAttribute('href',`/finance/portfolio.html?acao=comparar-operacao&de=central#facility-${TWIN}`);
  await expect(page.locator(`[data-key="data:${TWIN}"]`)).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

// ARA-51/ARA-58: a substituta começava e a antiga seguia somando na dívida, sem que nenhuma tela pedisse a confirmação.
test('Central: dívida já substituída ou vencida que continua ativa pede a quitação e leva ao formulário',async({page},info)=>{
  const F='00000000-0000-4000-8000-0000000000d1',F2='00000000-0000-4000-8000-0000000000d2',N='00000000-0000-4000-8000-0000000000d5',structure=debtStructure();
  const row=(over)=>({facility_id:F,operation:'Ponte IPCA',legal_entity_id:ENT,contract_id:null,currency:'BRL',reason:'replaced',since:'2026-12-10',matured:false,maturity_on:'2027-01-15',successor:{facility_id:N,operation:'Empréstimo prefixado',starts_on:'2026-12-10'},shared:false,request:null,outstanding:'4200000.00',balance_as_of:'2026-12-01',balance_state:'known',...over});
  structure.leftovers={status:'available',items:[row({facility_id:F2,operation:'Giro antigo',reason:'matured',since:'2026-11-30',matured:true,maturity_on:'2026-11-30',successor:null,outstanding:null,balance_as_of:null,balance_state:'missing'}),row()]};
  await setup(page,{structure});
  await open(page);
  const item=page.locator(`[data-key="leftover:${F}"]`),late=page.locator(`[data-key="leftover:${F2}"]`),panel=page.getByRole('dialog');
  await expect(item).toContainText('Substituída e ainda ativa');
  await expect(item).toContainText(/Empréstimo prefixado começou em 10\/12\/2026 no lugar dela, e esta operação continua ativa, com R\$\s4\.200\.000,00 de saldo em 01\/12\/2026\. Se foi quitada, registre a quitação; se foi só em parte, registre o saldo que ficou\./);
  await expect(item.getByRole('link',{name:'Registrar quitação: Ponte IPCA'})).toHaveAttribute('href',`/finance/portfolio.html?acao=encerrar-operacao&de=central#facility-${F}`);
  await expect(late).toContainText('Vencida e ainda ativa');
  await expect(late).toContainText('O vencimento final passou em 30/11/2026 e a operação continua ativa, sem saldo registrado.');
  if(process.env.SHOTS)await item.screenshot({path:`${process.env.SHOTS}/central-substituida-${info.project.name}.png`});
  await item.locator('.res-title').click();
  await expect(panel).toContainText('Até lá, ela continua somando na dívida, no calendário e nos cenários.');
  await expect(panel.getByRole('link',{name:'Registrar o saldo que ficou'})).toHaveAttribute('href',`/finance/portfolio.html?acao=registrar-saldo&de=central#facility-${F}`);
  await expect(panel.getByRole('link',{name:'Ver a substituta'})).toHaveAttribute('href',`/finance/portfolio.html#facility-${N}`);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('Central: sem ler as operações que terminam, diz que não leu',async({page})=>{
  const structure=debtStructure();
  structure.endings={status:'unavailable'};
  structure.leftovers={status:'unavailable'};
  await setup(page,{structure});
  await open(page);
  await expect(page.getByText('Não foi possível ler quais operações terminam em 90 dias. Isso não indica que nenhuma termine.')).toBeVisible();
  await expect(page.getByText('Não foi possível verificar se há dívida vencida ou já substituída que continua ativa.')).toBeVisible();
});
