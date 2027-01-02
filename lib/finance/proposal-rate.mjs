// A taxa de uma proposta de crédito como a instituição a declarou: prefixada ao mês, índice mais spread ao ano, ou percentual do CDI. Módulo pequeno e puro,
// usado por toda tela que resume uma proposta: mostrar só a taxa mensal faz um crédito em CDI parecer prefixado, ou sem taxa.
const NAMES = Object.freeze({ cdi: 'CDI', ipca: 'IPCA', selic: 'Selic', tr: 'TR', outro: 'outro indexador' });
const given = (value) => value !== null && value !== undefined && value !== '';
export const indexName = (index) => NAMES[index] ?? String(index);
const pct = (value) => `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`;
const indexed = (terms) => given(terms?.index) && terms.index !== 'pre';
const ofCdi = (terms) => terms?.index === 'cdi' && given(terms.index_percentage);
/** A taxa indexada está definida: índice com spread, ou percentual do CDI (com ou sem spread). */
export const indexedRateGiven = (terms) => indexed(terms) && (given(terms.index_spread) || ofCdi(terms));

/** Forma curta: "CDI + 3,2% a.a.", "110% do CDI" ou "1,45% a.m.". Nulo quando nada foi declarado. */
export function proposalRate(terms) {
  if (ofCdi(terms)) return `${pct(terms.index_percentage)} do CDI${Number(terms.index_spread) ? ` + ${pct(terms.index_spread)} a.a.` : ''}`;
  if (indexed(terms)) return `${indexName(terms.index)}${given(terms.index_spread) ? ` + ${pct(terms.index_spread)} a.a.` : ''}`;
  return given(terms?.interest_rate_month) ? `${pct(terms.interest_rate_month)} a.m.` : null;
}

/** Forma completa: diz também a taxa mensal que a instituição informou junto do índice e o que falta para a taxa ficar definida. */
export function proposalRateText(terms) {
  const month = given(terms?.interest_rate_month);
  if (indexed(terms)) return [`${proposalRate(terms)}${indexedRateGiven(terms) ? '' : ', spread não informado'}`, month ? `${pct(terms.interest_rate_month)} a.m. informada` : null].filter(Boolean).join(' · ');
  if (!month && given(terms?.index_spread)) return `spread de ${pct(terms.index_spread)} a.a., indexador não informado`;
  return proposalRate(terms);
}

/**
 * Campo de taxa em branco que a própria proposta dispensa: a mensal quando a taxa indexada já está definida, e o spread numa prefixada ou em
 * percentual do CDI. O percentual em branco nunca falta: quem não o declara oferta por spread.
 */
export function rateFieldIdle(key, terms) {
  if (given(terms?.[key])) return false;
  if (key === 'index_percentage') return true;
  return key === 'interest_rate_month' ? indexedRateGiven(terms) : key === 'index_spread' && (terms?.index === 'pre' || ofCdi(terms));
}
