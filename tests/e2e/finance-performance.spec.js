import {test,expect} from '@playwright/test';
import {presentPerformancePage,presentPerformanceDetail} from '../../lib/finance/performance-presenter.mjs';
const ID='00000000-0000-4000-8000-000000000001';
const p={id:ID,contract_id:ID,organization_id:ID,provider_id:ID,title:'Performance teste',status:'open',version:1,period_start:'2026-09-01',period_end:'2026-09-30',review_due_on:'2026-10-05'};
const metrics=[{dimension_id:ID,dimension_title:'SLA contratual',metric:'sla_adherence',unit:'percent',actual:null,target_met:null,availability:'not_available',observation_id:ID,review_id:null}];
async function setup(page,role='admin',status='open'){
 await page.route('**/api/finance/**',async route=>{const path=new URL(route.request().url()).pathname.replace('/api/finance/','');let data={rows:[]};if(path==='organizations')data={rows:[{id:ID,kind:'BUYER',legal_name:'Teste'}]};if(path==='overview')data={organization:{id:ID,kind:'BUYER',legal_name:'Teste'},providers:[],contracts:[],rfqs:[],tasks:[]};if(path==='members')data={rows:[{user_id:'u1',role}],viewer_id:'u1'};if(path==='entities')data={rows:[],scope:'group',can_admin:role==='admin'};if(path==='performance')data=presentPerformancePage({rows:[p],contracts:[],dimensions:[],members:[],next:null});if(path==='performance/detail')data=presentPerformanceDetail({period:{...p,status},metrics,observations:[],reviews:[]});await route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,...data})});});
}
test('indisponibilidade não oferece confirmação de medição',async({page})=>{await setup(page);await page.goto(`/finance/performance.html?id=${ID}`);await page.getByRole('dialog').getByRole('button',{name:'Revisar: SLA contratual'}).click();const options=await page.getByRole('dialog').last().getByLabel('Conclusão').locator('option').allTextContents();expect(options).toEqual(['Escolha','Indisponibilidade confirmada','Rejeitar']);await expect(page.getByRole('dialog').last().getByLabel('Conclusão')).toHaveValue('');});
test('viewer lê evidência sem registrar ou revisar',async({page})=>{await setup(page,'viewer');await page.goto(`/finance/performance.html?id=${ID}`);await expect(page.getByRole('dialog').getByText('Aguarda revisão')).toBeVisible();await expect(page.getByRole('button',{name:'Revisar: SLA contratual'})).toHaveCount(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);});
test('período fechado preserva histórico sem ações de alteração',async({page})=>{await setup(page,'admin','closed');await page.goto(`/finance/performance.html?id=${ID}`);await expect(page.getByRole('dialog').locator('.ledger-metric',{hasText:'Situação'})).toContainText('Encerrado');await expect(page.getByRole('button',{name:'Encerrar período'})).toHaveCount(0);});
test('abrir período: a pessoa marca o que acompanhar e diz a meta, sem JSON nem identificador',async({page})=>{
 const D1='00000000-0000-4000-8000-0000000000d1',D2='00000000-0000-4000-8000-0000000000d2',OLD='00000000-0000-4000-8000-0000000000d0';
 await setup(page);let sent=null;
 const dimensions=[{id:D1,dimension_key:'liquidacao',title:'Liquidação em D+1',metric:'sla_adherence',unit:'percent',version:2,methodology:'Lotes em D+1 sobre lotes previstos'},{id:OLD,dimension_key:'liquidacao',title:'Liquidação antiga',metric:'sla_adherence',unit:'percent',version:1,methodology:'Método anterior'},{id:D2,dimension_key:'chamados',title:'Resposta a chamados',metric:'response_time',unit:'days',version:1,methodology:'Dias úteis até a primeira resposta'}];
 await page.route('**/api/finance/performance?**',route=>route.fulfill({json:{ok:true,...presentPerformancePage({rows:[p],contracts:[{id:ID,title:'Adquirência Lumina'}],dimensions,members:[],next:null})}}));
 await page.route('**/api/finance/performance/open',route=>{sent=route.request().postDataJSON();return route.fulfill({status:201,json:{ok:true,id:ID}});});
 await page.goto('/finance/performance.html');
 await page.getByRole('button',{name:'Abrir período'}).click();
 const form=page.getByRole('dialog',{name:'Abrir período de performance'});
 await expect(form.getByLabel(/JSON/)).toHaveCount(0);
 // Só a versão mais recente de cada dimensão vale para um período novo.
 await expect(form.locator('.target-row')).toHaveCount(2);
 await form.getByLabel('Contrato').first().selectOption({label:'Adquirência Lumina'});
 await form.getByLabel('Título').fill('Primeiro trimestre');
 await form.getByLabel('Início').fill('2027-01-01');await form.getByLabel(/^Fim/).fill('2027-03-31');await form.getByLabel('Revisar até').fill('2027-04-10');
 // Sem nada marcado, o navegador aponta a lista e nada é enviado.
 await form.getByRole('button',{name:'Registrar'}).click();
 expect(sent).toBeNull();
 const first=form.getByRole('group',{name:'Liquidação em D+1'}),second=form.getByRole('group',{name:'Resposta a chamados'});
 await first.getByRole('checkbox').check();
 await expect(first.getByLabel('Meta (%)')).toBeHidden();
 await first.getByLabel('Comparação').selectOption({label:'No mínimo'});
 await first.getByLabel('Meta (%)').fill('98.5');
 await first.getByLabel('Onde está no contrato').fill('Cláusula 10');
 await second.getByRole('checkbox').check();
 await second.getByLabel('Onde está no contrato').fill('Anexo de serviço');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
 await form.getByRole('button',{name:'Registrar'}).click();
 await expect(form).toBeHidden();
 expect(sent).toMatchObject({contract_id:ID,title:'Primeiro trimestre',dimensions:[{dimension_id:D1,operator:'ge',threshold:'98.5',source_reference:'Cláusula 10'},{dimension_id:D2,source_reference:'Anexo de serviço'}]});
 expect(sent.dimensions[1]).not.toHaveProperty('operator');
});
