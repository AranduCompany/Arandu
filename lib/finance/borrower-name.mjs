// Quem a instituição lê como solicitante é a organização; a empresa do grupo em que a solicitação nasce não aparece para ela
// (ARA-51). Quem analisa crédito precisa saber quem vai dever, então a tela da empresa diz quando esse nome falta no texto.
const fold = (text) => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ').trim();

/** Nome da organização como a instituição o vê. */
export const seenAs = (organization) => String(organization?.trade_name ?? '').trim() || organization?.legal_name || 'sua organização';

/**
 * Empresa da solicitação que a instituição não consegue identificar pelo que recebe. Nulo quando é a própria organização,
 * quando a solicitação é do grupo ou quando o título ou o contexto já a citam.
 * @returns {{seen: string, name: string}|null}
 */
export function hiddenBorrower({ organization, entity = null, title = '', description = '' }) {
  if (!entity) return null;
  const names = [entity.legal_name, entity.short_name].map(fold).filter(Boolean);
  if (names.some((name) => name === fold(organization?.legal_name) || name === fold(organization?.trade_name))) return null;
  const text = ` ${fold(`${title} ${description}`)} `;
  if (names.some((name) => text.includes(name))) return null;
  return { seen: seenAs(organization), name: entity.legal_name || entity.short_name };
}

export const hiddenBorrowerText = ({ seen, name }) => `As instituições leem ${seen} como solicitante. ${name}, a empresa desta solicitação, não é citada para elas.`;
/** Frase que entra no contexto, a pedido da pessoa. */
export const borrowerLine = ({ name }) => `Empresa que contrata: ${name}${name.endsWith('.') ? '' : '.'}`;
