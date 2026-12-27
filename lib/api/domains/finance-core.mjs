import { HttpError, clean } from '../../api-core.mjs';
import { userSupabaseRequest } from '../../supabase.mjs';
import { MIN_REVIEW_DAYS, MAX_REVIEW_DAYS } from '../../finance/passport.mjs';
import { withoutRewriteMetadata } from '../rewrite-metadata.mjs';

// Primitivas compartilhadas pelos domínios de API financeiros
// (finance.mjs e finance-enterprise.mjs). Toda chamada ao banco usa o JWT do
// usuário: o RLS é a primeira linha de isolamento, nunca a service role.

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function requireUuid(value, label) {
  const id = clean(value);
  if (!UUID.test(id)) throw new HttpError(400, `${label} inválido.`, 'invalid_id');
  return id;
}

export function query(req) {
  // Transport metadata from vercel.json's rewrite is not a business filter
  // (lib/api/rewrite-metadata.mjs). Every other key reaches strict validators.
  return withoutRewriteMetadata(new URL(req.url, 'http://localhost').searchParams);
}

/** Recorte de uma empresa para registros que podem estar no nível do grupo: os dela (com os das unidades, se pedidas) e os que valem para todas. Quem mostra diz de onde cada um é. */
export const entityOrGroup = (entity, units = []) => (entity ? `&or=(legal_entity_id.${entityFilter(units.length ? [entity, ...units.map((unit) => unit.id)] : entity)},legal_entity_id.is.null)` : '');

/**
 * Onde mais pode estar uma cláusula que pesa numa empresa: nas unidades (filiais) dela e, se o recorte é uma unidade, na empresa dela.
 * A filial é a mesma pessoa jurídica: a obrigação da empresa vale para ela, e a dívida dela entra no índice da empresa.
 * Serve para ler e nomear. A conta de cada cláusula continua sendo a de quem a tem.
 */
export const clauseHomes = ({ units = [], parent = null } = {}) => (parent ? [...units, parent] : units);

/**
 * Pagamentos das operações de uma empresa. O lançamento é imutável e guarda a empresa de quando foi feito; a operação pode mudar de
 * empresa depois (ex.: sai do nível do grupo). Ler pela empresa da operação faz o que já foi pago acompanhar a dívida.
 * `entity` nulo não recorta; `'group'` são as operações sem uma empresa.
 */
export const PAYMENT_FACILITY = ',facility:fin_facilities!inner(legal_entity_id)';
/** Filtro de empresa numa leitura: uma empresa, `'group'` (sem empresa) ou a lista de unidades de uma empresa. */
export const entityFilter = (entity) => (entity === 'group' ? 'is.null' : Array.isArray(entity) ? `in.(${entity.join(',')})` : `eq.${entity}`);
export const paymentsOfEntity = (entity) => (entity ? `&facility.legal_entity_id=${entityFilter(entity)}` : '');
/** Garantia com a empresa da operação e do contrato que ela cobre: `guaranteeOwner` diz de quem ela é numa leitura por empresa. */
export const GUARANTEE_DEBT = ',facility:fin_facilities(legal_entity_id),contract:fin_contracts(legal_entity_id)';

/** No recorte de uma empresa, o título diz quais registros são do grupo, de uma unidade dela ou da empresa acima; na visão do grupo ele fica como está. */
export const markGroupLevel = (rows, entity, units = []) => {
  if (!entity || !rows) return rows;
  const names = new Map(units.map((unit) => [unit.id, unit.name]));
  return rows.map((row) => {
    const where = row.legal_entity_id ? names.get(String(row.legal_entity_id).toLowerCase()) : 'nível do grupo';
    return where ? { ...row, title: `${row.title} (${where})` } : row;
  });
};

export function rest(token, resource, { signal } = {}) {
  return userSupabaseRequest(token, resource, signal ? { signal } : {});
}

export function rpc(token, name, body, { headers, signal } = {}) {
  return upstream(userSupabaseRequest(token, `rpc/${name}`, { method: 'POST', body, ...(headers ? { headers } : {}), ...(signal ? { signal } : {}) }));
}

/**
 * Traduz as exceções nomeadas das funções do banco em mensagens que ajudam
 * quem está usando o portal.
 *
 * Sem isto, o roteador redige tudo para "Operação inválida ou sem permissão." —
 * seguro, mas inútil para quem só quer saber que o convite expirou. O que NÃO
 * atravessa daqui é qualquer coisa que não esteja nesta tabela: mensagem de
 * Postgres, nome de tabela, constraint ou a existência de registro alheio.
 */
// Uma única mensagem para toda recusa de convite: não diz qual e-mail era
// esperado, se ele existe nem qual organização deveria aceitar.
export const INVITE_INVALID_MESSAGE = 'Este convite não é válido para esta conta: ele pode ter expirado, já ter sido usado, ter sido revogado ou ter sido enviado a outro e-mail.';
export const UPSTREAM_MESSAGES = [
  [/^version conflict$/i, 409, 'A configuração mudou. Recarregue antes de salvar.', 'monitor_version_conflict'],
  [/award records are append-only/i, 409, 'Registros de contratação fracionada são definitivos e não podem ser alterados.', 'award_append_only'],
  [/award group already recorded for rfq/i, 409, 'Esta solicitação já tem uma contratação fracionada registrada.', 'award_group_exists'],
  [/invalid idempotency key/i, 400, 'Chave de idempotência inválida: use de 8 a 120 caracteres.', 'invalid_idempotency_key'],
  [/idempotency key reused with different request/i, 409, 'Esta chave já foi usada com outro pedido. Nada foi gravado: use uma chave nova.', 'idempotency_conflict'],
  [/invalid line count/i, 400, 'Informe de 1 a 10 instituições na contratação.', 'invalid_award_lines'],
  [/invalid lines/i, 400, 'A lista de instituições da contratação está inválida.', 'invalid_award_lines'],
  [/duplicate proposal/i, 400, 'A mesma instituição aparece mais de uma vez na contratação.', 'duplicate_award_line'],
  [/demand amount missing/i, 422, 'A solicitação não tem valor demandado. Revise a solicitação antes de contratar.', 'demand_missing'],
  [/invalid demand amount/i, 422, 'O valor demandado precisa estar entre R$ 0,01 e R$ 1 trilhão, com até 2 casas decimais.', 'invalid_demand_amount'],
  [/proposal version not found/i, 409, 'A versão da proposta não foi encontrada. Recarregue a página.', 'proposal_version_missing'],
  [/partial award not accepted by institution/i, 422, 'Esta instituição não aceitou contratação parcial nesta versão. Peça o aceite antes de alocar valor a ela.', 'partial_award_not_accepted'],
  [/award currency mismatch/i, 422, 'A moeda da instituição é diferente da moeda da demanda. Nenhuma conversão foi feita.', 'award_currency_mismatch'],
  [/institution limits not declared/i, 422, 'A instituição precisa declarar valor mínimo e valor ofertado antes de receber alocação.', 'institution_limits_missing'],
  [/institution limits invalid/i, 422, 'Os limites declarados pela instituição são inconsistentes ou têm mais de 2 casas decimais.', 'institution_limits_invalid'],
  [/invalid line amount/i, 400, 'Valor da instituição inválido: mínimo R$ 0,01, até 2 casas decimais.', 'invalid_award_amount'],
  [/below institution minimum/i, 422, 'O valor alocado está abaixo do mínimo que a instituição declarou.', 'below_institution_minimum'],
  [/exceeds offered amount/i, 422, 'O valor alocado é maior que o valor ofertado pela instituição.', 'exceeds_offered_amount'],
  [/above institution maximum/i, 422, 'O valor alocado é maior que o máximo que a instituição declarou.', 'above_institution_maximum'],
  [/approval required: split award not yet supported/i, 409, 'Esta solicitação exige aprovação, e a contratação fracionada ainda não tem fluxo de aprovação. Nada foi gravado.', 'award_approval_required'],
  [/approval required: request award approval first/i, 409, 'Esta solicitação exige aprovação para a contratação fracionada. Peça a aprovação do grupo antes de gravar.', 'award_approval_required'],
  [/award approval pending/i, 409, 'Já existe um pedido de aprovação em aberto para esta contratação fracionada.', 'award_approval_pending'],
  [/allocation must equal demand/i, 422, 'A soma dos valores alocados precisa ser igual ao valor demandado.', 'allocation_not_equal_demand'],
  [/scenario (?:version|request) conflict/i,409,'O cenário ou a chave de envio mudou. Recarregue antes de salvar.','scenario_conflict'],
  [/scenario coverage limit/i,422,'Há propostas demais para analisar sem perda de cobertura.','scenario_coverage_limit'],
  [/scenario not found/i,404,'Cenário não disponível.','scenario_not_found'],
  [/invalid scenario/i,400,'Confira os campos do cenário.','invalid_scenario'],
  [/specialized contract terms required/i,409,'Este contrato contém termos específicos da modalidade. Use um editor compatível que preserve esses termos ao gravar a nova versão.','specialized_contract_terms_required'],
  [/fee import (?:request|source) conflict|fee integration version conflict/i,409,'A fonte, intenção ou configuração mudou. Confira a prévia e o histórico.','fee_import_conflict'],
  [/fee import confirmation required|invalid fee import|invalid fee integration/i,400,'Confira arquivo, campos, origem e confirmação.','invalid_fee_import'],
  [/^crm (?:request|version) conflict$|^immutable crm scope$/i, 409, 'O registro comercial mudou ou esta tentativa já foi usada. Consulte o histórico antes de tentar novamente.', 'crm_conflict'],
  [/^crm not found$/i, 404, 'Registro comercial não disponível.', 'crm_not_found'],
  [/^invalid crm/i, 400, 'Confira campos, fonte, responsável e vínculos do registro comercial.', 'invalid_crm'],
  [/^provider intent conflict$|^immutable provider receipt$/i, 409, 'Esta intenção já foi usada com outros dados. Confira o recibo original antes de iniciar outro cadastro.', 'provider_creation_conflict'],
  [/^invalid provider$/i, 400, 'Confira os dados da instituição antes de enviar.', 'invalid_provider'],
  [/external command required|immutable external contract source/i, 409, 'Use a ação específica de proposta externa e confira a decisão e sua versão antes de continuar.', 'external_proposal_conflict'],
  [/external.*conflict|external proposal identity immutable/i, 409, 'O registro ou a solicitação mudou. Recarregue antes de continuar.', 'external_proposal_conflict'],
  [/external proposal closed|external review required/i, 409, 'Confira o estado e a revisão do registro antes de continuar.', 'external_proposal_state'],
  [/invalid external/i, 400, 'Confira os campos, a origem e os documentos do registro externo.', 'invalid_external_proposal'],
  [/invalid assignment filters/i, 400, 'Confira os filtros de solicitações atribuídas.', 'invalid_assignment_filters'],
  // Contrato existente (docs/supabase-financial-contract-onboarding.sql).
  [/contract duplicate/i, 409, 'Este contrato já está na carteira: mesma instituição, categoria, título e período. Abra o contrato existente em vez de registrá-lo de novo.', 'contract_duplicate'],
  [/invalid parent contract/i, 400, 'O contrato principal precisa ser da mesma instituição e, quando pertence a uma entidade, da mesma entidade.', 'invalid_parent_contract'],
  [/^currency mismatch/i, 400, 'A moeda do contrato e a moeda dos termos estruturados não coincidem.', 'currency_mismatch'],
  // Criação idempotente (docs/supabase-financial-request-receipts.sql).
  [/duplicate request/i, 409, 'Esta solicitação já foi registrada. Abra a lista de solicitações para conferi-la.', 'duplicate_request'],
  // Teto de e-mails por organização (docs/supabase-financial-followup-hardening.sql).
  [/email volume limit/i, 429, 'Sua organização atingiu o limite de convites por e-mail para este período. Aguarde ou entregue o link do convite por outro canal; nada foi criado.', 'email_volume_limit'],
  [/invalid request key/i, 400, 'Identificador de envio inválido. Recarregue a página e tente de novo.', 'invalid_request_key'],
  [/spend conflict|spend duplicate/i,409,'Confira a versão e possíveis duplicatas nas fontes.','spend_conflict'],
  [/spend independent/i,409,'A reconciliação exige outra pessoa.','spend_independent_review'],
  [/invalid spend/i,400,'Confira tipo, moeda, período, precisão e fonte.','invalid_spend'],
  [/performance conflict|performance stale|performance (?:period )?closed|performance period immutable|performance contract inactive/i, 409, 'O período mudou ou está fechado. Recarregue.', 'performance_conflict'],
  [/performance confirmation required/i, 400, 'Confirme explicitamente o fechamento do período; nada foi alterado.', 'performance_confirmation_required'],
  [/performance source coverage limit/i, 422, 'A fonte automática tem registros demais para este período. Reduza o período ou registre a medição manualmente; nada foi alterado.', 'performance_coverage_limit'],
  [/immutable passport scope/i, 409, 'Organização, entidade e campo de um item do perfil não mudam depois de criados. Registre um novo item; nada foi alterado.', 'passport_scope_immutable'],
  [/performance independent|performance review|performance incomplete/i, 409, 'Confira a revisão independente e a cobertura das dimensões.', 'performance_review_required'],
  [/invalid performance/i, 400, 'Confira período, meta, método e proveniência.', 'invalid_performance'],
  [/obligation conflict|obligation stale data/i, 409, 'O período ou os dados mudaram. Recarregue antes da revisão.', 'obligation_conflict'],
  [/(?:obligation|waiver) independent reviewer/i, 409, 'Quem registrou os dados ou pediu a exceção não pode concluir. A decisão precisa ser de outra pessoa.', 'obligation_review_required'],
  [/invalid obligation measurement date/i, 400, 'A data de apuração vai do fim do período até hoje.', 'invalid_obligation'],
  [/obligation data missing|obligation factual result mismatch/i, 409, 'Confira a evidência e o resultado factual do período.', 'obligation_review_required'],
  [/obligation closed|waiver closed|obligation contract inactive/i, 409, 'Obrigação, exceção ou contrato encerrado.', 'obligation_closed'],
  [/invalid obligation|invalid waiver/i, 400, 'Confira a cláusula, os dados e a validade da exceção.', 'invalid_obligation'],
  [/implementation conflict/i, 409, 'O registro mudou. Recarregue antes de salvar.', 'implementation_conflict'],
  [/implementation dependency pending|implementation not ready/i, 409, 'Conclua as dependências e resolva impedimentos antes de avançar.', 'implementation_not_ready'],
  [/implementation closed|implementation already exists|implementation contract inactive/i, 409, 'Plano encerrado, já existente ou contrato inativo.', 'implementation_closed'],
  [/invalid implementation|implementation confirmation required/i, 400, 'Confira datas, responsável, evidência e confirmação humana.', 'invalid_implementation'],
  // Provider Qualification (docs/supabase-financial-provider-qualification.sql).
  [/qualification state conflict|qualification evidence conflict/i, 409, 'O registro mudou desde que você abriu. Recarregue e tente de novo.', 'qualification_conflict'],
  [/qualification requirements missing/i, 409, 'Há exigências sem evidência aceita e vigente nem exceção aprovada: a decisão de qualificar está indisponível.', 'qualification_requirements_missing'],
  [/qualification has exceptions/i, 409, 'Há exceção aprovada: a decisão possível é "qualificado com condições", com as condições descritas.', 'qualification_has_exceptions'],
  [/qualification already exists/i, 409, 'Já existe qualificação desta instituição para esta categoria e escopo.', 'qualification_exists'],
  [/qualification exception already open/i, 409, 'Já existe exceção pedida ou aprovada para esta exigência.', 'qualification_exception_open'],
  [/qualification exception closed|qualification closed/i, 409, 'Este registro já foi decidido ou está encerrado.', 'qualification_closed'],
  [/invalid qualification owner/i, 400, 'Responsável sem papel ou escopo para esta qualificação.', 'invalid_qualification_owner'],
  [/invalid qualification evidence review/i, 400, 'Informe o resultado e, para recusar, o motivo.', 'invalid_qualification_review'],
  [/invalid qualification (requirement|evidence|exception|transition)|invalid qualification/i, 400, 'Confira os campos: exigência aplicável, origem, referência, validade futura, motivo e estado permitido.', 'invalid_qualification'],
  // P1.4 Document Intelligence (docs/supabase-financial-document-intelligence.sql).
  [/extraction review conflict/i, 409, 'O fato mudou desde que você abriu. Recarregue e revise de novo.', 'extraction_conflict'],
  [/extraction closed/i, 409, 'Esta extração já foi concluída; inicie uma nova extração.', 'extraction_closed'],
  [/invalid extraction review/i, 400, 'Revisão inválida: só confirme valores presentes; rejeitar ou corrigir exige justificativa e, para corrigir, o valor do documento.', 'invalid_extraction_review'],
  [/invalid extraction fact/i, 400, 'Fato fora do schema do tipo de documento ou com formato inválido.', 'invalid_extraction_fact'],
  [/invalid extraction/i, 400, 'Confira documento, tipo de documento e leitor.', 'invalid_extraction'],
  [/opportunity result confirmation required/i, 400, 'Confirme a conclusão e descreva a ação humana.', 'opportunity_result_confirmation'],
  [/opportunity result unavailable/i, 409, 'A decisão não está disponível na negociação vinculada.', 'opportunity_result_unavailable'],
  [/opportunity rule version conflict|opportunity state conflict/i, 409, 'O registro mudou desde que você abriu. Recarregue e tente de novo.', 'opportunity_conflict'],
  [/invalid opportunity reviewer/i, 400, 'Revisor sem acesso: escolha administração ou gestão financeira com acesso à entidade; em revisão, só o revisor ou a administração conclui.', 'invalid_opportunity_reviewer'],
  [/invalid opportunity transition/i, 400, 'Transição não permitida ou dados incompletos (motivo do descarte, descrição da ação).', 'invalid_opportunity_transition'],
  [/invalid opportunity rule/i, 400, 'Parâmetros da regra inválidos ou ausentes: limiares financeiros são obrigatórios e definidos pela sua empresa.', 'invalid_opportunity_rule'],
  [/opportunity rfq requires confirmation/i, 400, 'Confirme a criação do rascunho de solicitação.', 'opportunity_rfq_confirmation'],
  [/opportunity rfq unavailable/i, 409, 'Rascunho de RFQ disponível só para oportunidade ativa de contrato e uma única vez.', 'opportunity_rfq_unavailable'],
  [/invalid opportunity filters|invalid opportunity evaluation/i, 400, 'Filtros de oportunidades inválidos.', 'invalid_opportunity_filters'],
  [/fee schedule already exists/i, 409, 'Já existe tarifa contratada para este serviço e unidade neste contrato; registre uma nova versão.', 'fee_schedule_exists'],
  [/fee schedule version conflict|fee review conflict/i, 409, 'O registro mudou desde que você abriu. Recarregue e tente de novo.', 'fee_conflict'],
  [/fee schedule effective date regression/i, 400, 'A nova versão não pode ter vigência anterior à versão atual.', 'fee_effective_regression'],
  [/fee schedule reason required/i, 400, 'Justifique a nova versão da tarifa contratada.', 'fee_reason_required'],
  [/fee contract version unavailable/i, 400, 'Versão do contrato inexistente: registre os termos do contrato antes da tarifa.', 'fee_contract_version'],
  [/invalid fee schedule/i, 400, 'Confira serviço, unidade, modelo de cobrança, taxa, faixas, mínimo/máximo, moeda e fonte.', 'invalid_fee_schedule'],
  [/fee observation conflict/i, 409, 'Já existe observação desta fonte e período com valores diferentes; registre a correção com outra referência.', 'fee_observation_conflict'],
  [/invalid fee observation source/i, 400, 'Origem não aceita: integrações automáticas ainda não existem; registre a fonte do documento.', 'invalid_fee_source'],
  [/invalid fee observation/i, 400, 'Confira serviço, unidade, moeda, período encerrado, valores e evidência.', 'invalid_fee_observation'],
  [/fee observation already verified/i, 409, 'Esta observação já foi verificada ou rejeitada.', 'fee_already_verified'],
  [/invalid fee verification|invalid fee review transition|invalid fee review/i, 400, 'Transição ou dados de revisão inválidos para o estado atual.', 'invalid_fee_review'],
  [/invalid fee filters/i, 400, 'Filtros de tarifas inválidos.', 'invalid_fee_filters'],
  [/value already realized/i, 409, 'Já há realização deste período; preserve a evidência e registre a correção como nova linha de base.', 'value_already_realized'],
  [/value observation incomplete/i, 400, 'Realização exige período encerrado, mesma moeda, cobertura completa e confirmação humana da evidência.', 'invalid_value_observation'],
  [/value not realizable/i, 409, 'Este registro não é uma estimativa negociada ativa e comparável.', 'value_not_realizable'],
  [/value not comparable/i, 400, 'Critérios econômicos desconhecidos ou diferentes impedem o cálculo.', 'value_not_comparable'],
  [/invalid value|value currency mismatch|value target version unavailable/i, 400, 'Confira a linha de base, os custos totais, a moeda, o período e a versão do contrato.', 'invalid_value'],
  [/graph root unavailable/i, 404, 'Item não encontrado ou sem acesso para a sua conta.', 'not_found'],
  [/invalid graph query/i, 400, 'Confira filtros e paginação.', 'invalid_graph_query'],
  // Policy & Approval Engine v2 (docs/supabase-financial-policy-engine.sql).
  [/policy assignment required/i, 409, 'A política da empresa define as etapas desta aprovação. Indique os aprovadores de cada etapa do plano.', 'policy_assignment_required'],
  [/policy approval not applicable/i, 409, 'Nenhuma política ativa exige etapas para esta operação. Use o pedido de aprovação simples, se quiser.', 'policy_not_applicable'],
  [/policy approvers required/i, 400, 'Cada etapa do plano precisa do número mínimo de aprovadores indicados.', 'policy_approvers_required'],
  [/policy approver ineligible/i, 400, 'Alguém indicado não cumpre o papel ou o escopo exigido pela etapa (por exemplo, tesouraria do grupo ou aprovador local da entidade).', 'policy_approver_ineligible'],
  [/policy justification required/i, 400, 'A política exige justificativa (ao menos 10 caracteres) para esta operação.', 'policy_justification_required'],
  [/policy plan too large/i, 409, 'O plano derivado tem etapas demais. Revise as políticas do grupo e da entidade.', 'policy_plan_too_large'],
  [/policy version not draft/i, 409, 'Só rascunhos podem ser ativados ou descartados. Versões ativadas são imutáveis.', 'policy_version_not_draft'],
  [/invalid policy exception/i, 400, 'Confira a exceção: regra do plano, motivo (10 a 2.000 caracteres) e evidências.', 'invalid_policy_exception'],
  [/policy exception already open/i, 409, 'Já existe uma exceção aberta ou aprovada para esta regra neste pedido.', 'policy_exception_open'],
  [/policy exception closed/i, 409, 'Esta exceção já foi decidida ou cancelada.', 'policy_exception_closed'],
  [/policy exception not found/i, 404, 'Exceção não encontrada ou sem acesso para a sua conta.', 'policy_exception_not_found'],
  [/segregation of duties/i, 403, 'Segregação de funções: esta pessoa não pode acumular este papel neste processo.', 'segregation_of_duties'],
  [/approver no longer eligible/i, 403, 'Seu papel ou acesso à entidade mudou e você não cumpre mais esta etapa. Peça a substituição do pedido.', 'approver_ineligible'],
  [/approval expired/i, 409, 'Este pedido passou da validade definida pela política.', 'approval_expired'],
  [/invalid delegation/i, 400, 'Delegação inválida: escolha outro membro, um período de até 90 dias que termine no futuro e um motivo.', 'invalid_delegation'],
  // Pagamentos realizados por operação (docs/supabase-financial-facility-payments.sql).
  [/payment conflict/i, 409, 'Já existe pagamento desta fonte e competência com valores diferentes; registre a correção como estorno e novo lançamento.', 'payment_conflict'],
  [/payment already verified/i, 409, 'Este pagamento já foi verificado ou rejeitado.', 'payment_already_verified'],
  [/invalid payment verification/i, 400, 'Informe a situação (verificado ou rejeitado) e o motivo; só pagamentos podem ser verificados.', 'invalid_payment_verification'],
  [/invalid payment/i, 400, 'Confira competência, data de pagamento (não futura), moeda da operação, ao menos um componente pago, fonte e evidência.', 'invalid_payment'],
  // Data Governance (docs/supabase-financial-data-governance.sql).
  [/retention class not configurable/i, 400, 'Esta classe de dado não aceita retenção automática configurável pela organização.', 'retention_class_not_configurable'],
  [/invalid retention period/i, 400, 'Prazo fora dos limites técnicos da classe.', 'invalid_retention_period'],
  [/invalid retention policy/i, 400, 'Confira prazo, motivo e referência da política.', 'invalid_retention_policy'],
  [/retention policy not draft/i, 409, 'Só rascunhos são ativados. Versões ativadas são imutáveis; crie uma nova versão.', 'retention_policy_not_draft'],
  [/retention policy not active/i, 409, 'Esta versão já foi substituída ou aposentada.', 'retention_policy_not_active'],
  [/invalid legal hold/i, 400, 'Hold inválido: escopo deve ser desta organização e o motivo ter de 10 a 1.000 caracteres.', 'invalid_legal_hold'],
  [/invalid export range/i, 400, 'Faixa de download inválida.', 'invalid_export_range'],
  [/export not available/i, 410, 'Este pacote não está disponível: ainda não ficou pronto, venceu ou falhou. Peça um novo export.', 'export_not_available'],
  [/invalid export/i, 400, 'Pedido de export inválido.', 'invalid_export'],
  // Workspace de visitante da Demo (docs/supabase-financial-demo-workspaces.sql).
  [/demo workspace quota exceeded/i, 429, 'Esta demonstração chegou ao limite de registros deste tipo. Use os registros existentes ou recomece em outro momento.', 'demo_workspace_quota'],
  [/organization offboarding/i, 409, 'A organização está em offboarding: novos acessos, exports e políticas estão bloqueados.', 'organization_offboarding'],
  [/invalid offboarding transition/i, 409, 'Esta ação não vale para o estado atual do offboarding.', 'invalid_offboarding_transition'],
  [/invalid offboarding/i, 400, 'Confira motivo, janela de retenção (0 a 3.650 dias) e referência da decisão.', 'invalid_offboarding'],
  [/legal hold active/i, 409, 'Há legal hold ativo: a exclusão fica suspensa até a liberação.', 'legal_hold_active'],
  [/tenant data remains/i, 409, 'Ainda há dados do tenant; a exclusão física não foi concluída.', 'tenant_data_remains'],
  // Enterprise SSO (docs/supabase-financial-sso.sql).
  [/invalid sso connection/i, 400, 'Conexão SSO inválida: protocolo, nome, URLs https e mapeamento com e-mail.', 'invalid_sso_connection'],
  [/sso connection active/i, 409, 'Conexão ativa não é editada. Desative, ajuste, teste e reative.', 'sso_connection_active'],
  [/sso connection incomplete/i, 409, 'Complete a conexão (provedor no broker, metadados; em OIDC, issuer e client_id) antes de testar ou ativar.', 'sso_connection_incomplete'],
  [/sso domain not verified/i, 409, 'Ligue à conexão um domínio verificado por DNS antes de testar ou ativar.', 'sso_domain_not_verified'],
  [/sso test login required/i, 409, 'Faça ao menos um login SSO bem-sucedido em modo de teste antes de ativar.', 'sso_test_login_required'],
  [/sso mock broker/i, 409, 'A conexão de teste (mock) nunca é ativada.', 'sso_mock_broker'],
  [/sso domain unavailable/i, 409, 'Este domínio não está disponível para esta organização.', 'sso_domain_unavailable'],
  [/sso domain already verified/i, 409, 'Este domínio já está verificado.', 'sso_domain_verified'],
  [/invalid sso domain/i, 400, 'Domínio inválido ou de e-mail pessoal.', 'invalid_sso_domain'],
  // Public API v1 & Webhooks (docs/supabase-financial-public-api.sql).
  [/invalid service account/i, 400, 'Conta de serviço inválida: nome, escopos do catálogo e, se restrita, entidades ativas do grupo.', 'invalid_service_account'],
  [/service account revoked/i, 409, 'Esta conta de serviço está revogada ou desativada.', 'service_account_revoked'],
  [/too many active credentials/i, 409, 'Cada conta de serviço tem no máximo duas credenciais ativas (para rotação). Revogue uma antes.', 'too_many_credentials'],
  [/invalid credential/i, 400, 'Credencial inválida: validade entre 1 e 365 dias.', 'invalid_credential'],
  [/invalid webhook/i, 400, 'Webhook inválido: use uma URL https pública (porta 443, sem usuário/senha) e eventos do catálogo.', 'invalid_webhook'],
  [/too many webhooks/i, 409, 'Limite de 10 webhooks ativos por organização atingido.', 'webhook_limit'],
  [/delivery not replayable/i, 409, 'Esta entrega ainda está em andamento.', 'delivery_not_replayable'],
  [/webhook disabled/i, 409, 'O webhook está desativado. Reative-o antes de reenviar.', 'webhook_disabled'],
  // Multi-entity (docs/supabase-financial-multi-entity.sql).
  [/legal entity change requires rpc/i, 409, 'A entidade de um processo só muda pela ação de reatribuição, que fica registrada na trilha.', 'entity_change_requires_rpc'],
  [/legal entity has active units/i, 409, 'Arquive antes as unidades ativas desta entidade.', 'entity_has_active_units'],
  [/legal entity already assigned/i, 409, 'Este contrato já tem entidade. Mudanças materiais de contrato são registradas como aditivo.', 'entity_already_assigned'],
  [/legal entity conflict/i, 409, 'Já existe uma entidade com este CNPJ no grupo.', 'entity_conflict'],
  [/invalid legal entity/i, 400, 'Entidade inválida, arquivada ou de outro grupo.', 'invalid_legal_entity'],
  [/invalid scope/i, 400, 'Escopo inválido: administradores são do grupo, e o escopo restrito exige ao menos uma entidade ativa.', 'invalid_scope'],
  [/member not found/i, 404, 'Membro não encontrado nesta organização.', 'member_not_found'],
  [/invalid currency/i, 400, 'Informe a moeda no código ISO de três letras (ex.: BRL).', 'invalid_currency'],
  // Contract Center v2 (docs/supabase-financial-contracts-v2.sql).
  [/contract version conflict/i, 409, 'Os termos deste contrato mudaram em outra sessão. Recarregue antes de gravar uma nova versão.', 'contract_version_conflict'],
  [/correction reason required/i, 400, 'Toda correção de termos já registrados precisa de justificativa; a versão anterior continua no histórico.', 'correction_reason_required'],
  [/invalid contract terms/i, 400, 'Confira os termos do contrato: algum campo está fora do formato aceito.', 'invalid_contract_terms'],
  [/empty amendment/i, 400, 'O aditivo precisa mudar termos, datas ou trazer um resumo do que mudou.', 'empty_amendment'],
  [/invalid amendment/i, 400, 'Confira os dados do aditivo.', 'invalid_amendment'],
  [/milestone closed/i, 409, 'Este marco já foi concluído ou cancelado.', 'milestone_closed'],
  [/milestone not found/i, 404, 'Marco não encontrado ou sem acesso para a sua conta.', 'milestone_not_found'],
  [/invalid milestone/i, 400, 'Confira o tipo, a data e a recorrência do marco.', 'invalid_milestone'],
  [/invalid owner/i, 400, 'O responsável precisa ser membro desta organização.', 'invalid_owner'],
  [/invalid contract/i, 400, 'Confira categoria, datas e entidade do contrato.', 'invalid_contract'],
  // Relationship & Portfolio (docs/supabase-financial-relationships-portfolio.sql).
  [/used limit exceeds approved/i, 400, 'O uso informado passa do limite aprovado registrado. Atualize o limite antes, se ele mudou.', 'used_limit_exceeds_approved'],
  [/schedule version conflict/i, 409, 'O cronograma mudou em outra sessão. Recarregue antes de registrar outro.', 'schedule_version_conflict'],
  [/resolution required/i, 400, 'Descreva como a issue foi resolvida.', 'resolution_required'],
  [/issue closed/i, 409, 'Esta issue já foi encerrada.', 'issue_closed'],
  [/issue not found/i, 404, 'Pendência não encontrada ou sem acesso para a sua conta.', 'issue_not_found'],
  [/contact not found/i, 404, 'Contato não encontrado ou sem acesso para a sua conta.', 'contact_not_found'],
  [/facility not found/i, 404, 'Operação não encontrada ou sem acesso para a sua conta.', 'facility_not_found'],
  [/guarantee not found/i, 404, 'Garantia não encontrada ou sem acesso para a sua conta.', 'guarantee_not_found'],
  [/invalid contact/i, 400, 'Confira nome, e-mail e telefone do contato.', 'invalid_contact'],
  [/invalid relationship/i, 400, 'Confira estado e categorias do relacionamento.', 'invalid_relationship'],
  [/invalid issue/i, 400, 'Confira os dados da issue.', 'invalid_issue'],
  [/invalid scorecard/i, 400, 'Modelo de avaliação inválido ou aposentado: confira critérios, pesos e escala.', 'invalid_scorecard'],
  [/invalid review/i, 400, 'Notas precisam estar entre zero e a escala de cada critério do modelo.', 'invalid_review'],
  [/invalid facility/i, 400, 'Confira tipo, valores, datas e moeda da operação.', 'invalid_facility'],
  [/invalid balance/i, 400, 'Confira a fotografia de saldo.', 'invalid_balance'],
  [/invalid schedule/i, 400, 'Confira as parcelas do cronograma (datas únicas e valores não negativos).', 'invalid_schedule'],
  [/invalid guarantee/i, 400, 'Confira tipo, valor e datas da garantia.', 'invalid_guarantee'],
  [/invalid invitation/i, 409, INVITE_INVALID_MESSAGE, 'invite_invalid'],
  // Reenvio de convite (docs/supabase-financial-invite-integrity.sql): convite
  // aberto é devolvido de novo; encerrado nunca é recriado em silêncio.
  // Manutenção escopada do pool da Demo (operador; nunca chamada pelo navegador).
  [/invalid demo workspace job|demo workspace not provisioning|demo workspace scope invalid/i, 409, 'Workspace de demonstração indisponível para manutenção.', 'demo_workspace_unavailable'],
  [/invite already accepted/i, 409, 'Esta instituição já aceitou o convite desta solicitação. Acompanhe a resposta na lista de convidados.', 'invite_already_accepted'],
  [/invite already declined/i, 409, 'Esta instituição recusou o convite desta solicitação. A recusa fica no histórico; não é possível convidá-la de novo nesta solicitação.', 'invite_already_declined'],
  [/invite closed/i, 409, 'O convite desta instituição expirou ou foi revogado. Não é possível reenviá-lo nesta solicitação.', 'invite_closed'],
  [/invite recipient required/i, 409, 'O convite já está restrito a um e-mail de contato. Cadastre de novo o e-mail de contato da instituição para reenviar.', 'invite_recipient_required'],
  [/fin_rfq_invites_rfq_id_provider_id_key/i, 409, 'Esta instituição já foi convidada para esta solicitação. Atualize e confira a lista de convidados.', 'invite_exists'],
  [/provider organization required/i, 400, 'Para aceitar um convite é preciso estar em uma organização do tipo instituição.', 'provider_org_required'],
  [/rfq is not receiving proposals/i, 409, 'Esta solicitação não está mais recebendo propostas.', 'rfq_closed'],
  [/invalid parent/i, 400, 'Só é possível responder a um comentário de primeiro nível que você consegue ler.', 'invalid_parent'],
  [/invalid mention/i, 400, 'Mencione somente membros desta organização.', 'invalid_mention'],
  [/invalid visibility/i, 400, 'Escolha uma visibilidade permitida para este objeto.', 'invalid_visibility'],
  [/invalid comment/i, 400, 'Escreva texto simples sem HTML, entre 1 e 4.000 caracteres.', 'invalid_comment'],
  [/comment conflict/i, 409, 'Este comentário já foi registrado com outra autoria ou objeto.', 'comment_conflict'],
  [/rfq revision conflict/i, 409, 'A RFQ mudou em outra sessão. Recarregue a versão atual antes de publicar.', 'rfq_revision_conflict'],
  [/rfq draft conflict/i, 409, 'Esta solicitação foi alterada em outra aba. Recarregue o rascunho antes de salvar.', 'rfq_draft_conflict'],
  [/invalid editor draft/i, 400, 'Rascunho inválido. Confira os campos da solicitação.', 'invalid_editor_draft'],
  [/draft conflict/i, 409, 'Este rascunho mudou em outra aba ou a proposta foi enviada. Atualize a página antes de continuar.', 'draft_conflict'],
  [/approval pending/i, 409, 'Já há uma aprovação em andamento para esta RFQ.', 'approval_pending'],
  [/rfq has a negotiation in progress/i, 409, 'Esta solicitação tem uma negociação em andamento. Encerre ou cancele a rodada antes de decidir.', 'negotiation_in_progress'],
  [/negotiation proposals must be linked/i, 409, 'A mesa de negociação está encerrada, mas a decisão ainda não foi preparada. Prepare a decisão na mesa antes de decidir.', 'negotiation_unlinked'],
  [/proposal is not part of the negotiation|negotiated offer is no longer/i, 409, 'Esta proposta não faz parte da negociação vigente ou mudou depois dela. Decida pela mesa de negociação.', 'negotiation_proposal'],
  [/split award is not available while the rfq has a negotiation/i, 409, 'Esta solicitação tem uma mesa de negociação aberta ou encerrada. Decida pela mesa ou cancele a rodada antes de fracionar.', 'negotiation_split_award'],
  [/negotiation decision in progress/i, 409, 'Outra decisão desta solicitação está em andamento. Tente novamente em instantes.', 'decision_in_progress'],
  [/approval required or stale|approval stale/i, 409, 'A aprovação está pendente ou ficou desatualizada após uma alteração. Solicite uma nova aprovação.', 'approval_stale'],
  [/approval not pending/i, 409, 'Esta aprovação já foi concluída.', 'approval_closed'],
  [/invalid approver|duplicate approver/i, 400, 'Escolha membros distintos desta organização, diferentes do solicitante.', 'invalid_approver'],
  [/approval comment required/i, 400, 'Informe um motivo ao rejeitar ou solicitar alterações.', 'comment_required'],
  [/decision already recorded/i, 409, 'Esta solicitação já tem uma decisão registrada.', 'decision_exists'],
  [/contract already registered/i, 409, 'Esta decisão já gerou um contrato.', 'contract_exists'],
  [/proposal not eligible/i, 409, 'Esta proposta não pode ser escolhida: ela precisa estar enviada e pertencer a esta solicitação.', 'proposal_not_eligible'],
  [/decided proposal/i, 409, 'Esta proposta não pode ser retirada porque já foi escolhida em uma decisão.', 'proposal_decided'],
  [/invalid transition/i, 409, 'Esta mudança de estado não é permitida a partir do estado atual.', 'invalid_transition'],
  [/invalid state/i, 409, 'A operação não é permitida no estado atual desta solicitação.', 'invalid_state'],
  [/invalid tax identifier/i, 400, 'O CNPJ informado não está em um formato aceito.', 'invalid_cnpj'],
  [/invalid revenue band/i, 400, 'A faixa de faturamento informada não é uma das opções aceitas.', 'invalid_revenue_band'],
  [/evidence url must use https/i, 400, 'A evidência regulatória precisa de um endereço https.', 'invalid_evidence_url'],
  [/authority and registry are required/i, 400, 'Informe a autoridade e o número de registro da evidência.', 'evidence_incomplete'],
  [/invalid check date/i, 400, 'A data de consulta da evidência não pode estar no futuro.', 'invalid_check_date'],
  [/invalid email/i, 400, 'Informe um e-mail válido para o convite.', 'invalid_email'],
  [/invalid role/i, 400, 'O papel informado não é um dos papéis aceitos.', 'invalid_role'],
  [/provider not found/i, 404, 'Instituição não encontrada nesta organização.', 'provider_not_found'],
  [/document type not allowed/i, 400, 'Tipo de arquivo não aceito. Envie PDF, JPG, PNG, XLSX ou DOCX.', 'document_type_not_allowed'],
  [/document too large/i, 413, 'O arquivo passa de 10 MB. Reduza o tamanho ou divida em partes.', 'document_too_large'],
  [/invalid document hash/i, 400, 'Não foi possível conferir a integridade do arquivo. Tente enviar de novo.', 'invalid_document_hash'],
  [/too many pending uploads/i, 429, 'Há muitos envios de arquivo em andamento. Aguarde a conclusão antes de enviar outros.', 'too_many_pending_uploads'],
  [/invalid document title/i, 400, 'Dê um nome ao documento, com pelo menos 2 caracteres.', 'invalid_document_title'],
  [/document not available/i, 409, 'Esta versão do documento ainda não terminou de ser enviada ou não existe.', 'document_not_available'],
  [/invalid document|invalid entity/i, 404, 'Documento não encontrado ou já removido.', 'document_not_found'],
  [/authentication required/i, 401, 'Sua sessão expirou. Entre de novo para continuar.', 'authentication_required'],
  [/buyer organization required/i, 403, 'Esta ação é da empresa compradora. Contas de instituição não podem executá-la.', 'buyer_org_required'],
  [/pilot access not allowed/i, 403, 'Esta organização ainda não foi liberada para o piloto. Fale com o time do Arandu.', 'pilot_access_not_allowed'],
  [/invalid approval action|invalid approval request/i, 400, 'Escolha aprovar, pedir alterações ou rejeitar, em um pedido que ainda está aberto.', 'invalid_approval_action'],
  [/invalid expected version/i, 400, 'Recarregue a página: a decisão precisa indicar a versão da proposta que você está vendo.', 'expected_version_required'],
  [/proposal version changed/i, 409, 'A instituição enviou uma versão nova desta proposta depois que você abriu a página. Nada foi registrado: confira as condições atualizadas e decida de novo.', 'proposal_version_changed'],
  [/deadlock detected|could not serialize/i, 409, 'Outra pessoa alterou esta solicitação ao mesmo tempo. Nada foi registrado: recarregue a página e tente de novo.', 'concurrent_update'],
  [/invalid draft revision|invalid draft/i, 409, 'O rascunho mudou em outra aba ou sessão. Recarregue a página antes de salvar.', 'draft_conflict'],
  [/invalid demand/i, 400, 'Confira os campos da necessidade: algum valor está fora do formato ou do intervalo aceito.', 'invalid_demand'],
  [/invalid terms version/i, 409, 'Os termos do piloto foram atualizados. Recarregue a página e aceite a versão atual.', 'terms_version_outdated'],
  [/invalid terms/i, 400, 'Confira as condições da proposta: algum valor está fora do formato ou do intervalo aceito.', 'invalid_terms'],
  [/invalid criteria/i, 400, 'Os pesos de decisão precisam ser números entre 0 e 100 em critérios comparáveis.', 'invalid_criteria'],
  [/invalid policy/i, 400, 'Política de aprovação inválida.', 'invalid_policy'],
  [/invalid preference|unknown event/i, 400, 'Este tipo de aviso não pode ser configurado.', 'invalid_preference'],
  [/invalid notification selection/i, 400, 'Selecione avisos da sua própria caixa de notificações.', 'invalid_notification_selection'],
  [/invalid profile document/i, 400, 'Vincule um documento do perfil desta empresa, já enviado e não removido.', 'invalid_profile_document'],
  [/invalid profile source/i, 400, 'Escolha uma origem do dado entre as opções do formulário.', 'invalid_source'],
  [/invalid profile field/i, 400, 'Campo do perfil inválido ou inexistente.', 'invalid_field_key'],
  [/invalid profile value/i, 400, 'Informe um valor de 1 a 500 caracteres, sem marcação HTML.', 'invalid_field_value'],
  [/invalid review period/i, 400, `O período de revisão precisa ficar entre ${MIN_REVIEW_DAYS} e ${MAX_REVIEW_DAYS} dias.`, 'invalid_review_period'],
  [/invalid passport usage/i, 400, 'Algum campo do perfil usado na solicitação não existe mais no perfil. Recarregue a página.', 'invalid_passport_usage'],
  [/immutable record/i, 409, 'Este registro é histórico e não pode ser alterado.', 'immutable_record'],
  [/invalid product/i, 400, 'Produto não suportado. O Arandu cobre crédito empresarial e adquirência.', 'invalid_product'],
  [/invalid period|invalid date/i, 400, 'Informe datas válidas: o fim precisa ser depois do início.', 'invalid_period'],
  [/invalid search/i, 400, 'Informe uma busca de 2 a 100 caracteres.', 'invalid_search'],
  [/invite secret unavailable|invite unavailable/i, 409, 'Este convite não está mais disponível. Peça um novo link à empresa.', 'invite_unavailable'],
  [/rfq not found/i, 404, 'Solicitação não encontrada nesta organização. Ela pode ter sido cancelada ou você não tem acesso.', 'rfq_not_found'],
  [/proposal not found/i, 404, 'Proposta não encontrada ou sem acesso para a sua instituição.', 'proposal_not_found'],
  [/approval not found/i, 404, 'Pedido de aprovação não encontrado. Ele pode ter sido cancelado.', 'approval_not_found'],
  [/decision not found/i, 404, 'Decisão não encontrada. Registre a decisão antes de cadastrar o contrato.', 'decision_not_found'],
  [/contract not found/i, 404, 'Contrato não encontrado nesta organização.', 'contract_not_found'],
  [/object not found|unknown entity|not found/i, 404, 'Item não encontrado ou sem acesso para a sua conta.', 'not_found'],
  [/invalid organization|invalid context/i, 403, 'Esta organização não está disponível para a sua conta.', 'invalid_organization'],
  [/mfa required/i, 403, 'Confirme o segundo fator de autenticação para abrir o console operacional.', 'mfa_required'],
  [/lookup required|invalid lookup/i, 400, 'Informe um request ID ou um identificador de entidade válido.', 'invalid_lookup'],
  [/task idempotency immutable/i, 409, 'A chave de criação da tarefa não pode ser alterada depois de usada.', 'idempotency_key_reused'],
  [/invalid task assignee/i, 403, 'Responsável indisponível para esta tarefa.', 'task_assignee_unavailable'],
  [/(?:scenario|version) unavailable/i, 404, 'Cenário ou versão indisponível.', 'lab_not_found'],
  [/scenario changed/i, 409, 'O cenário mudou. Reabra o histórico antes de salvar novamente.', 'lab_conflict'],
  [/version limit/i, 422, 'O cenário atingiu o limite de versões. Duplique a versão para continuar.', 'lab_version_limit'],
  [/forbidden/i, 403, 'Sua conta não tem permissão para esta operação nesta organização.', 'forbidden']
];

export async function upstream(promise) {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error?.status === 404 && ['PGRST202', 'PGRST205'].includes(error?.details?.code)) {
      throw new HttpError(503, 'O serviço precisa de uma atualização de configuração. Tente novamente mais tarde.', 'schema_incompatible');
    }
    const raw = String(error?.details?.message || error?.message || '');
    for (const [pattern, status, message, code] of UPSTREAM_MESSAGES) {
      if (pattern.test(raw)) throw new HttpError(status, message, code);
    }
    throw error;
  }
}

/** Organização declarada pelo cliente só vale depois de confirmada no banco. */
export async function memberOrganization(token, organizationId, kinds = null, options = {}) {
  const id = requireUuid(organizationId, 'organization_id');
  const rows = await rest(token, `fin_organizations?select=id,legal_name,trade_name,kind,country,sector,revenue_band&id=eq.${id}&limit=1`, options);
  const organization = rows?.[0];
  // RLS já devolve vazio para organização de terceiro: nada a distinguir aqui.
  if (!organization) throw new HttpError(403, 'Organização não disponível para esta conta.', 'organization_forbidden');
  if (kinds && !kinds.includes(organization.kind)) throw new HttpError(400, 'Tipo de organização incompatível com a operação.', 'organization_kind');
  return organization;
}

export async function loadRfq(token, rfqId) {
  const id = requireUuid(rfqId, 'rfq_id');
  const rows = await rest(token, `fin_rfqs?select=*&id=eq.${id}&limit=1`);
  if (!rows?.length) throw new HttpError(404, 'RFQ não encontrada.', 'rfq_not_found');
  return rows[0];
}

