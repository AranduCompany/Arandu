import {test,expect} from '@playwright/test';
import {presentCovenantPage,presentCovenantDetail} from '../../lib/finance/covenant-presenter.mjs';
import {covenantBoard} from '../../lib/finance/covenant-board.mjs';
const ID='00000000-0000-4000-8000-000000000001';
const p={id:ID,obligation_id:ID,contract_id:ID,organization_id:ID,title:'Covenant teste',kind:'financial_covenant',source_clause:'Cláusula 10.2',period_start:'2026-09-01',period_end:'2026-09-30',due_on:'2026-10-05',facts:{status:'awaiting_data',has_data:false,metric:'Alavancagem',operator:'le',threshold:3,unit:'ratio',measured_value:null,factual_result:null,observed_at:'2026-10-05',formula:'valor <= limiar contratual'}};
async function setup(page,role='admin',{rows=[p],waivers=[],entities=[],contracts=[],onOpen=null}={}){
 await page.route('**/api/finance/**',async route=>{const path=new URL(route.request().url()).pathname.replace('/api/finance/','');let data={rows:[]};if(path==='covenants/open')onOpen?.(route.request().postDataJSON());if(path==='organizations')data={rows:[{id:ID,kind:'BUYER',legal_name:'Teste'}]};if(path==='overview')data={organization:{id:ID,kind:'BUYER',legal_name:'Teste'},providers:[],contracts,rfqs:[],tasks:[]};if(path==='members')data={rows:[{user_id:'u1',role}],viewer_id:'u1'};if(path==='entities')data={rows:entities,scope:'group',can_admin:role==='admin'};if(path==='covenants'){const {forms,empty}=presentCovenantPage({rows:[],contracts,members:[],next:null});const q=new URL(route.request().url()).searchParams;data=q.get('format')==='board'?{...covenantBoard({rows:rows.filter(r=>(!q.get('legal_entity_id')||!r.legal_entity_id||[q.get('legal_entity_id'),entities.find(e=>e.id===q.get('legal_entity_id'))?.parent_id].includes(r.legal_entity_id))&&(!q.get('provider_id')||r.provider_id===q.get('provider_id'))),waivers,today:'2026-10-10'}),forms,empty}:presentCovenantPage({rows:[p],contracts:[],members:[],next:null});}if(path==='covenants/detail')data=new URL(route.request().url()).searchParams.get('format')==='records'?{record:p,measurements:[],evidence:[],reviews:[],waivers:[]}:presentCovenantDetail({period:p,measurements:[],evidence:[],reviews:[],waivers:[]});await route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,...data})});});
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
 await page.unrouteAll({behavior:'ignoreErrors'});await setup(page,'admin',{rows:[]});await page.reload();await expect(page.getByText('Nenhum período no escopo')).toBeVisible();});
// Escolher uma empresa não pode esconder a cláusula do grupo: ela pesa sobre todas.
test('filtro por empresa traz as cláusulas do grupo e diz quantas; filtro vazio não convida a registrar a primeira',async({page})=>{const FOODS=uid(901),LOG=uid(902),of=(id,name)=>({id,kind:'legal_entity',parent_id:null,legal_name:name,short_name:null,status:'active',currency:'BRL'});
 const [group,own,other]=[CLAUSES[3],{...row(5,50,'2026-10-20','Seguro da planta'),legal_entity_id:FOODS},{...row(6,60,'2026-10-20','Frota segurada'),legal_entity_id:LOG}];
 await setup(page,'admin',{rows:[group,own,other],entities:[of(FOODS,'Vitta Foods S.A.'),of(LOG,'Vitta Logística S.A.')]});await page.goto('/finance/covenants.html');
 const rows=page.getByTestId('covenant-row');await expect(rows).toHaveCount(3);await expect(page.getByText(/^Inclui/)).toHaveCount(0);
 await page.getByLabel('Entidade').selectOption(FOODS);await expect(rows).toHaveCount(2);await expect(page.locator('.cov-card')).toContainText('Dívida líquida / EBITDA');await expect(page.locator('.cov-card')).not.toContainText('Frota segurada');
 await expect(page.getByText('Inclui 1 cláusula registrada no nível do grupo, sem uma empresa específica.')).toBeVisible();
 await page.unrouteAll({behavior:'ignoreErrors'});await setup(page,'admin',{rows:[other],entities:[of(FOODS,'Vitta Foods S.A.'),of(LOG,'Vitta Logística S.A.')]});await page.reload();
 await expect(page.getByText('Nenhuma cláusula neste filtro')).toBeVisible();await expect(page.getByText('Nenhum período no escopo')).toHaveCount(0);});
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
// O registro herda a empresa do contrato: dois contratos parecidos em empresas diferentes não podem se confundir.
test('contratos separados por empresa ao registrar, e a tela diz onde a cláusula fica antes de gravar',async({page})=>{const LOG=uid(902),CAMP=uid(903),of=(id,name,parent=null)=>({id,kind:parent?'business_unit':'legal_entity',parent_id:parent,legal_name:name,short_name:null,status:'active'});
 const contract=(n,title,entity)=>({id:uid(n),title,provider_name:'Banco Aurora',product:'credit',status:'active',legal_entity_id:entity});let sent=null;
 const contracts=[contract(701,'Fiança — centro de distribuição Campinas',null),contract(702,'Campinas — financiamento em dólar',CAMP),contract(703,'Capital de giro',LOG),contract(704,'De empresa fora do acesso',uid(999))];
 await setup(page,'admin',{rows:[],entities:[of(LOG,'Vitta Logística'),of(CAMP,'Unidade Campinas',LOG)],contracts,onOpen:body=>{sent=body;}});await page.goto(`/finance/covenants.html?contrato=${uid(702)}`);
 await page.getByRole('button',{name:'Registrar obrigação'}).click();const form=page.getByRole('dialog'),select=form.getByRole('combobox',{name:'Contrato',exact:true});
 // Vindo do contrato, ele já está escolhido e a linha já diz a empresa.
 await expect(select).toHaveValue(uid(702));await expect(form.getByText('O registro fica em Vitta Logística › Unidade Campinas, a empresa do contrato.')).toBeVisible();
 expect(await select.locator('optgroup').evaluateAll(groups=>groups.map(g=>[g.label,[...g.children].map(o=>o.text)]))).toEqual([['Vitta Logística',['Capital de giro · Banco Aurora']],['Vitta Logística › Unidade Campinas',['Campinas — financiamento em dólar · Banco Aurora']],['Nível de grupo',['Fiança — centro de distribuição Campinas · Banco Aurora']]]);
 await select.selectOption(uid(701));await expect(select).toHaveAccessibleDescription(/O registro fica no nível do grupo, como o contrato\./);
 // Contrato de empresa que a pessoa não lê continua na lista, sem empresa inventada.
 await select.selectOption(uid(704));await expect(form.getByText(/^O registro fica/)).toHaveCount(0);
 await select.selectOption(uid(703));await expect(form.getByText('O registro fica em Vitta Logística, a empresa do contrato.')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
 await form.getByLabel('Título').fill('Dívida / EBITDA');await form.getByLabel('Cláusula de origem').fill('Cláusula 9.1');await form.getByLabel('Referência do contrato').fill('CT-9');
 for(const input of await form.locator('input[required]:not([type=text]),input[required][type=date]').all())if(!await input.inputValue())await input.fill('2026-12-31');
 await form.getByRole('button',{name:'Registrar'}).click();await expect.poll(()=>sent?.contract_id).toBe(uid(703));});
test('sem empresas cadastradas, a escolha do contrato fica como antes',async({page})=>{await setup(page,'admin',{rows:[],contracts:[{id:uid(701),title:'Capital de giro',provider_name:'Banco Aurora',product:'credit',status:'active',legal_entity_id:null}]});
 await page.goto('/finance/covenants.html');await page.getByRole('button',{name:'Registrar obrigação'}).click();const select=page.getByRole('dialog').getByRole('combobox',{name:'Contrato',exact:true});
 await expect(select.locator('option')).toHaveText(['Selecione o contrato','Capital de giro · Banco Aurora']);await expect(select.locator('optgroup')).toHaveCount(0);await select.selectOption(uid(701));await expect(page.getByText(/^O registro fica/)).toHaveCount(0);});
