// Explorador de evidências de uma investigação econômica (ARA-31).
//
// Índice cruzado das etapas gravadas: quais fontes sustentam o quê, que metodologias foram aplicadas, que
// lacunas existem e o que está sob premissas anteriores. Pura e determinística: não calcula valor, não escolhe
// ferramenta, não decide suficiência (isso é do servidor) e não completa o que a etapa não registrou.
// A ausência de fonte ou de metodologia numa etapa fica visível como ausência; nunca vira "sem lacunas".

export const BASIS_ORDER = Object.freeze(['observed', 'declared', 'computed', 'simulated', 'inferred', 'unspecified']);
export const BASIS_GROUP_LABEL = Object.freeze({
  observed: 'Observadas', declared: 'Declaradas', computed: 'Calculadas', simulated: 'Simuladas', inferred: 'Inferidas', unspecified: 'Sem natureza declarada'
});

// Nome legível e o que a metodologia garante (ou não). Só o que o próprio motor declara; identificador desconhecido
// aparece como "Metodologia registrada", sem descrição inventada.
export const METHODOLOGY_INFO = Object.freeze({
  'realized-payments-v1': ['Pagamentos realizados', 'Só o que foi lançado e comprovado; cronograma declarado e serviço projetado ficam à parte.'],
  'realized-payments-v2': ['Pagamentos realizados', 'Só o que foi lançado e comprovado; cronograma declarado e serviço projetado ficam à parte. Na comparação do mês, pagamento desfeito e o estorno dele não contam.'],
  'payment-divergence-v1': ['Divergências de pagamento', 'Compara o pagamento lançado com a parcela declarada; uma diferença não prova cobrança indevida nem inadimplência.'],
  'payment-divergence-v2': ['Divergências de pagamento', 'Compara o pagamento lançado com a parcela declarada; pagamento desfeito e o estorno dele não contam. Uma diferença não prova cobrança indevida nem inadimplência.'],
  'financial-performance-v1': ['Custo pago e comparação de janelas', 'Custo pago por componente e comparação entre duas janelas iguais; principal amortizado não é custo e componente não informado não vira zero.'],
  'financial-cost-observed-v1': ['Custos financeiros observados', 'Só o que está lançado; o que não tem lançamento aparece como não registrado, nunca como zero.'],
  'liquidity-commitments-v1': ['Compromissos futuros e liquidez', 'Parcelas datadas; componente não informado fica em branco, não zero, e o total mensal é o conhecido, não o serviço completo.'],
  'projected-debt-service-composition-v1': ['Serviço projetado da dívida', 'Compõe os resultados dos motores de CDI e IPCA e o principal declarado; cada operação entra por um só canal.'],
  'projected-debt-service-composition-v2': ['Serviço projetado da dívida', 'Consolida cada operação em um só canal, em centavos inteiros. O vencimento contratual determina quais parcelas entram no horizonte.'],
  'fx-translation-v1': ['Tradução cambial de dívida em dólar', 'Traduz saldo e principal declarado em dólar para reais pela taxa conhecida no corte; outras moedas ficam sem tradução.'],
  'covenant-ebitda-sensitivity-v1': ['Sensibilidade do covenant ao EBITDA', 'Efeito de um choque declarado no EBITDA sobre o índice; EBITDA e denominador são valores declarados e a conformidade não é decidida.'],
  'covenant-stress-di-v1': ['Margem do covenant sob choque de DI', 'Margem no cenário observado e no alternativo; a fórmula do índice é premissa declarada e a conformidade não é decidida.'],
  'economic-di-service-impact-v2': ['Impacto do CDI no serviço da dívida', 'Parcela em cada cenário, decomposta em juros e principal, na convenção de 252 dias úteis.'],
  'economic-ipca-service-impact-v1': ['Impacto do IPCA no serviço da dívida', 'Dívida corrigida por inflação numa convenção única e nomeada; sem cobertura contratual não há número presumido.'],
  'economic-twin-di-exposure-v2': ['Exposição ao DI na data de corte', 'Retrato reproduzível das exposições ao DI; não grava nem calcula impacto.'],
  'economic-twin-di-exposure-v3': ['Exposição ao DI na data de corte', 'Retrato reproduzível das exposições ao DI; operação contratada que ainda não começou fica fora do total, com a data. Não grava nem calcula impacto.'],
  'economic-twin-ipca-exposure-v1': ['Exposição à inflação na data de corte', 'Classifica a cobertura contratual da exposição e monta a agenda restante; cobertura insuficiente é um estado, não um número.'],
  'economic-impact-read-v1': ['Leitura econômica integrada', 'Impacto no serviço da dívida das exposições ao DI a partir do CDI observado e de um choque declarado.'],
  'debt-concentration-v1': ['Concentração de dívida e vencimentos', 'Saldo registrado e vencimento final declarado; não é fluxo de amortização nem projeção de caixa, e moedas diferentes não se somam.'],
  'capital-structure-declared-v1': ['Estrutura de capital', 'Composição por tipo de taxa e moeda e concentração temporal do principal declarado; sem juros e sem recomendação.'],
  'declared-principal-schedule-v1': ['Cronograma de principal declarado', null],
  'refinancing-breakeven-v1': ['Taxa de equilíbrio do refinanciamento', 'Taxa mensal da alternativa em que a comparação nominal fica igual; depende das condições escritas pela pessoa e não é oferta nem previsão.'],
  'scenario-board-v1': ['Quadro de cenários', 'Resultados lado a lado, agrupados por natureza e sem total entre canais; cada resultado vem de um motor próprio.'],
  'economic-mission-plan-v1': ['Plano de missão supervisionada', 'Plano fechado; a única ação executável é criar uma tarefa interna de revisão, e só depois de aprovação humana.'],
  'structured-credit-v1': ['Crédito estruturado', 'Simulação em centavos exatos sobre as condições escritas pela pessoa.'],
  'comparison-context-v1': ['Comparação factual', 'Diferenças verificáveis; o Arandu não recomenda provedor.']
});

export const methodologyLabel = (id) => METHODOLOGY_INFO[id]?.[0] ?? 'Metodologia registrada';
export const methodologyNote = (id) => METHODOLOGY_INFO[id]?.[1] ?? null;

const basisOf = (value) => (BASIS_ORDER.includes(value) && value !== 'unspecified' ? value : 'unspecified');
const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);
const bySeq = (a, b) => a - b;

/**
 * @param {{ investigation?: { premises_version?: number }, steps?: object[] }} detail resposta de detalhe do servidor
 * @returns índice com `summary`, `sources`, `methodologies`, `gaps`, `without_result` e `outdated`; sempre as mesmas chaves.
 */
export function buildEvidenceIndex(detail) {
  const steps = (Array.isArray(detail?.steps) ? detail.steps : []).filter((step) => step && Number.isInteger(step.seq));
  const current = detail?.investigation?.premises_version;
  const sources = new Map(), methodologies = new Map(), gaps = new Map();
  const withoutResult = [], outdated = [], withoutSources = [];

  for (const step of steps) {
    const isOutdated = Number.isInteger(current) && step.premises_version !== current;
    if (isOutdated) outdated.push({ seq: step.seq, tool: step.tool });
    if (step.status !== 'ok') withoutResult.push({ seq: step.seq, tool: step.tool, status: step.status ?? null });

    let cited = 0;
    for (const source of Array.isArray(step.sources) ? step.sources : []) {
      const label = text(source?.label);
      if (!label) continue;
      cited += 1;
      const basis = basisOf(source.basis);
      const key = text(source.source_id) ?? `${basis}|${label}|${text(source.href) ?? ''}`;
      const item = sources.get(key) ?? { key, label, basis, href: text(source.href), methodology: text(source.methodology), collected_at: text(source.collected_at), status: text(source.status), seqs: new Set(), current_seqs: new Set() };
      // A coleta mais recente prevalece; fonte sem data fica sem data.
      if (text(source.collected_at) && (!item.collected_at || text(source.collected_at) > item.collected_at)) item.collected_at = text(source.collected_at);
      item.seqs.add(step.seq);
      if (!isOutdated) item.current_seqs.add(step.seq);
      sources.set(key, item);
    }
    if (!cited) withoutSources.push({ seq: step.seq, tool: step.tool });

    for (const id of Array.isArray(step.methodologies) ? step.methodologies : []) {
      const key = text(id);
      if (!key) continue;
      const item = methodologies.get(key) ?? { id: key, label: methodologyLabel(key), note: methodologyNote(key), seqs: new Set() };
      item.seqs.add(step.seq);
      methodologies.set(key, item);
    }

    for (const gap of Array.isArray(step.coverage_gaps) ? step.coverage_gaps : []) {
      const key = text(gap);
      if (!key) continue;
      const item = gaps.get(key) ?? { text: key, seqs: new Set(), current_seqs: new Set() };
      item.seqs.add(step.seq);
      if (!isOutdated) item.current_seqs.add(step.seq);
      gaps.set(key, item);
    }
  }

  const finish = (item) => ({ ...item, seqs: [...item.seqs].sort(bySeq), ...(item.current_seqs ? { current_seqs: [...item.current_seqs].sort(bySeq) } : {}) });
  const sourceList = [...sources.values()].map(finish).sort((a, b) => BASIS_ORDER.indexOf(a.basis) - BASIS_ORDER.indexOf(b.basis) || a.label.localeCompare(b.label, 'pt-BR') || a.key.localeCompare(b.key));
  const methodologyList = [...methodologies.values()].map(finish).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR') || a.id.localeCompare(b.id));
  const gapList = [...gaps.values()].map(finish).sort((a, b) => a.seqs[0] - b.seqs[0] || a.text.localeCompare(b.text, 'pt-BR'));
  const byBasis = Object.fromEntries(BASIS_ORDER.map((basis) => [basis, sourceList.filter((s) => s.basis === basis).length]));
  const bySequence = (a, b) => a.seq - b.seq;

  return {
    summary: {
      steps: steps.length,
      with_result: steps.filter((step) => step.status === 'ok').length,
      sources: sourceList.length,
      by_basis: byBasis,
      methodologies: methodologyList.length,
      gaps: gapList.length,
      outdated_steps: outdated.length
    },
    sources: sourceList,
    methodologies: methodologyList,
    gaps: gapList,
    without_result: withoutResult.sort(bySequence),
    without_sources: withoutSources.sort(bySequence),
    outdated: outdated.sort(bySequence)
  };
}

/** "etapa 3", "etapas 2 e 5", "etapas 1, 2 e 4": referências curtas para a tela. */
export function stepRefs(seqs) {
  const list = [...new Set(seqs ?? [])].filter(Number.isInteger).sort(bySeq);
  if (!list.length) return '';
  if (list.length === 1) return `etapa ${list[0]}`;
  return `etapas ${list.slice(0, -1).join(', ')} e ${list.at(-1)}`;
}

/** Frase de abertura do explorador: só contagens do que está registrado, sem juízo de suficiência. */
export function evidenceSummaryText(index) {
  const s = index?.summary;
  if (!s || !s.steps) return 'Ainda não há etapas registradas; sem etapas não há evidência a explorar.';
  const parts = [`${s.steps} etapa${s.steps > 1 ? 's' : ''} registrada${s.steps > 1 ? 's' : ''}`, `${s.sources} fonte${s.sources === 1 ? '' : 's'}`, `${s.methodologies} metodologia${s.methodologies === 1 ? '' : 's'}`, `${s.gaps} lacuna${s.gaps === 1 ? '' : 's'} distinta${s.gaps === 1 ? '' : 's'}`];
  return `${parts.join(' · ')}.`;
}
