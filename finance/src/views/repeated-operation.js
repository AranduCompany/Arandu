// Duas operações que parecem a mesma dívida (ARA-34): os dois registros lado a lado e o passo para cada resposta. Quem diz se é a
// mesma é a pessoa. Retirar não apaga: a operação fica cancelada, com o histórico, e pode ser reaberta na Carteira.
import { el, formatDate, formatDateTime, moneyIn, plural } from '../core.js';
import { button, confirmDialog, mutedText, toastError } from '../ui.js';
import { contextPanel, definitionList } from './context-panel.js';
import { saved } from './portfolio-forms.js';
import { lastBalanceText, rateText } from './portfolio-shared.js';

const has = (value) => value !== null && value !== undefined && value !== '';
const newest = (a, b) => String(b.as_of).localeCompare(String(a.as_of)) || String(b.recorded_at).localeCompare(String(a.recorded_at));
const AGE = ['a mais antiga', 'a mais recente'];

/** O que a retirada não desfaz: pagamento lançado continua custo, e o outro registro pode trazer o mesmo. */
function costsNote(paid) {
  if (paid === null) return ' Não deu para ler os pagamentos dela agora: se houver, continuam em Custos.';
  if (!paid) return '';
  return paid === 1 ? ' O pagamento lançado nela continua em Custos: estorne se ele também estiver no outro registro.'
    : ` Os ${paid} pagamentos lançados nela continuam em Custos: estorne os que também estiverem no outro registro.`;
}

/**
 * @param {{ rows: object[], balances: object[], edit: (facility: object) => void }} options `rows`: os dois registros, o mais antigo
 * primeiro; `edit`: abre o cadastro na referência, para quem responde que são dívidas diferentes
 */
export async function openRepeatedOperation(ctx, { rows, balances, edit }) {
  const payments = await Promise.all(rows.map((row) => ctx.api(`facility-payments?facility_id=${encodeURIComponent(row.id)}`).then((data) => data.rows.length, () => null)));
  const retire = (facility, paid) => async () => {
    if (!await confirmDialog({ title: 'Retirar este registro?', confirmLabel: 'Retirar registro',
      description: `“${facility.name}” sai da dívida, do calendário e dos cenários. O histórico fica, e dá para reabrir na Carteira.${costsNote(paid)}` })) return;
    try {
      await ctx.send('facilities', { organization_id: ctx.organization.id, facility_id: facility.id, status: 'cancelled' });
      panel.close(); saved(ctx, 'Registro retirado. A dívida voltou a contar uma vez.', rows[1].id); ctx.reload();
    } catch (error) { toastError(error); }
  };
  // O que é igual aparece uma vez; em cada registro, só o que o separa do outro.
  const facts = rows.map((facility, i) => [
    ['Instituição', facility.provider_name || 'Não informada'],
    ['Principal contratado', has(facility.principal_amount) ? moneyIn(facility.principal_amount, facility.currency) : 'Não informado'],
    ['Limite aprovado', has(facility.approved_limit) ? moneyIn(facility.approved_limit, facility.currency) : 'Não informado'],
    ['Início', facility.starts_on ? formatDate(facility.starts_on) : 'Não informado'], ['Vencimento final', facility.maturity_on ? formatDate(facility.maturity_on) : 'Não informado'],
    ['Índice e taxa', rateText(facility) || 'Não informados'], ['Referência', facility.source_reference || 'Não informada'], ['Contrato', facility.contract_id ? 'Vinculado' : 'Sem contrato vinculado'],
    ['Saldo', lastBalanceText({ facility: { ...facility, principal_amount: null }, last: balances.filter((row) => row.facility_id === facility.id).sort(newest)[0] ?? null })],
    ['Cronograma', facility.schedule_version ? 'Registrado' : 'Não registrado'],
    ['Pagamentos', payments[i] === null ? 'Não lidos agora' : payments[i] ? plural(payments[i], 'lançamento', 'lançamentos') : 'Nenhum lançado']
  ]);
  const equal = facts[0].map(([, text], k) => text === facts[1][k][1]);
  const panel = contextPanel({
    title: 'São a mesma dívida?', subtitle: 'Se forem, retire um dos registros. Nada muda até você escolher.',
    sections: [{ title: 'Igual nos dois registros', body: definitionList(facts[0].filter((_, k) => equal[k])) }, ...rows.map((facility, i) => ({
      title: `${facility.name}, ${AGE[i]}`, body: [definitionList([['Registrada em', formatDateTime(facility.created_at)], ...facts[i].filter((_, k) => !equal[k])]), el('div', { class: 'row-actions' }, [
        button('Retirar este registro', { size: 'sm', attrs: { 'aria-label': `Retirar este registro: ${facility.name}, ${AGE[i]}` }, onClick: retire(facility, payments[i]) }),
        button(facility.source_reference ? 'Corrigir referência' : 'Informar referência', { size: 'sm', variant: 'ghost', attrs: { 'aria-label': `${facility.source_reference ? 'Corrigir' : 'Informar'} referência: ${facility.name}, ${AGE[i]}` },
          onClick: () => { panel.close(); edit(facility); } })])]
    })), { title: 'E se forem dívidas diferentes?', body: [mutedText('Informe a referência de cada uma, como o número do contrato ou da CCB. Com referências diferentes, este aviso some.')] }]
  });
  return panel;
}
