import {test,expect} from '@playwright/test';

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

async function setup(page,{available=true,reply=answer,askStatus=200,interrupted=false}={}){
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
    if(path==='economic-agent/briefing')data=briefing;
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

test('modelo indisponível: aviso real, sem resposta inventada',async({page})=>{
  await setup(page,{available:false,askStatus:503});
  await open(page);
  await expect(page.locator('#main').getByText(/Nenhum modelo de IA está habilitado/).first()).toBeVisible();
  await expect(page.getByRole('button',{name:'Perguntar'})).toBeDisabled();
  await expect(page.locator('#main').getByText('Decisões pendentes')).toBeVisible();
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
