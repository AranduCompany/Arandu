// Do choque do CDI ao covenant (ARA-51): o que o resultado de Juros oferece a seguir, conforme as cláusulas registradas.
// Pura. Não calcula índice nem diz se a empresa cumpre: só evita mandar a pessoa a uma conta que o CDI não muda.
import { COMBINED_MAX_ALTERNATIVES } from './economic-combined-scenario.mjs';

const listed = (titles) => titles.map((title) => `“${title}”`).join(', ').replace(/, ([^,]*)$/, ' e $1');
/** '1.0000' vira '1'; '-0.5000' vira '-0,5'. */
const plain = (value) => String(Number(String(value).replace(',', '.'))).replace('.', ',');
export const shockText = (value) => `${Number(String(value).replace(',', '.')) > 0 ? '+' : ''}${plain(value)} p.p.`;

/**
 * @param {{covenants:string[]|null, clauses?:{title:string, factor:string|null}[]|null, unit_clauses?:object[]|null, company_clauses?:object[]|null}|null} factors o que está registrado; null = não consultado.
 * @param {(string|number)[]} shocks choques calculados, em pontos percentuais.
 * @returns {{kind:'bring', text:string, label:string, shocks:string[], title:string|null}|{kind:'register'|'none', text:string}|null}
 */
export function covenantShockStep(factors, shocks) {
  const all = [...new Set(shocks.map(plain))].filter((value) => value !== '0'), moved = all.slice(0, COMBINED_MAX_ALTERNATIVES), left = all.slice(COMBINED_MAX_ALTERNATIVES);
  if (!moved.length) return null;
  if (factors?.covenants?.length === 0 && factors.company_clauses?.length) return { kind: 'none', text: 'Os covenants registrados são da empresa desta unidade. O índice deles usa a despesa da empresa inteira: faça o choque com ela selecionada.' };
  if (factors?.covenants?.length === 0 && factors.unit_clauses?.length) return { kind: 'none', text: 'Os covenants registrados são de unidades desta empresa. O índice deles usa a despesa da unidade: faça o choque com ela selecionada.' };
  if (factors?.covenants?.length === 0) return { kind: 'register', text: 'Nenhum covenant financeiro ativo registrado nesta empresa nem no nível do grupo.' };
  const clauses = factors?.clauses ?? [], interest = clauses.filter((row) => row.factor === 'cdi').map((row) => row.title);
  if (clauses.length && clauses.every((row) => row.factor === 'fx')) {
    return { kind: 'none', text: `${listed(clauses.map((row) => row.title))}: a cláusula lê a dívida na data de corte, e o CDI muda o que vence depois. Este choque não muda o índice.` };
  }
  return {
    kind: 'bring', shocks: moved, title: interest.length === 1 ? interest[0] : null,
    text: `${interest.length ? `O CDI muda a despesa financeira lida por ${listed(interest)}. O índice ainda não foi calculado: falta informar o EBITDA e a despesa do período.`
      : 'O efeito no covenant ainda não foi calculado: falta escolher a cláusula e informar o EBITDA e a despesa do período.'}${left.length ? ` Cabem ${COMBINED_MAX_ALTERNATIVES} choques por vez: ${left.map(shockText).join(' e ')} fica de fora.` : ''}`,
    label: moved.length === 1 ? `Levar ${shockText(moved[0])} ao covenant` : `Levar ${moved.length} choques ao covenant`
  };
}

/** Nome da alternativa que recebe o choque trazido. */
export const shockLabel = (value) => `CDI ${shockText(value)}`;
