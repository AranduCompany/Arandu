// Blocos estruturados que o servidor devolve (métricas, tabela, gráfico, aviso): renderização única da Central
// econômica e das investigações salvas. Só desenha o que chegou; nada é recalculado. Datas e meses ISO viram texto
// de tela (displayPeriod); qualquer outro valor passa intacto.
import { el, icon, textSpan } from '../core.js';
import { tag, mutedText } from '../ui.js';
import { readableText } from '../../../lib/finance/economic-report.mjs';
import { displayPeriod } from '../../../lib/finance/display-period.mjs';

export const BASIS = { observed: ['Observado', 'info'], declared: ['Declarado', 'neutral'], computed: ['Calculado', 'success'], simulated: ['Simulado', 'warning'], inferred: ['Inferido pelo modelo', 'neutral'] };
export const basisTag = (basis) => { const [label, tone] = BASIS[basis] || BASIS.inferred; return tag(label, tone); };

function metricsBlock(block) {
  return el('dl', { class: 'eco-metrics' }, (block.items || []).flatMap((item) => [
    el('dt', { text: item.label }),
    el('dd', {}, [textSpan(item.value), item.hint ? el('small', { class: 'muted', text: ` ${item.hint}` }) : null])
  ]));
}

function tableBlock(block) {
  const columns = block.columns || [];
  return el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact', 'aria-label': block.title || 'Tabela' }, [
    el('thead', {}, el('tr', {}, columns.map((c) => el('th', { scope: 'col', text: c.label, class: c.align === 'end' ? 'num' : '' })))),
    el('tbody', {}, (block.rows || []).map((row) => el('tr', {}, columns.map((c, index) => {
      const value = displayPeriod(row[c.key] ?? '—');
      const cell = index === 0 && typeof row.href === 'string' && row.href.startsWith('/finance/') ? el('a', { href: row.href, text: String(value) }) : textSpan(String(value));
      return el('td', { class: c.align === 'end' ? 'num' : '', 'data-label': c.label }, cell);
    }))))
  ]));
}

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag_, attrs = {}) => { const node = document.createElementNS(NS, tag_); for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v)); return node; };
const compactBrl = (value) => new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(value);

function chartBlock(block) {
  const series = (block.series || []).filter((s) => s.points?.length);
  if (!series.length) return mutedText('Sem pontos para o gráfico.');
  const W = 560, H = 200, pad = { l: 52, r: 12, t: 12, b: 28 };
  const all = series.flatMap((s) => s.points.map((p) => p.y));
  const lo = Math.min(...all), hi = Math.max(...all);
  // Barras partem do zero; linhas ocupam a faixa dos dados, para que a diferença entre cenários apareça (o eixo mostra os valores).
  const span = hi - lo || Math.abs(hi) || 1;
  const min = block.kind === 'bar' ? Math.min(0, lo) : lo - span * 0.1, max = block.kind === 'bar' ? Math.max(hi, 1) : hi + span * 0.1;
  const xs = series[0].points.map((p) => p.x);
  // Barras ocupam faixas dentro da área do gráfico; linhas vão de borda a borda. Nenhuma marca invade o eixo.
  const plotW = W - pad.l - pad.r;
  const x = (i) => pad.l + (block.kind === 'bar' || xs.length === 1 ? ((i + 0.5) * plotW) / xs.length : (i * plotW) / (xs.length - 1));
  const y = (v) => pad.t + (1 - (v - min) / (max - min || 1)) * (H - pad.t - pad.b);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'eco-chart-svg', role: 'img', 'aria-label': block.title || 'Gráfico' });
  for (const t of [0, 0.5, 1]) {
    const v = min + (max - min) * t;
    root.append(svg('line', { x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v), class: 'eco-grid' }));
    const label = svg('text', { x: pad.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'eco-axis' }); label.textContent = compactBrl(v); root.append(label);
  }
  // Série que cruza o zero (saldo de caixa) mostra onde ele está.
  if (block.kind !== 'bar' && min < 0 && max > 0) root.append(svg('line', { x1: pad.l, x2: W - pad.r, y1: y(0), y2: y(0), class: 'eco-zero' }));
  const step = Math.max(1, Math.ceil(xs.length / 6));
  xs.forEach((value, i) => { if (i % step === 0) { const edge = block.kind !== 'bar' && i > 0 && i === xs.length - 1; const t = svg('text', { x: x(i), y: H - 8, 'text-anchor': edge ? 'end' : 'middle', class: 'eco-axis' }); t.textContent = String(displayPeriod(value)).slice(0, 10); root.append(t); } });
  if (block.kind === 'bar') {
    const bw = Math.max(6, Math.min(36, (W - pad.l - pad.r) / (xs.length * (series.length + 1))));
    series.forEach((s, si) => s.points.forEach((p, i) => root.append(svg('rect', { x: x(i) - (bw * series.length) / 2 + si * bw, y: y(Math.max(p.y, 0)), width: bw - 2, height: Math.abs(y(p.y) - y(0)), class: `eco-bar eco-s${si % 3}` }))));
  } else {
    series.forEach((s, si) => root.append(svg('polyline', { points: s.points.map((p, i) => `${x(i)},${y(p.y)}`).join(' '), class: `eco-line eco-s${si % 3}`, fill: 'none' })));
  }
  const legend = el('ul', { class: 'eco-legend', role: 'list' }, series.map((s, si) => el('li', {}, [el('span', { class: `eco-swatch eco-s${si % 3}`, 'aria-hidden': 'true' }), textSpan(s.label)])));
  return el('figure', { class: 'eco-chart' }, [root, legend, block.note ? el('figcaption', { class: 'muted small', text: block.note }) : null]);
}

export function renderBlock(block) {
  if (block.type === 'callout') return el('p', { class: `callout callout-${block.tone === 'attention' ? 'warning' : 'info'} compact` }, [icon('info', { size: 14 }), textSpan(readableText(block.text))]);
  const body = block.type === 'metrics' ? metricsBlock(block) : block.type === 'table' ? tableBlock(block) : block.type === 'chart' ? chartBlock(block) : null;
  if (!body) return null;
  return el('section', { class: 'eco-block' }, [
    el('header', { class: 'eco-block-head' }, [el('h4', { text: block.title || '' }), block.basis ? basisTag(block.basis) : null]),
    body
  ]);
}
