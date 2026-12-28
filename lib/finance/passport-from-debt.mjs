// O que a carteira já tem e o Perfil financeiro pede (ARA-34): bancos, linhas contratadas e vencimentos finais das operações ativas.
// Função pura sobre a estrutura da dívida. Só monta o texto; quem confere, muda e grava é a pessoa, e nada vai a uma instituição daqui.
//   * saldo não entra no texto: muda todo mês, e o valor da dívida tem campo próprio, com data;
//   * operação sem o dado, ou com o vencimento já passado, fica fora do texto e é dita pelo nome.
import { brDay } from './format.mjs';

export const FROM_DEBT = Object.freeze(['bancos_relacionamento', 'linhas_credito_contratadas', 'calendario_vencimentos']);
const LIMIT = 500;
const NO_INSTITUTION = 'Instituição não informada';
const LIST = new Intl.ListFormat('pt-BR', { type: 'conjunction' });
const byName = (a, b) => a.localeCompare(b, 'pt-BR');

/** Junta até caber no campo. O que não coube é contado no próprio texto. */
function fitted(parts) {
  for (let kept = parts.length; kept > 0; kept -= 1) {
    const text = `${parts.slice(0, kept).join('; ')}${kept < parts.length ? `; e mais ${parts.length - kept}` : ''}`;
    if (text.length <= LIMIT) return text;
  }
  return '';
}

/**
 * @param {string} key campo do catálogo do perfil
 * @param {object|null} structure buildDebtStructure
 * @returns {{ text:string|null, operations:number, left:string[] }|null} `left`: o que ficou fora, em frases; nulo quando o campo não vem da dívida ou ela não foi lida
 */
export function fromDebt(key, structure) {
  if (!FROM_DEBT.includes(key) || !Array.isArray(structure?.operations)) return null;
  const all = structure.operations, gone = (row) => Boolean(row.maturity_on && row.maturity_on < structure.as_of);
  const said = (rows, why) => (rows.length ? [`Fora do texto: ${LIST.format(rows.map((row) => row.operation))}, ${why}.`] : []);
  const past = said(all.filter(gone), 'com o vencimento já passado'), live = all.filter((row) => !gone(row));
  const place = (row) => (row.institution && row.institution !== NO_INSTITUTION ? row.institution : null);
  if (key === 'bancos_relacionamento') {
    const names = [...new Set(live.map(place).filter(Boolean))].sort(byName);
    return { text: names.length ? fitted([LIST.format(names)]) || fitted(names) : null, operations: live.length, left: [...past, ...said(live.filter((row) => !place(row)), 'sem instituição informada')] };
  }
  const dated = [...live.filter((row) => row.maturity_on)].sort((a, b) => a.maturity_on.localeCompare(b.maturity_on) || byName(a.operation, b.operation));
  const undated = live.filter((row) => !row.maturity_on);
  if (key === 'linhas_credito_contratadas') {
    const text = fitted([...dated, ...undated].map((row) => [row.operation, place(row), row.maturity_on ? `até ${brDay(row.maturity_on)}` : null].filter(Boolean).join(', ')));
    return { text: text || null, operations: live.length, left: past };
  }
  return { text: fitted(dated.map((row) => `${brDay(row.maturity_on)}: ${row.operation}`)) || null, operations: dated.length, left: [...past, ...said(undated, 'sem vencimento informado')] };
}
