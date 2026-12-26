// Relatório executivo (ARA-51): o que a pessoa escolhe e como o documento sai em arquivo. Sem DOM e sem leitura; a tela e os
// testes usam o mesmo código, e o arquivo baixado é sempre o recorte que está à vista.
import { renderCsv, renderMarkdown } from './report-document.mjs';

export const REPORT_MONTHS = Object.freeze([1, 3, 6, 12]);
export const REPORT_SECTIONS = Object.freeze([
  { key: 'divida', label: 'Dívida registrada', hint: 'Total, instituições, indexadores e operações' },
  { key: 'garantias', label: 'Garantias', hint: 'O que cobre cada dívida e até quando' },
  { key: 'vencimentos', label: 'Vencimentos', hint: 'Principal mês a mês e as próximas datas' },
  { key: 'covenants', label: 'Covenants e obrigações', hint: 'O medido contra o limite' },
  { key: 'custos', label: 'Custo pago', hint: 'Contra o período anterior e o cronograma' },
  { key: 'mudancas', label: 'O que mudou', hint: 'Mudanças do CDI e missões concluídas' },
  { key: 'decisoes', label: 'Decisões e ações', hint: 'O que espera alguém hoje' },
  { key: 'cenarios', label: 'Cenários guardados', hint: 'Simulações feitas no período' },
  { key: 'dados', label: 'O que falta registrar', hint: 'Lacunas que deixam número de fora' }
].map(Object.freeze));
const ALL = REPORT_SECTIONS.map((section) => section.key);
/** Modelos por público: só escolhem seções. O conteúdo de cada seção é o mesmo em todos. */
export const REPORT_MODELS = Object.freeze([
  { key: 'diretoria', label: 'Diretoria', text: 'Dívida, garantias, vencimentos, limites contratuais e o que decidir.', sections: ['divida', 'garantias', 'vencimentos', 'covenants', 'decisoes'] },
  { key: 'tesouraria', label: 'Tesouraria', text: 'Datas, custo pago, cenários e o que falta registrar.', sections: ['vencimentos', 'custos', 'decisoes', 'cenarios', 'dados'] },
  { key: 'conselho', label: 'Conselho', text: 'Dívida, garantias, limites contratuais e o que mudou.', sections: ['divida', 'garantias', 'covenants', 'mudancas'] },
  { key: 'completo', label: 'Completo', text: 'Todas as seções.', sections: ALL }
].map(Object.freeze));

/** Seções na ordem do documento, sem repetição nem chave desconhecida. */
export const orderedSections = (keys) => ALL.filter((key) => keys.includes(key));
/** O modelo que corresponde exatamente às seções escolhidas, ou nulo quando a escolha é própria. */
export const modelOf = (keys) => REPORT_MODELS.find((model) => model.sections.length === keys.length && model.sections.every((key) => keys.includes(key))) ?? null;

/** Escolhas que vêm no endereço. O que não for reconhecido cai no padrão; nada é adivinhado. */
export function choicesFrom(params, today) {
  const listed = orderedSections(String(params.get('secoes') ?? '').split(','));
  const model = REPORT_MODELS.find((item) => item.key === params.get('modelo'));
  const months = Number(params.get('meses'));
  const day = params.get('data') ?? '';
  return {
    months: REPORT_MONTHS.includes(months) ? months : 3,
    asOf: /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && day < today ? day : today,
    sections: listed.length ? listed : [...(model ?? REPORT_MODELS[0]).sections]
  };
}

/** Grava as escolhas no endereço: o link reabre o mesmo recorte. Nenhum valor e nenhum texto da pessoa entram nele. */
export function applyChoices(params, { months, asOf, sections }, today) {
  for (const key of ['meses', 'data', 'modelo', 'secoes']) params.delete(key);
  if (months !== 3) params.set('meses', String(months));
  if (asOf !== today) params.set('data', asOf);
  const model = modelOf(sections);
  if (model) params.set('modelo', model.key); else params.set('secoes', orderedSections(sections).join(','));
  return params;
}

/** O que entra no documento: a abertura filtrada pelas seções à vista, as seções na ordem e o método. */
export function reportView(report, keys) {
  const chosen = new Set(keys);
  // `unless`: a mesma coisa já é dita por outra seção à vista.
  const seen = (row) => (!row.section || chosen.has(row.section)) && !chosen.has(row.unless);
  return { headline: report.headline.filter(seen), attention: report.attention.filter(seen), sections: report.sections.filter((section) => chosen.has(section.key)), method: report.method };
}

function fileSections(report, keys, note) {
  const { headline, attention, sections, method } = reportView(report, keys);
  return [
    { heading: 'Em resumo', ...(note ? { text: `Nota de quem preparou: ${note}` } : {}), metrics: [{ title: 'Números principais', items: headline }], ...(attention.length ? { list: attention.map((row) => row.text) } : {}) },
    ...sections, method
  ];
}
const heading = (report) => ({ title: 'Relatório executivo', entity: report.scope_label, asOf: report.as_of_label, generatedOn: report.generated_at });

/** Texto (Markdown) e planilha (CSV) do recorte à vista. */
export const reportMarkdown = (report, keys, note = '') => renderMarkdown({ ...heading(report), sections: fileSections(report, keys, note) });
export const reportCsv = (report, keys, note = '') => renderCsv({ ...heading(report), sections: fileSections(report, keys, note) });
