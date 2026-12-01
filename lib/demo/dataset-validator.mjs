// Validador declarativo do conjunto de dados da demonstração (scripts/demo/dataset.mjs).
//
// Função pura, sem I/O e sem dependência: recebe o objeto do dataset e devolve a
// lista de violações (vazia = válido). Roda antes de qualquer escrita, em testes e
// em preparação fria, e separa a preparação dos dados da comprovação operacional
// (ARA-12). Não substitui o seed real pela API: só garante que o insumo é coerente.
//
// Cobre: dados exclusivamente sintéticos (e-mails em domínio reservado, sem CPF/CNPJ),
// chaves estrangeiras (personas, RFQs, contratos, instituições) e invariantes de
// negócio simples (vencedor convidado e com proposta, valor coberto, pesos válidos).

export const RESERVED_EMAIL_SUFFIXES = Object.freeze(['.example', '.invalid', '.test']);
const EMAIL_RE = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g;
const CPF_RE = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/;
const CNPJ_RE = /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/;

// Chaves de contrato válidas: uma RFQ com `contract` gravado pela decisão.
const CONTRACT_KEYS_FROM_RFQ = (data) => new Set(
  [data.RFQ_WORKING_CAPITAL_CURRENT, data.RFQ_ACQUIRING].map((rfq) => rfq.key)
);

function* strings(value, path = '$') {
  if (typeof value === 'string') yield [path, value];
  else if (Array.isArray(value)) for (const [i, item] of value.entries()) yield* strings(item, `${path}[${i}]`);
  else if (value && typeof value === 'object') for (const [k, item] of Object.entries(value)) yield* strings(item, `${path}.${k}`);
}

function rfqsOf(data) {
  return [data.RFQ_WORKING_CAPITAL_CURRENT, data.RFQ_ACQUIRING, data.RFQ_CREDIT, data.RFQ_OPEN, data.RFQ_DRAFT].filter(Boolean);
}

/** Valida o dataset. Retorna array de strings (cada uma descreve uma violação). */
export function validateDataset(data) {
  const errors = [];
  const fail = (msg) => errors.push(msg);
  if (!data || typeof data !== 'object') return ['dataset_missing'];

  const personas = new Set([...Object.keys(data.BUYERS || {}), ...Object.keys(data.PROVIDERS || {})]);
  const institutions = new Set(Object.keys(data.PROVIDERS || {}));
  const buyers = new Set(Object.keys(data.BUYERS || {}));
  if (!buyers.size) fail('buyers_missing');
  if (!institutions.size) fail('providers_missing');

  // 1. Dados sintéticos: nenhum e-mail fora de domínio reservado; nenhum CPF/CNPJ.
  for (const [path, text] of strings(data)) {
    for (const match of text.matchAll(EMAIL_RE)) {
      const domain = match[0].split('@')[1].toLowerCase();
      if (!RESERVED_EMAIL_SUFFIXES.some((suffix) => domain.endsWith(suffix))) fail(`real_email_domain:${path}`);
    }
    if (CPF_RE.test(text)) fail(`cpf_like:${path}`);
    if (CNPJ_RE.test(text)) fail(`cnpj_like:${path}`);
  }

  // 2. Personas: chave em BUYERS/PROVIDERS, e-mail único.
  const emails = [...Object.values(data.BUYERS || {}), ...Object.values(data.PROVIDERS || {})].map((p) => p.email).filter(Boolean);
  if (new Set(emails).size !== emails.length) fail('persona_email_duplicate');

  // 3. RFQs: chave única, convidados válidos, vencedor convidado e com proposta.
  const rfqs = rfqsOf(data);
  const keys = rfqs.map((rfq) => rfq.key);
  if (new Set(keys).size !== keys.length) fail('rfq_key_duplicate');
  for (const rfq of rfqs) {
    const invited = new Set(rfq.invited || []);
    for (const inst of invited) if (!institutions.has(inst)) fail(`rfq_invited_unknown:${rfq.key}:${inst}`);
    for (const inst of Object.keys(rfq.proposals || {})) {
      if (!invited.has(inst)) fail(`proposal_not_invited:${rfq.key}:${inst}`);
    }
    for (const inst of Object.keys(rfq.draftOnly || {})) if (!invited.has(inst)) fail(`draft_not_invited:${rfq.key}:${inst}`);
    for (const inst of Object.keys(rfq.liveProposal || {})) if (!invited.has(inst)) fail(`live_not_invited:${rfq.key}:${inst}`);
    if (rfq.winner) {
      if (!invited.has(rfq.winner)) fail(`winner_not_invited:${rfq.key}`);
      const versions = rfq.proposals?.[rfq.winner];
      if (!versions?.length) fail(`winner_without_proposal:${rfq.key}`);
      const last = versions?.at(-1)?.terms;
      const amount = rfq.demand?.amount;
      if (last && amount && Number(last.offered_amount) < Number(amount)) fail(`winner_amount_below_demand:${rfq.key}`);
    }
    if (rfq.weights) {
      const values = Object.values(rfq.weights);
      if (values.some((v) => !Number.isFinite(v) || v < 0)) fail(`weight_invalid:${rfq.key}`);
      if (!(values.reduce((a, b) => a + b, 0) > 0)) fail(`weight_sum_zero:${rfq.key}`);
    }
    if (!Number.isInteger(rfq.start) || !Number.isInteger(rfq.deadline)) fail(`rfq_dates_invalid:${rfq.key}`);
  }

  // 4. Contratos: só existem para RFQs com decisão; referências do ciclo de vida devem apontá-los.
  const contractKeys = CONTRACT_KEYS_FROM_RFQ(data);
  const lifecycle = data.LIFECYCLE || {};
  const refContract = (where, key) => { if (key && !contractKeys.has(key)) fail(`contract_unknown:${where}:${key}`); };
  refContract('implementation', lifecycle.implementation?.contract);
  refContract('performance', lifecycle.performance?.contract);
  refContract('fees', lifecycle.fees?.contract);
  refContract('value', lifecycle.value?.contract);
  refContract('facility', lifecycle.facility?.contract);
  for (const [i, row] of (lifecycle.spend || []).entries()) refContract(`spend[${i}]`, row.contract);
  if (lifecycle.existingContract) {
    if (!institutions.has(lifecycle.existingContract.provider)) fail('existing_contract_provider_unknown');
    if (!buyers.has(lifecycle.existingContract.by) && !personas.has(lifecycle.existingContract.by)) fail('existing_contract_by_unknown');
  }
  if (lifecycle.facility && !institutions.has(lifecycle.facility.provider)) fail('facility_provider_unknown');
  if (lifecycle.qualification && !institutions.has(lifecycle.qualification.provider)) fail('qualification_provider_unknown');

  // 5. Pessoas referenciadas em tarefas, documentos e comentários existem.
  const checkPersona = (where, key) => { if (key && !personas.has(key)) fail(`persona_unknown:${where}:${key}`); };
  for (const task of data.TASKS || []) {
    checkPersona('task.assignee', task.assignee);
    checkPersona('task.reassignTo', task.reassignTo);
  }
  for (const doc of data.DOCUMENTS || []) checkPersona('document.as', doc.as);
  for (const [name, value] of Object.entries(data.COMMENTS || {})) {
    if (Array.isArray(value) && typeof value[0] === 'string') checkPersona(`comment.${name}`, value[0]);
    else if (Array.isArray(value)) {
      for (const row of value) {
        checkPersona(`comment.${name}.author`, row[0]);
        for (const mention of row[2] || []) checkPersona(`comment.${name}.mention`, mention);
      }
    }
  }

  return errors;
}
