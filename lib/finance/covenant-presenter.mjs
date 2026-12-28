import { brDay } from './format.mjs';
import { OBLIGATION_KINDS as K,OBLIGATION_STATES as S,OPERATORS as O,reviewChoices } from './covenants.mjs';
import { references, documentOptions, toDecide } from './presentation.mjs';
import { contractOptions } from './contract-options.mjs';
import { FREQUENCIES,GROUPED_UNITS,LIMIT_WORDS,UNITS } from './covenant-registration.mjs';
// Detalhe sem UUID nem timestamp cru (Constitution §1.5): nomes por leituras sob o JWT de quem chama.
const WAIVER={requested:'Pedida',approved:'Aprovada',rejected:'Rejeitada',expired:'Vencida',revoked:'Revogada'};
const day=v=>brDay(v);
const opts=Object.entries;
const pick=['','Selecione'];
/** Um campo por termo da cláusula, na ordem em que ela é lida. A tela mostra os de medida só no covenant financeiro (covenant-registration.mjs). */
const registrationFields=(contracts,members)=>[
 ['contract_id','Contrato',contractOptions(contracts),{required:true}],
 ['kind','Tipo',opts(K)],
 ['metric','Medida, com as palavras do contrato','text',{maxlength:200,hint:'Numa divisão, escreva os dois lados, como "Dívida em dólar / EBITDA".'}],
 ['unit','Unidade da medida',[pick,...opts(UNITS)]],
 ['currency','Moeda',[pick,['BRL','Real (BRL)'],['USD','Dólar (USD)'],['EUR','Euro (EUR)']]],
 ['operator','O contrato pede',[pick,...opts(LIMIT_WORDS)]],
 ['threshold','Limite','rate',{min:null}],
 ['title','Título','text',{required:true,maxlength:200}],
 ['source_clause','O que a cláusula diz','textarea',{required:true,maxlength:2000}],
 ['source_reference','Onde está no contrato','text',{required:true,maxlength:200,hint:'Número da cláusula, anexo ou página.'}],
 ['frequency','De quanto em quanto tempo',[pick,...opts(FREQUENCIES)],{required:true}],
 ['first_period_start','Início do primeiro período','date',{required:true}],
 ['first_period_end','Fim do primeiro período','date',{required:true}],
 ['first_due_on','Primeiro prazo de entrega','date',{required:true}],
 ['grace_days','Tolerância depois do prazo (dias)','number',{min:0,max:365,step:'1',value:0,hint:'Zero quando o contrato não dá nenhuma.'}],
 ['due_soon_days','Avisar antes do prazo (dias)','number',{min:0,max:90,step:'1',value:30}],
 ['owner_id','Responsável',[['','Eu'],...members.filter(m=>['admin','finance_manager','analyst'].includes(m.role)).map(m=>[m.user_id,m.display_name || m.user_id])]]];
export function presentCovenantPage({rows,contracts,members,next}){
 return {cards:[{title:'Covenants e obrigações',lines:['Dados ausentes ≠ conformidade. A comparação é factual e a conclusão exige revisão humana independente.','Cada linha é um período autorizado. Waiver vigente registra uma exceção e preserva o resultado factual.','Períodos recorrentes e lembretes são criados pela rotina diária do Arandu; contagens desta página não representam todo o portfólio.']}],columns:['Obrigação / período','Estado','Prazo','Dados','Responsável'],rows:rows.map(p=>({id:p.id,
 // Campos crus aditivos (#FOS4): prazo, estado e vínculos para a Caixa de Trabalho e o contrato; a tela do ledger continua usando cells.
 due_on:p.due_on || null,status:p.facts?.status || null,status_label:S[p.facts?.status] || null,has_data:Boolean(p.facts?.has_data),title:p.title,kind_label:K[p.kind] || null,contract_id:p.contract_id || null,provider_id:p.provider_id || null,legal_entity_id:p.legal_entity_id || null,owner_id:p.owner_id || null,
 cells:[`${p.title} · ${day(p.period_start)}–${day(p.period_end)}`,S[p.facts.status],day(p.due_on),p.facts.has_data?'Registrados':'Ausentes',members.find(m=>m.user_id===p.owner_id)?.display_name || (p.owner_id?'Pessoa fora da sua lista de membros':'Não definido')]})),next,
 empty:{title:'Nenhuma cláusula registrada',text:contracts?.length?'Registre os limites e as entregas que os contratos pedem, como dívida líquida sobre EBITDA ou o envio do balanço. O Arandu passa a avisar antes do prazo, comparar o medido com o limite e levar a cláusula aos cenários.':'A cláusula é registrada a partir do contrato que a traz, e ainda não há contrato vigente registrado aqui.'},
 forms:[{label:'Registrar cláusula',primary:true,title:'Registrar cláusula do contrato',post:'covenants/open',intro:'Escreva o que o contrato diz. O Arandu não presume limite, prazo nem tolerância.',fields:registrationFields(contracts,members)}]};
}
export function presentCovenantDetail({period:p,measurements,evidence,reviews,waivers,documents=[],...context}){
 const f=p.facts,active=!p.cancellation_reason,names=references(context);
 const common=[['source_reference','Referência da evidência','text',{required:true,maxlength:200}],['provenance','Origem e método de apuração','textarea',{required:true,maxlength:2000}],['document_id','Documento do contrato (opcional)',documentOptions(documents)]];
 const actions=active?[{label:f.metric?'Registrar medição':'Registrar evidência',title:'Registrar dados do período',post:'covenants/data',fixed:{period_id:p.id},fields:f.metric?[['measured_value','Valor medido',GROUPED_UNITS.includes(f.unit)?'money':'rate',{required:true,min:null}],['measured_on','Data de apuração','date',{required:true}],...common]:common},
 {label:'Revisar período',title:f.metric?'Revisar a medição':'Revisar a entrega',post:'covenants/review',fixed:{period_id:p.id,expected_review_id:f.review_id,measurement_id:f.measurement_id,evidence_id:f.evidence_id},intro:`Confira ${f.metric?'o número':'a entrega'} com a fonte antes de concluir. ${f.metric?'O limite continua o do contrato, e uma medição nova pede outra revisão.':'Uma evidência nova pede outra revisão.'}`,fields:[['status','Conclusão',toDecide(reviewChoices(f)),{required:true}],['reason','Justificativa da revisão','textarea',{required:true,maxlength:2000}]]},
 {label:'Solicitar exceção',title:'Solicitar exceção temporária',post:'covenants/waiver',fixed:{period_id:p.id},intro:'Outra pessoa da empresa decide, e o resultado medido não muda. O Arandu não pede nada à instituição: se ela concedeu um waiver, diga onde está o documento.',fields:[['valid_until','Válida até','date',{required:true}],['reason','Justificativa da exceção','textarea',{required:true,maxlength:2000}],['controls','Controles compensatórios','textarea',{required:true,maxlength:2000}]]},
 ...waivers.filter(w=>w.status==='requested').map((w,_,all)=>({label:all.length>1?`Decidir exceção até ${day(w.valid_until)}`:'Decidir exceção',title:'Decidir a exceção',post:'covenants/decide-waiver',fixed:{period_id:p.id,waiver_id:w.id,expected_version:w.version},fields:[['status','Decisão',toDecide([['approved','Aprovar'],['rejected','Rejeitar']]),{required:true}],['decision_reason','Justificativa da decisão','textarea',{required:true,maxlength:2000}]]})),
 {label:'Cancelar obrigação',title:'Cancelar obrigação e recorrência',post:'covenants/cancel',fixed:{obligation_id:p.obligation_id,expected_version:p.obligation_version},fields:[['reason','Justificativa do cancelamento','textarea',{required:true,maxlength:1000}]]}]:[];
 return {title:p.title,lines:[`${K[p.kind]} · ${S[f.status]}`,`Período ${day(p.period_start)}–${day(p.period_end)} · prazo ${day(p.due_on)} · tolerância até ${day(f.grace_until)}`,`Cláusula: ${p.source_clause}`,`Contrato ${names.contract(p.contract_id)} · versão de origem ${p.source_contract_version ?? '—'} · origem ${p.source_reference}`,f.metric?`${f.metric}: ${f.measured_value ?? 'dados ausentes'} ${O[f.operator]} ${f.threshold} ${f.unit} ${f.currency || ''}. Comparação factual: ${f.factual_result===null?'desconhecida':f.factual_result?'atendida':'não atendida'}`:'Evidência de entrega e revisão humana requeridas.',`Fórmula: ${f.formula} · data de referência ${day(f.observed_at)}`,f.waiver_id?`Exceção vigente até ${day(f.waiver_until)}; resultado factual preservado.`:'Sem waiver vigente.',p.cancellation_reason?`Cancelamento: ${p.cancellation_reason}`:'Recorrência ativa.'],sections:[{title:'Medições e proveniência',items:measurements.map(m=>`${m.measured_value} · ${day(m.measured_on)} · ${m.source_reference} · ${m.provenance} · ${names.member(m.recorded_by)} · ${day(m.recorded_at)}`),empty:'Sem medições.'},{title:'Evidências de entrega',items:evidence.map(e=>`${e.source_reference} · ${e.provenance} · ${names.member(e.recorded_by)} · ${day(e.recorded_at)}`),empty:'Sem evidências.'},{title:'Revisões',items:reviews.map(r=>`${S[r.status]} · ${r.reason} · ${names.member(r.reviewed_by)} · ${day(r.reviewed_at)}`),empty:'Sem revisão humana.'},{title:'Waivers',items:waivers.map(w=>`${WAIVER[w.status]||'Situação não informada'} · até ${day(w.valid_until)} · ${w.reason} · controles: ${w.controls} · pedido por ${names.member(w.requested_by)} · decisão ${w.decided_by ? names.member(w.decided_by) : 'pendente'}${w.decision_reason ? ` · ${w.decision_reason}` : ''}`),empty:'Sem exceções.'}],links:[{href:'/finance/contracts.html',text:'Abrir contrato de origem'}],actions};
}
export function presentCovenantSummary(summary,entity){
 const rows=summary?.rows || [];const total=rows.reduce((n,r)=>n+Number(r.periods),0),data=rows.reduce((n,r)=>n+Number(r.with_data),0);
 return {title:'Covenants e obrigações (agora)',lines:rows.length?rows.map(r=>`${K[r.kind]} · ${S[r.status]}: ${r.periods} ${Number(r.periods) === 1 ? 'período' : 'períodos'}`):['Sem períodos autorizados registrados.'],note:`Cobertura: ${data}/${total} períodos com dados. Estado observado ${summary?.observed_at ? day(summary.observed_at) : 'indisponível'}, independente do filtro de período de valor. Dados ausentes não são conformidade.`,links:[{href:`/finance/covenants.html${entity?`?legal_entity_id=${encodeURIComponent(entity)}`:''}`,text:'Abrir períodos e evidências'}]};
}
