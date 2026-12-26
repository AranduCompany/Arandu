// Premissas do plano de caixa guardadas só nesta aba (ARA-51). O plano manda a pessoa a outra tela para registrar o que falta;
// na volta, o caixa, as entradas e o que estava em estudo continuam lá. Nada vai ao servidor: guardar o plano é outra ação.
// Uma empresa não vê as premissas de outra, nem uma pessoa as de outra na mesma aba, e sair da conta apaga tudo (lista de `shell.js`).
import { button } from '../ui.js';
import { el, formatDate, icon, textSpan } from '../core.js';

export const PLAN_MEMORY_KEY = 'arandu-plano-caixa';
const LIMIT = 6;
const readAll = () => { try { const all = JSON.parse(sessionStorage.getItem(PLAN_MEMORY_KEY) || '{}'); return all && typeof all === 'object' && !Array.isArray(all) ? all : {}; } catch { return {}; } };
const writeAll = (all) => { try { sessionStorage.setItem(PLAN_MEMORY_KEY, JSON.stringify(all)); } catch { /* segue sem memória */ } };
const filled = ({ values, rows, wanted, lost, structure }) => Object.entries(values).some(([name, value]) => name !== 'horizon_months' && value !== '') || rows.some((row) => row.label || row.amount) || Boolean(wanted || lost || structure);

/** `scopeKey` devolve pessoa, organização e empresa. */
export function planMemory(scopeKey) {
  return {
    /** O caixa é o de uma data. Se o corte mudou, ele não volta para a conta: a tela diz qual era, e a pessoa informa o de agora. */
    read(asOf) {
      const plan = readAll()[scopeKey()];
      if (!plan?.values) return null;
      const { cash_brl: cash = '', cash_source: _, ...values } = plan.values;
      return plan.as_of === asOf || !cash ? plan : { ...plan, values, left_out: { cash, as_of: plan.as_of } };
    },
    keep(plan) {
      const key = scopeKey(), { [key]: _, ...rest } = readAll();
      writeAll(filled(plan) ? Object.fromEntries([...Object.entries(rest).slice(1 - LIMIT), [key, plan]]) : rest);
    },
    forget() { const { [scopeKey()]: _, ...rest } = readAll(); writeAll(rest); }
  };
}

/** Diz de onde vieram os valores e deixa começar de novo. */
export function memoryNote({ left_out: old }, onReset) {
  return el('div', { class: `callout callout-${old ? 'warning' : 'info'} compact liq-memory`, role: 'status', 'data-testid': 'plan-memory' }, [icon(old ? 'alert' : 'info', { size: 14 }),
    el('div', { class: 'stack-xs' }, [textSpan(`Premissas que você deixou neste plano, nesta aba do navegador.${old ? ` O caixa ficou de fora: R$\u00a0${old.cash} era o de ${formatDate(old.as_of)}. Informe o da data de corte de agora.` : ''}`),
      button('Começar do zero', { size: 'sm', variant: 'ghost', onClick: onReset })])]);
}
