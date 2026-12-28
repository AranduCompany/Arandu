import { implementationFacts, IMPLEMENTATION_STATUS as S, MILESTONE_STATUS as M, MILESTONE_LABELS as L } from './implementation.mjs';
import { contractOptions } from './contract-options.mjs';
import { date as day, references, label, sourceLine, documentOptions, recordOptions } from './presentation.mjs';
const valueOptions = rows => recordOptions(rows, { none: 'Nenhum registro de valor', empty: 'Nenhum registro de valor neste contrato', failed: 'Registros de valor não lidos agora: dá para registrar sem eles' });
const opts = map => Object.entries(map);
const ownerOptions = members => [['','Eu'], ...members.filter(m => ['admin','finance_manager','analyst'].includes(m.role)).map(m => [m.user_id,m.display_name || 'Membro sem nome'])];
const STATUS_TONES = Object.freeze({ blocked:'danger', at_risk:'warning', ready_for_acceptance:'accent', in_progress:'accent', accepted:'success' });
const milestoneName = m => L[m?.kind] || m?.title || 'Marco indisponível';
/** Marcos de que este depende e que ainda não terminaram. */
const waitsFor = (m,milestones,dependencies) => dependencies.filter(d=>d.milestone_id===m.id).map(d=>milestones.find(x=>x.id===d.depends_on_id)).filter(x=>!x || x.status!=='completed').map(milestoneName);
/** O próximo passo sai só dos fatos do plano: impedimento aberto, marco bloqueado, aceite pendente ou marco livre para andar. */
export function implementationNext(plan,milestones,dependencies,issues) {
  if(['accepted','cancelled'].includes(plan.status))return null;
  const issue=issues.find(i=>i.status==='open'),blocked=milestones.find(m=>m.status==='blocked'),free=milestones.find(m=>m.status!=='completed' && !waitsFor(m,milestones,dependencies).length);
  return issue?`resolver o impedimento “${issue.title}”`:blocked?`destravar ${milestoneName(blocked)}`:plan.status==='ready_for_acceptance'?'registrar o aceite, com a evidência da entrada em operação':free?`concluir ${milestoneName(free)}, com a evidência`:null;
}
const sentence = text => text ? text[0].toUpperCase()+text.slice(1) : null;
export function presentImplementationPage({ rows, milestones, issues, dependencies=[], contracts, members, next, today }) {
  return { cards: [{ title: 'Como a implantação funciona', after: true, lines: ['Contrato → implantação → evidência → aceite humano → operação.', 'Atraso decorre de datas objetivas; aceite não cria economia nem comprova movimentação de recursos.', 'Contagens e conclusão referem-se apenas aos planos desta página e ao seu escopo.'] }],
    columns: ['Plano','Estado','Próximo passo','Entrada em operação','Marcos concluídos'], rows: rows.map(p => { const own=milestones.filter(m=>m.plan_id===p.id),open=issues.filter(i=>i.plan_id===p.id),f=implementationFacts(p,own,open,today),live=!['accepted','cancelled'].includes(p.status);
      return { id:p.id,contract_id:p.contract_id || null,owner_id:p.owner_id || null,tones:{1:STATUS_TONES[f.status] || 'neutral',...(live && p.target_go_live<today?{3:'late'}:{})},
        cells:[p.title,S[f.status],sentence(implementationNext(p,own,dependencies,open)) || '—',`${day(p.actual_go_live || p.target_go_live)}${live && p.target_go_live<today?' (prazo ultrapassado)':''}`,f.total?`${f.completed} de ${f.total}`:'Sem marcos'] }; }), next,
    options: { status: opts(S) }, empty: { title:'Nenhuma implantação no escopo',text:'Abra um plano a partir de um contrato registrado. Não há serviço implantado por inferência.' },
    forms: [{ label:'Abrir implantação',primary:true,title:'Abrir plano de implantação',post:'implementations/open',intro:'O contrato define entidade, instituição, produto e origem. O modelo de marcos usado fica registrado no plano; todos os prazos iniciais podem ser ajustados.',
      fields:[['contract_id','Contrato',contractOptions(contracts),{required:true}],['title','Título','text',{required:true,maxlength:200}],['owner_id','Responsável',ownerOptions(members)],['starts_on','Início','date',{required:true}],['target_go_live','Entrada em operação prevista','date',{required:true}],['source_reference','Referência da origem','text',{required:true,maxlength:200}]] }] };
}
export function presentImplementationDetail({ plan:p, milestones, dependencies, issues, acceptances, members, contracts=[], providers=[], entities=[], decisions=[], documents=[], values=[], today }) {
  const names=references({members,contracts,providers,entities});
  const decision=decisions.find(d=>d.id===p.decision_id);
  const template=String(p.template_version || '').match(/^([a-z_]+):v(\d+)$/);
  const origin={contract_id:p.contract_id,decision_id:p.decision_id || null,source_reference:p.source_reference,template_version:p.template_version,
    contract_title:names.contract(p.contract_id),
    decision_label:!p.decision_id?'Contrato sem solicitação de origem no Arandu':decision?`Decisão registrada em ${day(decision.decided_at)}`:'Decisão indisponível',
    provider_name:names.provider(p.provider_id),entity_name:names.entity(p.legal_entity_id),
    template_label:template && template[1]===p.product?`${label(p.product,'Produto registrado')} · versão ${template[2]}`:'Modelo de marcos indisponível'};
  const f=implementationFacts(p,milestones,issues,today);const actions=[];const open=!['accepted','cancelled'].includes(p.status);
  if(open){
    const pending=milestones.filter(m=>m.status!=='completed');
    for(const m of pending) actions.push({item:`marco:${m.id}`,short:'Atualizar',label:`Atualizar: ${L[m.kind] || m.title}`,title:L[m.kind] || m.title,post:'implementations/milestone',fixed:{milestone_id:m.id,expected_version:m.version},intro:'Conclusão exige evidência e dependências concluídas. O banco recusa versão desatualizada.',fields:[['status','Estado do marco',opts(M),{value:m.status}],['owner_id','Responsável',ownerOptions(members)],['due_on','Prazo','date',{value:m.due_on}],['evidence_reference','Referência da evidência','text',{maxlength:200}],['document_id','Documento do contrato (opcional)',documentOptions(documents)],['blocker','Impedimento (obrigatório se bloqueado)','textarea',{maxlength:2000}]]});
    actions.push({label:'Registrar impedimento',title:'Registrar impedimento',post:'implementations/issue',fixed:{plan_id:p.id},fields:[['title','Impedimento','text',{required:true,maxlength:200}],['due_on','Resolver até','date',{required:true}],['owner_id','Responsável',ownerOptions(members)],['milestone_id','Marco (opcional)',[['','Plano'],...milestones.map(m=>[m.id,L[m.kind] || m.title])]]]});
    for(const i of issues.filter(i=>i.status==='open'))actions.push({item:`impedimento:${i.id}`,short:'Resolver',label:`Resolver: ${i.title}`,title:'Resolver impedimento',post:'implementations/resolve-issue',fixed:{plan_id:p.id,issue_id:i.id},fields:[['resolution_reference','Evidência da resolução','text',{required:true,maxlength:200}]]});
    if(p.status==='ready_for_acceptance')actions.push({label:'Registrar aceite da entrada em operação',primary:true,title:'Aceite humano da entrada em operação',post:'implementations/accept',fixed:{plan_id:p.id,expected_version:p.version},intro:'Confirme a implantação efetiva com evidência. Vincular um registro de valor não o verifica nem calcula economia.',fields:[['actual_go_live','Entrada em operação efetiva','date',{required:true}],['evidence_reference','Referência do aceite','text',{required:true,maxlength:200}],['document_id','Documento do contrato (opcional)',documentOptions(documents)],['value_record_id','Registro de valor (opcional)',valueOptions(values)],['confirm','Confirmação humana',[['','Selecione'],['true','Confirmo o aceite com base na evidência']],{required:true}]]});
    actions.push({label:'Cancelar plano',title:'Cancelar plano',post:'implementations/cancel',fixed:{plan_id:p.id,expected_version:p.version},fields:[['reason','Justificativa','textarea',{required:true,maxlength:1000}]]});
  }
  const who=id=>members.find(m=>m.user_id===id)?.display_name || 'Responsável indisponível';
  const name=milestoneName,waits=m=>waitsFor(m,milestones,dependencies),openIssue=issues.find(i=>i.status==='open');
  const step=implementationNext(p,milestones,dependencies,issues),next=step?`Próximo passo: ${step}.`:null;
  const late=open && p.target_go_live<today;
  // Impedimento aberto vem antes: é ele que segura os marcos.
  const milestoneBlock={title:'Marcos',lead:true,empty:'Nenhum marco.',items:milestones.map(m=>{const pend=waits(m),over=f.overdue.includes(m.id);return {id:`marco:${m.id}`,title:`${m.position}. ${name(m)}`,tag:{text:over && m.status!=='blocked'?'Atrasado':M[m.status],tone:m.status==='completed'?'success':m.status==='blocked'?'danger':over?'warning':m.status==='in_progress'?'accent':'neutral'},
        meta:[m.status==='completed'?`Concluído em ${day(m.completed_at)}`:`Prazo ${day(m.due_on)}`,who(m.owner_id)].join(' · '),
        details:[m.blocker && m.status!=='completed'?`Impedimento: ${m.blocker}`:null,m.evidence_reference?`Evidência: ${m.evidence_reference}`:null,m.status!=='completed' && pend.length?`Espera a conclusão de ${pend.join(', ')}`:null].filter(Boolean)};})};
  const issueBlock={title:'Impedimentos',lead:Boolean(openIssue),empty:'Nenhum impedimento registrado.',items:issues.map(i=>({id:`impedimento:${i.id}`,title:i.title,tag:i.status==='open'?{text:'Aberto',tone:'danger'}:{text:'Resolvido',tone:'success'},meta:i.status==='open'?`Resolver até ${day(i.due_on)}`:`Evidência: ${i.resolution_reference || 'não informada'}`}))};
  return {title:p.title,origin,
    facts:[{label:'Situação',value:S[f.status],note:f.status===p.status?null:f.reason,...(['blocked','at_risk'].includes(f.status)?{tone:f.status==='blocked'?'danger':'warning'}:{})},
      {label:'Marcos concluídos',value:f.total?`${f.completed} de ${f.total}`:'Sem marcos',note:f.completion===null?null:`${f.completion}%`},
      {label:p.actual_go_live?'Entrou em operação':'Entrada em operação prevista',value:day(p.actual_go_live || p.target_go_live),...(late?{tone:'warning',note:'prazo ultrapassado'}:{})}],
    lines:[next].filter(Boolean),
    sections:[
      ...(openIssue?[issueBlock,milestoneBlock]:[milestoneBlock,issueBlock]),
      {title:'Aceite',empty:'Nenhum aceite registrado. O Arandu não presume que o serviço está ativo.',items:acceptances.map(a=>({title:`Em operação desde ${day(a.actual_go_live)}`,meta:`Confirmado por ${names.member(a.accepted_by)} em ${day(a.accepted_at)}`,details:[`Evidência: ${a.evidence_reference}`,a.value_record_id?'Registro de valor vinculado':null].filter(Boolean)}))}],
    fields:[{title:'Origem do plano',items:[['Contrato',origin.contract_title],['Instituição',origin.provider_name],['Entidade',origin.entity_name],['Decisão',origin.decision_label],['Referência',sourceLine(p.source_reference)],['Modelo de marcos',origin.template_label],['Responsável',who(p.owner_id)],['Início',day(p.starts_on)],['Última mudança',`${day(p.updated_at)} · versão ${p.version}`],
      ['Como se calcula','Conclusão é a parte dos marcos já concluídos. Atraso é marco incompleto com prazo anterior a hoje.']]}],
    links:[{href:`/finance/contracts.html?id=${encodeURIComponent(p.contract_id)}`,text:'Abrir contrato de origem'},{href:'/finance/value.html',text:'Abrir valor e savings'}],actions };
}
