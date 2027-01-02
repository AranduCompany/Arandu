import {test,expect} from '@playwright/test';
import {presentCovenantPage,presentCovenantDetail} from '../../lib/finance/covenant-presenter.mjs';
import {covenantBoard} from '../../lib/finance/covenant-board.mjs';
import {covenantRoom} from '../../lib/finance/covenant-room.mjs';
const ID='00000000-0000-4000-8000-000000000001';
const p={id:ID,obligation_id:ID,contract_id:ID,organization_id:ID,title:'Covenant teste',kind:'financial_covenant',source_clause:'Cláusula 10.2',period_start:'2026-09-01',period_end:'2026-09-30',due_on:'2026-10-05',facts:{status:'awaiting_data',has_data:false,metric:'Alavancagem',operator:'le',threshold:3,unit:'ratio',measured_value:null,factual_result:null,observed_at:'2026-10-05',formula:'valor <= limiar contratual'}};
async function setup(page,role='admin',{rows=[p],waivers=[],entities=[],contracts=[],people=[],onOpen=null}={}){
 await page.route('**/api/finance/**',async route=>{const path=new URL(route.request().url()).pathname.replace('/api/finance/','');let data={rows:[]};if(path==='covenants/open')onOpen?.(route.request().postDataJSON());if(path==='organizations')data={rows:[{id:ID,kind:'BUYER',legal_name:'Teste'}]};if(path==='overview')data={organization:{id:ID,kind:'BUYER',legal_name:'Teste'},providers:[],contracts,rfqs:[],tasks:[]};if(path==='members')data={rows:[{user_id:'u1',role}],viewer_id:'u1'};if(path==='entities')data={rows:entities,scope:'group',can_admin:role==='admin'};if(path==='covenants'){const {forms,empty}=presentCovenantPage({rows:[],contracts,members:people,next:null});const q=new URL(route.request().url()).searchParams;data=q.get('format')==='board'?{...covenantBoard({rows:rows.filter(r=>(!q.get('legal_entity_id')||!r.legal_entity_id||[q.get('legal_entity_id'),entities.find(e=>e.id===q.get('legal_entity_id'))?.parent_id].includes(r.legal_entity_id))&&(!q.get('provider_id')||r.provider_id===q.get('provider_id'))),waivers,today:'2026-10-10'}),forms,empty}:presentCovenantPage({rows:[p],contracts:[],members:[],next:null});}if(path==='covenants/detail')data=new URL(route.request().url()).searchParams.get('format')==='records'?{record:p,measurements:[],evidence:[],reviews:[],waivers:[]}:presentCovenantDetail({period:p,measurements:[],evidence:[],reviews:[],waivers:[]});await route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,...data})});});
}
test('dados ausentes não oferecem conclusão de conformidade',async({page})=>{await setup(page);await page.goto(`/finance/covenants.html?id=${ID}`);const d=page.getByRole('dialog');await expect(d.getByText('Aguardando dados',{exact:true})).toBeVisible();await expect(d.getByText('Sem medição registrada neste período. Falta de dado não é conformidade.')).toBeVisible();await expect(d.getByTestId('record-measure')).toContainText('Sem medição');await d.getByRole('button',{name:'Mais ações do covenant'}).click();await page.getByRole('menuitem',{name:'Revisar período'}).click();const options=await page.getByRole('dialog').last().getByLabel('Conclusão').locator('option').allTextContents();expect(options.some(x=>/^Conforme/.test(x))).toBe(false);});
test('viewer lê cláusula e período sem ações de revisão',async({page})=>{await setup(page,'viewer');await page.goto(`/finance/covenants.html?id=${ID}`);await expect(page.getByRole('dialog').getByText('Cláusula 10.2')).toBeVisible();await expect(page.getByRole('button',{name:'Revisar período'})).toHaveCount(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);});

// Uma linha por cláusula: medido contra o limite, prazo e próximo passo.
const uid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const row=(clause,n,due,title,facts={})=>({...p,id:uid(n),obligation_id:uid(clause),title,period_end:due,due_on:due,facts:{...p.facts,...facts}});
const value=(v,within,status='compliant',more={})=>({status,has_data:true,measured_value:v,factual_result:within,review_id:status==='under_review'?null:ID,...more});
const CLAUSES=[...['2025-12-05','2026-03-05','2026-06-05'].map((due,i)=>row(1,10+i,due,'Dívida líquida / EBITDA',value(['2.7','2.4','2.1'][i],true))),row(1,13,'2026-10-05','Dívida líquida / EBITDA',{grace_until:'2026-10-15'}),
 row(2,20,'2026-09-30','Cobertura de juros',value('1.8',false,'waived',{operator:'ge',threshold:2,waiver_until:'2027-01-17'})),row(3,30,'2026-10-20','Balanço auditado',{status:'due_soon',metric:null,operator:null,threshold:null,unit:null}),row(4,40,'2026-06-30','Liquidez corrente',value('1.5',true,'compliant',{operator:'ge',threshold:1}))];
test('lista por cláusula: atrasados primeiro, folga e passo em texto, e o passo abre o período certo',async({page})=>{await setup(page,'admin',{rows:CLAUSES});await page.goto('/finance/covenants.html');
 const rows=page.getByTestId('covenant-row');await expect(rows).toHaveCount(4);
 await expect(rows.nth(0)).toContainText('Dívida líquida / EBITDA');await expect(rows.nth(0)).toContainText('2,1xlimite ≤ 3xfolga de 0,9x');await expect(rows.nth(0)).toContainText('Vencido');
 await expect(rows.nth(0).getByRole('img')).toHaveAttribute('aria-label',/^Últimas 3 medições: 2,7x em 05 de dez de 2025; 2,4x em .*; 2,1x em 05 de jun de 2026$/);
 await expect(page.getByRole('region',{name:'Em acompanhamento'})).toContainText('0,2x fora do limite');await expect(page.getByRole('region',{name:'Em acompanhamento'})).toContainText('Exceção até 17 de jan de 2027');
 await expect(page.locator('.cov-summary')).toHaveText('1 prazo vencido · 1 medição fora do limite');
 await page.getByRole('button',{name:/^Pedem ação/}).click();await expect(rows).toHaveCount(2);
 await rows.nth(0).getByRole('button',{name:'Registrar medição: Dívida líquida / EBITDA'}).click();await expect(page.locator('dialog.drawer-record')).toBeVisible();await expect(page).toHaveURL(new RegExp(`painel=covenant:${uid(13)}$`));
 expect(await page.locator('main').innerText()).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|\d{4}-\d{2}-\d{2}|undefined|null/);expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);});
test('no celular estreito os filtros rolam dentro da faixa e a página não alarga',async({page})=>{await page.setViewportSize({width:360,height:780});await setup(page,'admin',{rows:CLAUSES});await page.goto('/finance/covenants.html');await expect(page.getByTestId('covenant-row')).toHaveCount(4);
 // No celular o innerWidth cresce junto com o conteúdo; clientWidth não, e por isso enxerga o estouro.
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);});
test('quem só lê não recebe o verbo da ação; pedido de exceção não lido é dito; sem cláusula, o vazio explica',async({page})=>{await setup(page,'viewer',{rows:CLAUSES,waivers:null});await page.goto('/finance/covenants.html');
 await expect(page.getByRole('button',{name:'Ver período: Dívida líquida / EBITDA'})).toBeVisible();await expect(page.getByRole('button',{name:/Registrar|Revisar/})).toHaveCount(0);await expect(page.getByText('Os pedidos de exceção não puderam ser lidos agora.')).toBeVisible();
 await page.unrouteAll({behavior:'ignoreErrors'});await setup(page,'admin',{rows:[]});await page.reload();await expect(page.getByText('Nenhuma cláusula registrada')).toBeVisible();});
// Escolher uma empresa não pode esconder a cláusula do grupo: ela pesa sobre todas.
test('filtro por empresa traz as cláusulas do grupo e diz quantas; filtro vazio não convida a registrar a primeira',async({page})=>{const FOODS=uid(901),LOG=uid(902),of=(id,name)=>({id,kind:'legal_entity',parent_id:null,legal_name:name,short_name:null,status:'active',currency:'BRL'});
 const [group,own,other]=[CLAUSES[3],{...row(5,50,'2026-10-20','Seguro da planta'),legal_entity_id:FOODS},{...row(6,60,'2026-10-20','Frota segurada'),legal_entity_id:LOG}];
 await setup(page,'admin',{rows:[group,own,other],entities:[of(FOODS,'Vitta Foods S.A.'),of(LOG,'Vitta Logística S.A.')]});await page.goto('/finance/covenants.html');
 const rows=page.getByTestId('covenant-row');await expect(rows).toHaveCount(3);await expect(page.getByText(/^Inclui/)).toHaveCount(0);
 await page.getByLabel('Entidade').selectOption(FOODS);await expect(rows).toHaveCount(2);await expect(page.locator('.cov-card')).toContainText('Dívida líquida / EBITDA');await expect(page.locator('.cov-card')).not.toContainText('Frota segurada');
 await expect(page.getByText('Inclui 1 cláusula registrada no nível do grupo, sem uma empresa específica.')).toBeVisible();
 await page.unrouteAll({behavior:'ignoreErrors'});await setup(page,'admin',{rows:[other],entities:[of(FOODS,'Vitta Foods S.A.'),of(LOG,'Vitta Logística S.A.')]});await page.reload();
 await expect(page.getByText('Nenhuma cláusula neste filtro')).toBeVisible();await expect(page.getByText('Nenhuma cláusula registrada')).toHaveCount(0);});
test('unidade no filtro: a lista diz quais cláusulas são da empresa dela, e na empresa esse aviso não aparece',async({page})=>{const LOG=uid(902),CAMP=uid(903),of=(id,name,parent_id=null)=>({id,kind:parent_id?'business_unit':'legal_entity',parent_id,legal_name:name,short_name:null,status:'active',currency:'BRL'});
 const [group,own,company]=[CLAUSES[3],{...row(5,50,'2026-10-20','Seguro da filial'),legal_entity_id:CAMP},{...row(6,60,'2026-10-20','Frota segurada'),legal_entity_id:LOG}];
 await setup(page,'admin',{rows:[group,own,company],entities:[of(LOG,'Vitta Logística'),of(CAMP,'Campinas',LOG)]});await page.goto(`/finance/covenants.html?entidade=${CAMP}`);
 const rows=page.getByTestId('covenant-row');await expect(rows).toHaveCount(3);
 await expect(page.getByText('Inclui 1 cláusula registrada no nível do grupo, sem uma empresa específica. Inclui 1 cláusula de Vitta Logística, a empresa desta unidade.')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
 await page.getByLabel('Entidade').selectOption(LOG);await expect(page.getByText(/a empresa desta unidade/)).toHaveCount(0);});
test('empresa que vem do link já entra no filtro, e trocar o filtro não a traz de volta ao recarregar',async({page})=>{const FOODS=uid(901),LOG=uid(902),of=(id,name)=>({id,kind:'legal_entity',parent_id:null,legal_name:name,short_name:null,status:'active',currency:'BRL'});
 const [own,other]=[{...row(5,50,'2026-10-20','Seguro da planta'),legal_entity_id:FOODS},{...row(6,60,'2026-10-20','Frota segurada'),legal_entity_id:LOG}];
 await setup(page,'admin',{rows:[own,other],entities:[of(FOODS,'Vitta Foods S.A.'),of(LOG,'Vitta Logística S.A.')]});await page.goto(`/finance/covenants.html?entidade=${LOG}`);
 const rows=page.getByTestId('covenant-row');await expect(page.getByLabel('Entidade')).toHaveValue(LOG);await expect(rows).toHaveCount(1);await expect(rows).toContainText('Frota segurada');
 await page.getByLabel('Entidade').selectOption('');await expect(rows).toHaveCount(2);await page.reload();await expect(page.getByLabel('Entidade')).toHaveValue('');await expect(rows).toHaveCount(2);});
test('empresa em foco vale em Covenants sem escolher de novo; link de contrato não é estreitado por ela',async({page})=>{const FOODS=uid(901),LOG=uid(902),of=(id,name)=>({id,kind:'legal_entity',parent_id:null,legal_name:name,short_name:null,status:'active',currency:'BRL'});
 const [group,own,other]=[CLAUSES[3],{...row(5,50,'2026-10-20','Seguro da planta'),legal_entity_id:FOODS},{...row(6,60,'2026-10-20','Frota segurada'),legal_entity_id:LOG}];
 await setup(page,'admin',{rows:[group,own,other],entities:[of(FOODS,'Vitta Foods S.A.'),of(LOG,'Vitta Logística S.A.')]});await page.goto('/finance/covenants.html');
 await page.evaluate((id)=>sessionStorage.setItem('arandu-finance-entity',id),LOG);await page.reload();
 const rows=page.getByTestId('covenant-row'),entity=page.getByLabel('Entidade');await expect(entity).toHaveValue(LOG);await expect(rows).toHaveCount(2);await expect(page.locator('.cov-card')).not.toContainText('Seguro da planta');
 await expect(page.getByText('Inclui 1 cláusula registrada no nível do grupo, sem uma empresa específica.')).toBeVisible();
 await page.goto(`/finance/covenants.html?contract_id=${ID}`);await expect(entity).toHaveValue('');
 // Escolher aqui vale nas outras telas.
 await page.goto('/finance/covenants.html');await entity.selectOption('');await expect(rows).toHaveCount(3);expect(await page.evaluate(()=>sessionStorage.getItem('arandu-finance-entity'))).toBeNull();});
// Uma cláusula financeira inteira, menos o contrato.
async function fillCovenant(form){await form.getByLabel('O que a cláusula mede').selectOption('net_debt');await form.getByLabel('O contrato pede').selectOption('le');await form.locator('[name=threshold]').fill('3,5');
 await form.getByLabel('O que a cláusula diz').fill('Dívida líquida sobre EBITDA de até 3,5 vezes.');await form.getByLabel('Onde está no contrato').fill('Cláusula 9.1');
 await form.getByLabel('De quanto em quanto tempo').selectOption('quarterly');await form.getByLabel('Início do primeiro período').fill('2026-10-01');await form.getByLabel('Primeiro prazo de entrega').fill('2027-02-15');}
// O registro herda a empresa do contrato: dois contratos parecidos em empresas diferentes não podem se confundir.
test('contratos separados por empresa ao registrar, e a tela diz onde a cláusula fica antes de gravar',async({page})=>{const LOG=uid(902),CAMP=uid(903),of=(id,name,parent=null)=>({id,kind:parent?'business_unit':'legal_entity',parent_id:parent,legal_name:name,short_name:null,status:'active'});
 const contract=(n,title,entity)=>({id:uid(n),title,provider_name:'Banco Aurora',product:'credit',status:'active',legal_entity_id:entity});let sent=null;
 const contracts=[contract(701,'Fiança — centro de distribuição Campinas',null),contract(702,'Campinas — financiamento em dólar',CAMP),contract(703,'Capital de giro',LOG),contract(704,'De empresa fora do acesso',uid(999))];
 await setup(page,'admin',{rows:[],entities:[of(LOG,'Vitta Logística'),of(CAMP,'Unidade Campinas',LOG)],contracts,onOpen:body=>{sent=body;}});await page.goto(`/finance/covenants.html?contrato=${uid(702)}`);
 await page.getByRole('button',{name:'Registrar a primeira cláusula'}).click();const form=page.getByRole('dialog'),select=form.getByRole('combobox',{name:'Contrato',exact:true});
 // Vindo do contrato, ele já está escolhido e a linha já diz a empresa.
 await expect(select).toHaveValue(uid(702));await expect(form.getByText('O registro fica em Vitta Logística › Unidade Campinas, a empresa do contrato.')).toBeVisible();
 expect(await select.locator('optgroup').evaluateAll(groups=>groups.map(g=>[g.label,[...g.children].map(o=>o.text)]))).toEqual([['Vitta Logística',['Capital de giro · Banco Aurora']],['Vitta Logística › Unidade Campinas',['Campinas — financiamento em dólar · Banco Aurora']],['Nível de grupo',['Fiança — centro de distribuição Campinas · Banco Aurora']]]);
 await select.selectOption(uid(701));await expect(select).toHaveAccessibleDescription(/O registro fica no nível do grupo, como o contrato\./);
 // Contrato de empresa que a pessoa não lê continua na lista, sem empresa inventada.
 await select.selectOption(uid(704));await expect(form.getByText(/^O registro fica/)).toHaveCount(0);
 await select.selectOption(uid(703));await expect(form.getByText('O registro fica em Vitta Logística, a empresa do contrato.')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
 await fillCovenant(form);await form.getByRole('button',{name:'Registrar',exact:true}).click();await expect.poll(()=>sent?.contract_id).toBe(uid(703));});
test('sem empresas cadastradas, a escolha do contrato fica como antes',async({page})=>{await setup(page,'admin',{rows:[],contracts:[{id:uid(701),title:'Capital de giro',provider_name:'Banco Aurora',product:'credit',status:'active',legal_entity_id:null}]});
 await page.goto('/finance/covenants.html');await page.getByRole('button',{name:'Registrar a primeira cláusula'}).click();const select=page.getByRole('dialog').getByRole('combobox',{name:'Contrato',exact:true});
 await expect(select.locator('option')).toHaveText(['Selecione o contrato','Capital de giro · Banco Aurora']);await expect(select.locator('optgroup')).toHaveCount(0);await select.selectOption(uid(701));await expect(page.getByText(/^O registro fica/)).toHaveCount(0);});
// Empresa nova registrando a primeira cláusula (ARA-34): só o que o tipo pede, em palavras, e o erro no campo certo.
const CREDIT={id:uid(701),title:'Capital de giro',provider_name:'Banco Aurora',product:'credit',status:'active',legal_entity_id:null};
test('primeira cláusula: um só contrato já vem escolhido, o fim do período é calculado e o que o banco recusaria é dito no campo',async({page})=>{let sent=null;
 await setup(page,'admin',{rows:[],contracts:[CREDIT],people:[{user_id:'u1',role:'admin',display_name:'Ana Prado'},{user_id:'u2',role:'analyst',display_name:'Rui Sá'}],onOpen:body=>{sent=body;}});await page.goto('/finance/covenants.html?acao=registrar-clausula');
 const form=page.getByRole('dialog',{name:'Registrar cláusula do contrato'});await expect(form).toBeVisible();await expect(page).toHaveURL(/covenants\.html$/);
 await expect(form.getByRole('combobox',{name:'Contrato',exact:true})).toHaveValue(uid(701));
 // Quem registra aparece uma vez só, e nada de medida aparece antes de escolher qual.
 await expect(form.getByLabel('Responsável').locator('option')).toHaveText(['Eu','Rui Sá']);await expect(form.getByLabel('O contrato pede')).toBeHidden();await expect(form.getByLabel('Fim do primeiro período')).toBeVisible();
 await fillCovenant(form);await expect(form.getByLabel('Título')).toHaveValue('Dívida líquida / EBITDA');await expect(form.getByLabel('Fim do primeiro período')).toBeHidden();
 await expect(form.getByTestId('clause-period')).toHaveText('O primeiro período vai até 31 de dez de 2026, e os próximos seguem sem intervalo, de três em três meses.');
 await expect(form.getByTestId('clause-use')).toHaveText(/^Os cenários sabem ler esta cláusula/);await form.getByLabel('O contrato pede').selectOption('ge');await expect(form.getByTestId('clause-use')).toHaveText(/^Esta medida é acompanhada/);await form.getByLabel('O contrato pede').selectOption('le');
 await form.getByLabel('O que a cláusula diz').fill('Dívida líquida / EBITDA < 3,5');await form.getByRole('button',{name:'Registrar',exact:true}).click();
 await expect(form.getByLabel('O que a cláusula diz')).toBeFocused();await expect(form.getByText(/^Troque os sinais de maior e menor por palavras/)).toBeVisible();expect(sent).toBeNull();
 await form.getByLabel('O que a cláusula diz').fill('Até 3,5 vezes.');await expect(form.getByText(/^Troque os sinais/)).toBeHidden();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
 await form.getByRole('button',{name:'Registrar',exact:true}).click();await expect.poll(()=>sent).toEqual({organization_id:ID,contract_id:uid(701),kind:'financial_covenant',metric:'Dívida líquida / EBITDA',unit:'ratio',operator:'le',threshold:3.5,title:'Dívida líquida / EBITDA',source_clause:'Até 3,5 vezes.',source_reference:'Cláusula 9.1',
  frequency:'quarterly',first_period_start:'2026-10-01',first_period_end:'2026-12-31',first_due_on:'2027-02-15',grace_days:0,due_soon_days:30});await expect(form).toHaveCount(0);});
test('outra medida em dinheiro pede moeda e lê o valor como a pessoa escreve; entrega de documento não pede nem envia medida',async({page})=>{let sent=null;
 await setup(page,'admin',{rows:[],contracts:[CREDIT],onOpen:body=>{sent=body;}});await page.goto('/finance/covenants.html');await page.getByRole('button',{name:'Registrar a primeira cláusula'}).click();const form=page.getByRole('dialog');
 await form.getByLabel('O que a cláusula mede').selectOption('other');await form.getByLabel('Medida, com as palavras do contrato').fill('Caixa mínimo');await expect(form.getByLabel('Título')).toHaveValue('Caixa mínimo');await expect(form.getByLabel('Moeda')).toBeHidden();
 await form.getByLabel('Unidade da medida').selectOption('amount');await form.getByLabel('Moeda').selectOption('BRL');await form.getByLabel('O contrato pede').selectOption('ge');await form.locator('[name=threshold_amount]').fill('5.000.000');await expect(form.locator('[name=threshold]')).toBeHidden();
 // Em quantidade o ponto também é milhar, e o campo mostra como leu; em vezes, é decimal.
 await form.getByLabel('Unidade da medida').selectOption('count');await expect(form.locator('[name=threshold_amount]')).toBeVisible();await expect(form.getByText('= 5.000.000,00')).toBeVisible();await expect(form.getByLabel('Moeda')).toBeHidden();await form.getByLabel('Unidade da medida').selectOption('ratio');await expect(form.locator('[name=threshold_amount]')).toBeHidden();await form.getByLabel('Unidade da medida').selectOption('amount');
 await form.getByLabel('Título').fill('Caixa mínimo de segurança');await form.getByLabel('O que a cláusula diz').fill('Manter ao menos cinco milhões.');await form.getByLabel('Onde está no contrato').fill('Cláusula 4');await form.getByLabel('De quanto em quanto tempo').selectOption('monthly');
 await form.getByLabel('Início do primeiro período').fill('2026-10-01');await form.getByLabel('Primeiro prazo de entrega').fill('2026-10-20');await form.getByRole('button',{name:'Registrar',exact:true}).click();
 await expect(form.getByText('O prazo de entrega não pode ser antes do fim do período, em 31/10/2026.')).toBeVisible();expect(sent).toBeNull();await form.getByLabel('Primeiro prazo de entrega').fill('2026-11-10');
 await form.getByRole('button',{name:'Registrar',exact:true}).click();await expect.poll(()=>sent).toMatchObject({metric:'Caixa mínimo',unit:'amount',currency:'BRL',operator:'ge',threshold:5000000,title:'Caixa mínimo de segurança',first_period_end:'2026-10-31'});await expect(form).toHaveCount(0);
 sent=null;await page.getByRole('button',{name:'Registrar a primeira cláusula'}).click();await fillCovenant(form);await form.getByLabel('Tipo').selectOption('document_delivery');await expect(form.getByText('Um documento que a empresa precisa entregar.')).toBeVisible();
 await expect(form.getByLabel('O que a cláusula mede')).toBeHidden();await expect(form.getByLabel('Título')).toHaveValue('');await form.getByLabel('Título').fill('Balanço auditado');await form.getByRole('button',{name:'Registrar',exact:true}).click();
 await expect.poll(()=>sent?.kind).toBe('document_delivery');expect(Object.keys(sent).filter(key=>['metric','unit','currency','operator','threshold','measure'].includes(key))).toEqual([]);});
test('sem contrato vigente o vazio leva ao contrato; quem só lê não recebe o convite; a única empresa em foco não vira filtro vazio',async({page})=>{const LOG=uid(902);
 await setup(page,'admin',{rows:[]});await page.goto('/finance/covenants.html');await expect(page.getByText('ainda não há contrato vigente registrado aqui.')).toBeVisible();await expect(page.locator('main').getByRole('link',{name:'Registrar contrato'})).toHaveAttribute('href','/finance/contracts.html?acao=registrar-contrato');await expect(page.getByRole('button',{name:/Registrar/})).toHaveCount(0);
 await page.unrouteAll({behavior:'ignoreErrors'});await setup(page,'viewer',{rows:[],contracts:[CREDIT]});await page.reload();await expect(page.getByText('Nenhuma cláusula registrada')).toBeVisible();await expect(page.getByText(/^Quem administra a organização ou responde pelo financeiro/)).toBeVisible();await expect(page.getByRole('button',{name:/Registrar/})).toHaveCount(0);
 await page.unrouteAll({behavior:'ignoreErrors'});await setup(page,'admin',{rows:[],contracts:[CREDIT],entities:[{id:LOG,kind:'legal_entity',parent_id:null,legal_name:'Serra Azul',short_name:null,status:'active',currency:'BRL'}]});await page.goto(`/finance/covenants.html?entidade=${LOG}`);
 await expect(page.getByLabel('Entidade')).toHaveValue(LOG);await expect(page.getByRole('button',{name:'Registrar a primeira cláusula'})).toBeVisible();});
// A dívida que o índice pede já está na carteira: a pessoa não deveria somar de novo à mão (ARA-51).
const LEVERAGE=row(1,13,'2026-10-05','Dívida líquida / EBITDA',{metric:'Dívida líquida / EBITDA'});
const DEBT={on:'2026-10-05',scope:'group',status:'complete',movements_read:true,group_level:0,guarantees:[],missing:[],oldest:'2026-09-30',newest:'2026-10-05',currencies:[{currency:'BRL',total:'33410000.50',operations:2},{currency:'USD',total:'1275000.00',operations:1}],
 operations:[[71,'Capital de giro','BRL','33000000.50'],[72,'Ponte','BRL','410000.00'],[73,'Financiamento em dólar','USD','1275000.00']].map(([n,operation,currency,amount])=>({facility_id:uid(n),operation,legal_entity_id:uid(n),currency,amount,balance_as_of:'2026-10-05'}))};
async function measuring(page,registry,clause=LEVERAGE){await setup(page,'analyst',{rows:[clause]});const asked=[];
 await page.route('**/api/finance/covenants/detail?**',route=>{const read={period:clause,measurements:[],evidence:[],reviews:[],waivers:[]};return route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,...(new URL(route.request().url()).searchParams.get('format')==='records'?{...read,record:clause}:presentCovenantDetail(read))})});});
 await page.route('**/api/finance/covenants/room',route=>{const {ebitda,other}=route.request().postDataJSON();return route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,room:covenantRoom({facts:clause.facts,title:clause.title,ebitda,other})})});});
 await page.route('**/api/finance/registered-debt?**',route=>{asked.push(Object.fromEntries(new URL(route.request().url()).searchParams));return registry?route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,registry})}):route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({ok:false,error:'Fonte indisponível'})});});
 await page.goto(`/finance/covenants.html?painel=covenant:${clause.id}`);const d=page.locator('dialog.drawer-record');await expect(d.getByTestId('registered-debt')).toBeVisible();return{d,asked,box:d.getByTestId('registered-debt')};}
test('medir com a dívida da carteira: soma do fim do período, dólar e caixa informados, e a origem segue até a medição',async({page})=>{const{d,asked,box}=await measuring(page,DEBT);
 expect(asked).toEqual([]);await box.getByRole('button',{name:'Ver a dívida registrada em 05 de out de 2026'}).click();
 await expect(box).toContainText(/R\$\s33\.410\.000,50 em 2 operações e US\$\s1\.275\.000,00 em 1 operação na carteira\. Saldos de 30\/09\/2026 a 05\/10\/2026\./);expect(asked).toEqual([{organization_id:ID,on:'2026-10-05'}]);
 await expect(box).toContainText('Empréstimo entre elas não é descontado.');await expect(d.getByLabel('Dívida líquida (R$)')).toHaveValue('');
 const use=box.getByRole('button',{name:'Usar a dívida menos o caixa'});await use.click();await expect(box.getByRole('alert')).toHaveText('Informe quantos reais valia um dólar nessa data.');
 await box.getByLabel(/^Dólar em/).fill('5,3333');await use.click();await expect(box.getByRole('alert')).toHaveText('Informe o caixa em reais. Use zero se não houver.');
 await box.getByLabel(/^Caixa a descontar/).fill('3.500.000,00');await use.click();
 await expect(d.getByLabel('Dívida líquida (R$)')).toHaveValue('36.709.958,00');await expect(d.getByLabel('EBITDA (R$)',{exact:true})).toBeFocused();await expect(box).toContainText('Valor levado ao campo');await expect(box.getByRole('button',{name:'Rever os saldos'})).toBeVisible();
 await d.getByLabel('EBITDA (R$)',{exact:true}).fill('14.200.000,00');await d.getByRole('button',{name:'Calcular'}).click();await expect(d).toContainText('Índice de 2,5852x atende a cláusula');
 await d.getByRole('button',{name:'Usar como medição'}).click();const form=page.locator('dialog[open]').last();await expect(form.getByLabel(/^Valor medido/)).toHaveValue('2,5852');
 await expect(form.getByLabel(/^Origem e método/)).toHaveValue(/^EBITDA de R\$\s14\.200\.000,00, informado na simulação do período\. Dívida líquida de R\$\s36\.709\.958,00: R\$\s40\.209\.958,00 de saldos registrados na carteira em 3 operações até 05 de out de 2026, com o dólar a R\$ 5,3333, menos R\$\s3\.500\.000,00 de caixa informado\.$/);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);});
test('dívida que parece registrada duas vezes: a medição avisa antes de usar a soma, e a dúvida segue na origem',async({page})=>{
 const twin={...DEBT.operations[1],facility_id:uid(74),repeats:{facility_id:uid(72),operation:'Ponte'}};
 const{d,box}=await measuring(page,{...DEBT,currencies:[{currency:'BRL',total:'33820000.50',operations:3}],operations:[DEBT.operations[0],DEBT.operations[1],twin]});await box.getByRole('button').click();
 const note=box.getByTestId('registered-debt-repeated');await expect(note).toHaveText(/^Ponte parece registrada duas vezes\. Se for a mesma dívida, R\$\s410\.000,00 contam duas vezes nesta soma\. Comparar registros$/);
 await expect(note.getByRole('link',{name:'Comparar registros: Ponte'})).toHaveAttribute('href',`/finance/portfolio.html?acao=comparar-operacao#facility-${uid(74)}`);
 await box.getByLabel(/^Caixa a descontar/).fill('0');await box.getByRole('button',{name:/^Usar/}).click();
 await expect(box).toContainText(/em 3 operações até 05 de out de 2026, com 1 operação que parece repetida \(R\$\s410\.000,00\), menos R\$\s0,00 de caixa informado/);
 expect(await d.locator('.drawer-body').evaluate(n=>n.scrollWidth-n.clientWidth)).toBeLessThanOrEqual(1);});
test('valor digitado por cima da carteira volta a ser só informado',async({page})=>{const{d,box}=await measuring(page,{...DEBT,currencies:[DEBT.currencies[0]]});await box.getByRole('button').click();
 await box.getByLabel(/^Caixa a descontar/).fill('0');await box.getByRole('button',{name:/^Usar/}).click();await expect(d.getByLabel('Dívida líquida (R$)')).toHaveValue('33.410.000,50');
 await d.getByLabel('Dívida líquida (R$)').fill('30.000.000,00');await d.getByLabel('EBITDA (R$)',{exact:true}).fill('14.200.000,00');await d.getByRole('button',{name:'Calcular'}).click();await d.getByRole('button',{name:'Usar como medição'}).click();
 await expect(page.locator('dialog[open]').last().getByLabel(/^Origem e método/)).toHaveValue(/informados na simulação do período\.$/);});
test('soma incompleta não vai ao campo: diz o que falta em cada operação e leva ao registro na data certa; leitura que falha é dita',async({page})=>{
 const missing=[{facility_id:uid(81),operation:'Debênture',legal_entity_id:null,currency:'BRL',reason:'no_balance',balance_as_of:null,first_after:'2026-10-20'},{facility_id:uid(82),operation:'Equipamentos',legal_entity_id:null,currency:'BRL',reason:'moved',balance_as_of:'2026-06-15',moved_on:'2026-07-15'}];
 const{box}=await measuring(page,{...DEBT,status:'partial',missing});await box.getByRole('button').click();
 await expect(box).toContainText('falta resolver 2 operações');await expect(box).toContainText('Debênture. Sem saldo registrado até 05/10/2026; o primeiro é de 20/10/2026.');await expect(box).toContainText('Equipamentos. Saldo de 15/06/2026, com parcela ou pagamento depois dele, em 15/07/2026.');
 await expect(box.getByRole('button',{name:/^Usar/})).toHaveCount(0);await expect(box.getByRole('link',{name:'Registrar saldos de 05 de out de 2026'})).toHaveAttribute('href','/finance/portfolio.html?acao=atualizar-saldos&em=2026-10-05');
 await page.unrouteAll({behavior:'ignoreErrors'});const failed=await measuring(page,null);await failed.box.getByRole('button').click();await expect(failed.box.getByRole('alert')).toHaveText('Não foi possível ler os saldos da carteira agora.');await expect(failed.box.getByRole('button',{name:'Tentar de novo'})).toBeVisible();});
test('nenhum saldo até a data: um motivo só para todas as operações, e depois de registrar os saldos a pessoa volta à cláusula',async({page})=>{
 const missing=['Capital de giro','CCB 90','Finame','CCB 4471'].map((operation,i)=>({facility_id:uid(81+i),operation,legal_entity_id:null,currency:'BRL',reason:'no_balance',balance_as_of:null,first_after:'2026-10-20'}));
 const{d,box}=await measuring(page,{...DEBT,status:'partial',currencies:[],operations:[],oldest:null,newest:null,missing});
 // O nome longo do botão quebra a linha em vez de empurrar os campos para fora do painel.
 const over=()=>d.locator('.drawer-body').evaluate(n=>n.scrollWidth-n.clientWidth);expect(await over()).toBeLessThanOrEqual(1);await box.getByRole('button').click();
 await expect(box.getByRole('status')).toHaveText('Nenhum saldo registrado até 05 de out de 2026.');await expect(box.locator('.impact-list li')).toHaveText(['Capital de giro, CCB 90, Finame e CCB 4471. Sem saldo registrado até 05/10/2026; o primeiro é de 20/10/2026.']);
 await box.getByRole('link',{name:'Registrar saldos de 05 de out de 2026'}).click();await expect(page).toHaveURL(/portfolio\.html/);const strip=page.getByTestId('return-strip');await expect(strip).toContainText('Você saiu da cláusula.');
 await strip.getByRole('link',{name:'Voltar à cláusula'}).click();await expect(page.locator('dialog.drawer-record').getByTestId('registered-debt')).toBeVisible();});
test('medição aceita o índice como a pessoa escreve, inclusive negativo, e mostra a distância do limite',async({page})=>{let sent=null;const{d}=await measuring(page,DEBT);
 await page.route('**/api/finance/covenants/data',route=>{sent=route.request().postDataJSON();return route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,id:ID})});});
 await d.getByRole('button',{name:'Registrar medição'}).click();const form=page.locator('dialog[open]').last(),value=form.getByLabel(/^Valor medido/);
 await value.fill('-1,2');await expect(form.locator('.cov-preview')).toHaveText(/^Dentro do limite/);await value.fill('2,58');await expect(form.locator('.cov-preview')).toHaveText('Dentro do limite, com folga de 0,42x.');
 await form.getByLabel('Data de apuração').fill('2026-10-06');await form.getByLabel('Referência da evidência').fill('Balancete');await form.getByLabel('Origem e método de apuração').fill('Dívida menos caixa sobre o EBITDA.');
 await form.getByRole('button',{name:'Registrar',exact:true}).click();await expect.poll(()=>sent?.measured_value).toBe(2.58);});
test('cláusula que lê parte da dívida: a em dólar soma só dólar; a de curto prazo mostra os saldos e não oferece a soma inteira',async({page})=>{
 const of=(metric)=>({...LEVERAGE,title:`${metric} / EBITDA`,facts:{...LEVERAGE.facts,metric:`${metric} / EBITDA`}});const reais={facility_id:uid(81),operation:'Debênture',legal_entity_id:null,currency:'BRL',reason:'no_balance',balance_as_of:null,first_after:null};
 const{d,box}=await measuring(page,{...DEBT,status:'partial',missing:[reais]},of('Dívida em dólar'));await box.getByRole('button').click();
 await expect(box).toContainText(/^US\$\s1\.275\.000,00 em 1 operação na carteira/);await expect(box).not.toContainText('Debênture');await expect(box).toContainText('Só as operações em dólar, como diz a cláusula.');
 await box.getByLabel(/^Dólar em/).fill('5');await box.getByRole('button',{name:'Usar esta dívida'}).click();await expect(d.getByLabel('Dívida em dólar (R$)')).toHaveValue('6.375.000,00');await expect(box).toContainText('em 1 operação em dólar até');
 await page.unrouteAll({behavior:'ignoreErrors'});const short=await measuring(page,DEBT,of('Dívida de curto prazo'));await short.box.getByRole('button').click();
 await expect(short.box).toContainText('A cláusula fala de “Dívida de curto prazo”, e esta soma é de toda a dívida registrada. Informe no campo só a parte que a cláusula conta.');await expect(short.box.getByRole('button',{name:/^Usar/})).toHaveCount(0);await expect(short.d.getByLabel('Dívida de curto prazo (R$)')).toHaveValue('');});

// A medição fala do dia em que o período terminou; a dívida que começou depois não está nela (ARA-51, ARA-44).
const GROSS=row(1,13,'2026-09-30','Dívida bruta / EBITDA',{...value('2',true),metric:'Dívida bruta / EBITDA',threshold:2.5});
const owed=(on,rows,missing=[])=>({on,scope:'group',status:missing.length?'partial':'complete',movements_read:true,group_level:0,guarantees:[],missing,oldest:on,newest:on,currencies:rows.length?[{currency:'BRL',total:rows.reduce((sum,[,,amount])=>sum+Number(amount),0).toFixed(2),operations:rows.length}]:[],
 operations:rows.map(([n,operation,amount])=>({facility_id:uid(n),operation,legal_entity_id:null,currency:'BRL',amount,balance_as_of:on}))});
async function measured(page,{clause=GROSS,before,now,periods=[clause]}){await setup(page,'analyst',{rows:periods});const asked=[];
 await page.route('**/api/finance/covenants/detail?**',route=>{const read={period:clause,measurements:[],evidence:[],reviews:[],waivers:[]};return route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,...(new URL(route.request().url()).searchParams.get('format')==='records'?{...read,record:clause}:presentCovenantDetail(read))})});});
 await page.route('**/api/finance/covenants?**format=records**',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,rows:periods})}));
 await page.route('**/api/finance/registered-debt?**',route=>{const on=new URL(route.request().url()).searchParams.get('on');asked.push(on);const registry=on===clause.period_end?before:now;return registry?route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,registry})}):route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({ok:false,error:'Fonte indisponível'})});});
 await page.goto(`/finance/covenants.html?painel=covenant:${clause.id}`);const d=page.locator('dialog.drawer-record');await expect(d.getByRole('heading',{name:'Períodos'}).or(d.getByText('Cláusula 10.2')).first()).toBeVisible();return{d,asked,box:d.getByTestId('record-since')};}
const GIRO=[71,'Capital de giro','1000000.00'],SAFRA=[72,'Capital de giro da safra','300000.00'];
test('covenant medido antes de uma dívida nova: o painel diz qual, quanto a dívida subiu e se a alta cabe na folga, sem mudar o índice',async({page},info)=>{
 const{asked,box}=await measured(page,{before:owed('2026-09-30',[GIRO]),now:owed('2026-10-10',[GIRO,SAFRA])});
 await expect(box).toContainText(/Na carteira, a dívida subiu R\$\s300\.000,00 \(cerca de 30%\): de R\$\s1\.000\.000,00 em 30 de set de 2026 para R\$\s1\.300\.000,00 em/);
 await expect(box.locator('li')).toHaveText([/^1 dívida que não estava na medição: Capital de giro da safra, R\$\s300\.000,00\.$/]);
 await expect(box).toContainText('Com o mesmo EBITDA, a alta é maior do que a folga da medição, de cerca de 25%.');await expect(box).toContainText('O índice medido não muda. A próxima medição usa a dívida do fim do próximo período.');await expect(box).not.toContainText('caixa');
 await expect(box.getByRole('link',{name:'Testar a cláusula com a dívida de hoje'})).toHaveAttribute('href',new RegExp(`cenario=combined&clausula=${uid(1)}`));expect(asked).toHaveLength(2);
 if(process.env.SHOTS)await box.screenshot({path:`${process.env.SHOTS}/covenant-depois-${info.project.name}.png`});
 expect(await box.innerText()).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|\d{4}-\d{2}-\d{2}|undefined|null/);expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);});
test('dívida líquida não compara com a folga; soma incompleta diz a dívida nova sem inventar a diferença; leitura que falha é dita',async({page})=>{
 const net={...GROSS,title:'Dívida líquida / EBITDA',facts:{...GROSS.facts,metric:'Dívida líquida / EBITDA'}};
 let{box}=await measured(page,{clause:net,before:owed('2026-09-30',[GIRO]),now:owed('2026-10-10',[GIRO,SAFRA])});await expect(box).toContainText('A cláusula usa dívida líquida: o caixa também conta.');await expect(box).not.toContainText('mesmo EBITDA');
 await page.unrouteAll({behavior:'ignoreErrors'});({box}=await measured(page,{before:owed('2026-09-30',[],[{facility_id:uid(71),operation:'Capital de giro',legal_entity_id:null,currency:'BRL',reason:'no_balance',balance_as_of:null,first_after:null}]),now:owed('2026-10-10',[GIRO,SAFRA])}));
 await expect(box).toContainText('Falta saldo de alguma operação em um dos dois dias. Por isso, não dá para dizer quanto a dívida mudou desde 30 de set de 2026.');await expect(box).toContainText('1 dívida que não estava na medição: Capital de giro da safra');await expect(box).not.toContainText('subiu');
 await page.unrouteAll({behavior:'ignoreErrors'});({box}=await measured(page,{before:owed('2026-09-30',[GIRO]),now:null}));await expect(box).toContainText('Não foi possível ler isto agora.');await expect(box.getByRole('button',{name:'Tentar de novo'})).toBeVisible();});
test('sem mudança na dívida, ou com um período mais novo já medido, o painel não abre a seção',async({page})=>{
 let{box,asked}=await measured(page,{before:owed('2026-09-30',[GIRO]),now:owed('2026-10-10',[GIRO])});await expect.poll(()=>asked.length).toBe(2);await expect(box).toHaveCount(0);
 await page.unrouteAll({behavior:'ignoreErrors'});const newer={...GROSS,id:uid(14),period_end:'2026-10-05',due_on:'2026-10-08'};({box,asked}=await measured(page,{before:owed('2026-09-30',[GIRO]),now:owed('2026-10-10',[GIRO,SAFRA]),periods:[GROSS,newer]}));
 await expect(box).toHaveCount(0);expect(asked).toEqual([]);});
