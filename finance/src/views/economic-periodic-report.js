// Relatório executivo periódico (ARA-31). O servidor monta tudo a partir dos registros, sem modelo de IA; esta tela só
// desenha as seções recebidas e entrega os mesmos dados em arquivo ou impressão.
import { el, formatDate, todayIso } from '../core.js';
import { button, card, emptyState, errorState, field, loading, mutedText, onSubmit } from '../ui.js';
import { loadEntities, entityName } from './entities.js';
import { renderBlock } from './economic-blocks.js';
import { displayPeriod } from '../../../lib/finance/display-period.mjs';

const PERIODS = [[30, 'Últimos 30 dias'], [90, 'Últimos 90 dias'], [180, 'Últimos 180 dias'], [365, 'Últimos 12 meses']];
const BASIS_KEY = { observado: 'observed', declarado: 'declared', calculado: 'computed', simulado: 'simulated' };

function download(text, type, name) {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = el('a', { href: url, download: name });
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sectionBody(section) {
  const block = (type) => (b) => renderBlock({ ...b, type, basis: BASIS_KEY[b.basis] });
  return [
    section.text ? el('p', { text: section.text }) : null,
    section.list ? el('ul', { class: 'impact-list', role: 'list' }, section.list.map((text) => el('li', { text: String(displayPeriod(text)) }))) : null,
    ...(section.metrics ?? []).map(block('metrics')), ...(section.tables ?? []).map(block('table')), ...(section.charts ?? []).map((c) => renderBlock({ ...c, type: 'chart', kind: 'bar', basis: BASIS_KEY[c.basis] }))
  ].filter(Boolean);
}

export async function economicReportPage(ctx) {
  ctx.header({ title: 'Relatório executivo', subtitle: 'O que mudou no período, a posição da dívida, o que está pendente e o que ainda falta saber. Montado dos registros, sem modelo de IA.' });
  const entities = await loadEntities(ctx);
  const root = el('div', { class: 'stack report-view' });
  if (!entities.available || !entities.rows.length) {
    root.append(emptyState({ title: 'Nenhuma entidade disponível', iconName: 'layers', text: 'O relatório é feito por entidade jurídica. Cadastre ou libere uma entidade para a sua conta.' }));
    return root;
  }
  const entity = el('select', { class: 'input', name: 'entidade' }, entities.rows.map((row) => el('option', { value: row.id, text: entityName(entities, row.id) })));
  const wanted = new URLSearchParams(location.search).get('entidade');
  if (entities.rows.some((row) => row.id === wanted)) entity.value = wanted;
  const asOf = el('input', { class: 'input', type: 'date', name: 'as_of', max: todayIso(), value: todayIso(), required: 'required' });
  const period = el('select', { class: 'input', name: 'period_days' }, PERIODS.map(([value, label]) => el('option', { value, text: label })));
  period.value = '90';
  const out = el('div', { class: 'stack', 'aria-live': 'polite' });
  let seq = 0;

  async function generate() {
    if (!asOf.value) { asOf.reportValidity(); return; }
    const mine = ++seq;
    out.replaceChildren(loading('Lendo os registros e montando o relatório…'));
    try {
      const report = await ctx.api(`economic-report?${new URLSearchParams({ organization_id: ctx.organization.id, legal_entity_id: entity.value, as_of: asOf.value, period_days: period.value })}`);
      if (mine === seq) out.replaceChildren(render(report));
    } catch (error) {
      if (mine === seq) out.replaceChildren(errorState({ title: 'Não foi possível montar o relatório', error, onRetry: generate }));
    }
  }

  function render(report) {
    const name = `relatorio-executivo-${report.period.to}`;
    return el('article', { class: 'stack', 'data-testid': 'periodic-report', 'aria-label': `${report.title}, ${report.entity}` }, [
      card({ title: report.entity, subtitle: `${formatDate(report.period.from)} a ${formatDate(report.period.to)}`, body: [
        el('div', { class: 'form-actions report-actions' }, [
          button('Imprimir ou salvar em PDF', { variant: 'secondary', onClick: () => window.print() }),
          button('Baixar texto', { variant: 'secondary', onClick: () => download(report.markdown, 'text/markdown', `${name}.md`) }),
          button('Baixar planilha (CSV)', { variant: 'secondary', onClick: () => download(`\uFEFF${report.csv}`, 'text/csv', `${name}.csv`) })
        ]),
        mutedText('Apoio à decisão. O relatório não recomenda operação e não executa nada.')
      ] }),
      ...report.sections.filter((s) => !['Objetivo', 'Escopo e data de corte'].includes(s.heading)).map((s) => card({ title: s.heading, body: sectionBody(s) }))
    ]);
  }

  // Trocar o recorte tira da tela o relatório do recorte anterior.
  for (const control of [entity, asOf, period]) control.addEventListener('change', () => { seq += 1; out.replaceChildren(mutedText('Gere o relatório para o novo recorte.')); });
  const form = el('form', { class: 'impact-form report-scope', novalidate: 'novalidate', 'aria-label': 'Recorte do relatório' }, [
    el('div', { class: 'eco-scope' }, [field({ label: 'Entidade', control: entity }), field({ label: 'Data de corte', control: asOf, hint: 'Posição e cálculos usam só o que se sabia nesta data.' }), field({ label: 'Período', control: period })]),
    el('div', { class: 'form-actions' }, [button('Gerar relatório', { type: 'submit', variant: 'primary', iconName: 'file' })])
  ]);
  onSubmit(form, async (event) => { event.preventDefault(); await generate(); });
  root.append(form, out);
  return root;
}
