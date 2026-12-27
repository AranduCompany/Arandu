// Manual sources have no connected state. All writes stay in the original importers.
import { el, formatDateTime, textStrong } from '../core.js';
import { button, field, linkButton, loading, mutedText, errorState } from '../ui.js';
import { openFeeImport } from './fee-import.js';
import { groupContracts } from './contract-field.js';
import { loadEntities } from './entities.js';

export const sources = [
  ['Dívidas e saldos', 'importar-dividas', 'Conferir instituições, entidades e operações repetidas antes de registrar saldos.'],
  ['Cronogramas', 'importar-cronogramas', 'Vincular vencimentos e principal às operações da carteira.'],
  ['Pagamentos', 'importar-pagamentos', 'Lançar o que foi pago por componente e comparar com o cronograma. Outra pessoa confere.']
];

export function fileSources(ctx) {
  const slot = el('div', { class: 'stack-sm', 'aria-live': 'polite' });
  const org = ctx.organization.id;
  async function contracts(after = null) {
    slot.replaceChildren(loading('Consultando contratos…'));
    try {
      const page = await ctx.api('contracts?' + new URLSearchParams({ organization_id: org, paged: '1', limit: '100', ...(after ? { after } : {}) }));
      const choice = el('select', { class: 'input' }, [new Option('Escolha o contrato', ''),
        ...page.rows.map(c => new Option([c.title || 'Contrato', c.provider_name].filter(Boolean).join(' · '), c.id))]);
      loadEntities(ctx).then((entities) => groupContracts(choice, { contracts: page.rows, entities }));
      const detail = el('div', { class: 'stack-sm' });
      choice.onchange = () => {
        detail.replaceChildren();
        const contract = page.rows.find(c => c.id === choice.value);
        if (!contract) return;
        const history = el('div', { class: 'stack-sm' });
        detail.append(['active', 'renewing'].includes(contract.status) ?
          button('Importar tarifas', { onClick: () => openFeeImport(ctx, { contracts: [contract], contractId: contract.id }) }) :
          mutedText('Somente histórico para este contrato.'), history);
        // Late responses only update the detached history of the previous selection.
        async function read(cursor = null) {
          history.replaceChildren(loading('Consultando histórico…'));
          try {
            const out = await ctx.api('fee-imports/history?' + new URLSearchParams({
              organization_id: org, contract_id: contract.id, limit: '25', ...(cursor ? { after: cursor } : {})
            }));
            history.replaceChildren(out.rows.length ? el('ul', { class: 'plain-list' }, out.rows.map(r =>
              el('li', { text: [formatDateTime(r.happened_at), r.metadata?.file_name || 'Arquivo',
                r.metadata?.imported == null ? 'Quantidade não informada' : 'Linhas importadas: ' + r.metadata.imported].join(' · ') }))) :
              mutedText('Nenhuma importação concluída neste recorte. Sem recibo, confira a tentativa antes de repetir.'));
            history.append(button('Atualizar histórico', { onClick: () => read() }));
            if (out.next) history.append(button('Próximos recibos', { onClick: () => read(out.next) }));
          } catch (error) {
            history.replaceChildren(errorState({ title: 'Histórico indisponível', error, onRetry: () => read(cursor) }));
          }
        }
        read();
      };
      slot.replaceChildren(field({ label: 'Contrato de tarifas', control: choice }), detail);
      if (page.next) slot.append(button('Próximos contratos', { onClick: () => contracts(page.next) }));
      if (after) slot.append(button('Primeira página', { onClick: () => contracts() }));
      if (!page.rows.length) slot.append(mutedText('Nenhum contrato disponível.'));
    } catch (error) {
      slot.replaceChildren(errorState({ title: 'Contratos indisponíveis', error, onRetry: () => contracts(after) }));
    }
  }
  return el('section', { class: 'stack-sm', 'aria-label': 'Fontes por arquivo' }, [
    el('h3', { text: 'Importações manuais · CSV e XLSX' }),
    mutedText('Sem sincronização automática. Confira o mapeamento e os erros na prévia antes de confirmar.'),
    el('ul', { class: 'source-rows', role: 'list' }, [
      ...sources.map(([label, action, hint]) => el('li', {}, [
        el('div', {}, [textStrong(label), mutedText(hint)]), linkButton('Importar', ctx.href('/finance/portfolio.html?acao=' + action), { size: 'sm', attrs: { 'aria-label': `Importar ${label.toLowerCase()}` } })])),
      el('li', {}, [el('div', {}, [textStrong('Tarifas por contrato'), mutedText('Escolher o contrato, importar as cobranças e consultar os recibos já gravados.')]),
        button('Consultar contratos e recibos', { size: 'sm', onClick: () => contracts() })])
    ]), slot
  ]);
}
