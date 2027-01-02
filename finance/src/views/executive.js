import { el } from '../core.js';
import { card, button, field, loading, errorState } from '../ui.js';
import { entityName, outsideEntityText } from './entities.js';
import { defaultPeriod } from '../../../lib/finance/default-period.mjs';

// Value Intelligence no Painel: cartões compostos no servidor (valor, tarifas,
// oportunidades) por moeda, entidade e período, com cobertura e links de ação.
export function executiveSection(ctx, entities) {
  const usual = defaultPeriod();
  const start = el('input', { type: 'date', value: usual.start });
  const end = el('input', { type: 'date', value: usual.end });
  const entity = el('select', {}, [['', entities.scope === 'group' ? 'Todas as entidades' : 'Todas as minhas entidades'], ...entities.rows.map((x) => [x.id, entityName(entities, x.id)])].map(([value, text]) => el('option', { value, text })));
  const out = el('div', { class: 'stack' }, loading());
  const load = async () => {
    out.replaceChildren(loading());
    try {
      const q = new URLSearchParams({ organization_id: ctx.organization.id, start: start.value, end: end.value });
      if (entity.value) q.set('legal_entity_id', entity.value);
      const data = await ctx.api(`executive?${q}`);
      // Uma linha por tema: o fato, o caminho para o trabalho e, abaixo do fato, a cobertura e o limite da leitura.
      // Zero numa empresa não é zero no grupo: a linha diz o que o recorte deixou de fora.
      const outside = outsideEntityText(entities, entity.value);
      out.replaceChildren(...(outside ? [el('p', { class: 'focus-note', text: outside })] : []), el('div', { class: 'exec-grid' }, data.cards.map((c) => el('section', { class: 'exec-block' }, [
        el('h3', { class: 'exec-title', text: c.title }), el('div', { class: 'exec-facts' }, [...c.lines.map((text) => el('p', { class: 'exec-line', text })), el('p', { class: 'muted small', text: c.note })]),
        el('p', { class: 'exec-links' }, c.links.map((l) => el('a', { href: ctx.href(l.href), text: l.text })))]))));
    } catch (error) { out.replaceChildren(errorState({ error, onRetry: load })); }
  };
  load();
  return card({ title: 'Inteligência de valor', id: 'value-intelligence', subtitle: 'Valor, tarifas e oportunidades por moeda, entidade e período — fatos separados, com cobertura.',
    body: [el('div', { class: 'exec-filters' }, [field({ label: 'Início do período', control: start }), field({ label: 'Fim do período', control: end }), field({ label: 'Entidade', control: entity }), button('Atualizar', { onClick: load })]), out] });
}
