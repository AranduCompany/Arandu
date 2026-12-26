// Premissas do plano de caixa guardadas só nesta aba (ARA-51). O plano manda a pessoa a outra tela para registrar o que falta;
// na volta, o caixa, as entradas e o que estava em estudo continuam lá. Nada vai ao servidor: guardar o plano é outra ação.
import { formatDate } from '../core.js';
import { memoryCallout, tabMemory } from './tab-memory.js';

export const PLAN_MEMORY_KEY = 'arandu-plano-caixa';
const filled = ({ values, rows, wanted, lost, structure }) => Object.entries(values).some(([name, value]) => name !== 'horizon_months' && value !== '') || rows.some((row) => row.label || row.amount) || Boolean(wanted || lost || structure);

/** `scopeKey` devolve pessoa, organização e empresa. */
export function planMemory(scopeKey) {
  const memory = tabMemory(PLAN_MEMORY_KEY, scopeKey, filled);
  return {
    ...memory,
    /** O caixa é o de uma data. Se o corte mudou, ele não volta para a conta: a tela diz qual era, e a pessoa informa o de agora. */
    read(asOf) {
      const plan = memory.read();
      if (!plan?.values) return null;
      const { cash_brl: cash = '', cash_source: _, ...values } = plan.values;
      return plan.as_of === asOf || !cash ? plan : { ...plan, values, left_out: { cash, as_of: plan.as_of } };
    }
  };
}

/** Diz de onde vieram os valores e deixa começar de novo. */
export const memoryNote = ({ left_out: old }, onReset) => memoryCallout({ testid: 'plan-memory', warning: Boolean(old),
  text: `Premissas que você deixou neste plano, nesta aba do navegador.${old ? ` O caixa ficou de fora: R$\u00a0${old.cash} era o de ${formatDate(old.as_of)}. Informe o da data de corte de agora.` : ''}` }, onReset);
