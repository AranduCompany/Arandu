// Saída em arquivo dos relatórios (ARA-31, ARA-51): as mesmas seções viram texto (Markdown) ou planilha (CSV). Só formata o que
// já foi calculado e validado por quem montou as seções; não lê, não soma e não completa nada.
import { displayPeriod } from './display-period.mjs';
import { readableText } from './tool-labels.mjs';

export const REPORT_CSV_COLUMNS = Object.freeze(['secao', 'tipo', 'titulo', 'natureza', 'linha', 'coluna', 'valor']);
const cell = (v) => String(v ?? '—').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
// Mês sem valor não é zero: sai escrito.
const chartText = (y) => (y === null || y === undefined || !Number.isFinite(Number(y)) ? 'Sem registro' : Number(y).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

export function renderMarkdown({ title, entity, asOf, sections, generatedOn }) {
  const out = [`# ${title}`, '', `**Entidade:** ${entity}  `, `**Data de corte:** ${asOf}  `, ...(generatedOn ? [`**Gerado em:** ${generatedOn}  `] : []), '', '_Análise de apoio à decisão. Estimativas sob premissas declaradas; a decisão é humana._', ''];
  for (const s of sections) {
    out.push(`## ${s.heading}`, '');
    if (s.text) out.push(s.text, '');
    if (s.list) out.push(...s.list.map((i) => `- ${i}`), '');
    for (const m of s.metrics || []) out.push(`**${m.title}**${m.basis ? ` (${m.basis})` : ''}`, '', ...(m.items || []).map((i) => `- ${i.label}: ${i.value}${i.hint ? ` — ${i.hint}` : ''}`), '');
    for (const f of s.findings || []) out.push(`- ${f.text} _[${f.bases.join(', ') || 'inferido pelo modelo'}${f.sources.length ? `; fontes: ${f.sources.join(', ')}` : ''}]_`);
    if (s.findings) out.push('');
    for (const t of s.tables || []) {
      const cols = t.columns || [];
      out.push(`**${t.title}**${t.basis ? ` (${t.basis})` : ''}`, '', `| ${cols.map((c) => cell(c.label)).join(' | ')} |`, `| ${cols.map((c) => (c.align === 'end' ? '---:' : '---')).join(' | ')} |`, ...(t.rows || []).map((r) => `| ${cols.map((c) => cell(readableText(displayPeriod(r[c.key])))).join(' | ')} |`), '');
    }
    for (const c of s.charts || []) {
      const xs = (c.series[0]?.points || []).map((p) => p.x);
      out.push(`**${c.title}**${c.basis ? ` (${c.basis})` : ''}`, '', `| Período | ${c.series.map((x) => cell(x.label)).join(' | ')} |`, `| --- | ${c.series.map(() => '---:').join(' | ')} |`,
        ...xs.map((x, i) => `| ${cell(displayPeriod(x))} | ${c.series.map((x2) => cell(chartText(x2.points[i]?.y))).join(' | ')} |`), ...(c.note ? ['', `_${c.note}_`] : []), '');
    }
  }
  return `${out.join('\n').trim()}\n`;
}

// CSV "longo" (uma célula por linha): cabe em planilha sem perder a ordem das tabelas e das séries.
// Campos entre aspas (RFC 4180), CRLF, UTF-8. Células que a planilha interpretaria como fórmula
// (=, +, -, @, tab, CR) recebem apóstrofo, exceto números puros. Só reaproveita o que o relatório já validou.
const csvCell = (value) => {
  let text = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(?:[.,]\d+)?$/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};
export function renderCsv({ entity, asOf, sections }) {
  const rows = [REPORT_CSV_COLUMNS];
  const push = (...cols) => rows.push(cols);
  for (const s of sections) {
    const h = s.heading;
    if (s.text) push(h, 'texto', '', '', '', '', s.text);
    (s.list || []).forEach((item, i) => push(h, 'item', '', '', i + 1, '', item));
    for (const m of s.metrics || []) for (const it of m.items || []) push(h, 'indicador', m.title, m.basis ?? '', it.label, 'valor', `${it.value}${it.hint ? ` (${it.hint})` : ''}`);
    (s.findings || []).forEach((f, i) => push(h, 'achado', '', (f.bases || []).join('; '), i + 1, 'texto', f.text));
    for (const t of s.tables || []) (t.rows || []).forEach((r, i) => { for (const c of t.columns || []) push(h, 'tabela', t.title, t.basis ?? '', i + 1, c.label, readableText(r[c.key])); });
    for (const c of s.charts || []) for (const series of c.series || []) (series.points || []).forEach((p) => push(h, 'serie', c.title, c.basis ?? '', p.x, series.label, p.y));
  }
  rows.splice(1, 0, ['cabecalho', 'meta', 'entidade', '', '', '', entity], ['cabecalho', 'meta', 'data_de_corte', '', '', '', asOf]);
  return `${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
