// Blocos estruturados que o servidor devolve (métricas, tabela, gráfico, aviso): renderização única da Central
// econômica e das investigações salvas. Só desenha o que chegou; nada é recalculado. Datas e meses ISO viram texto
// de tela (displayPeriod); qualquer outro valor passa intacto.
import { attrsForHref } from '../../../lib/finance/record-links.mjs';
import { el, icon, textSpan } from '../core.js';
import { tag, mutedText } from '../ui.js';
import { readableText } from '../../../lib/finance/tool-labels.mjs';
import { displayPeriod } from '../../../lib/finance/display-period.mjs';
import { displayMoney, pluralText, readableDates } from '../../../lib/finance/display-text.mjs';

export const BASIS = { observed: ['Observado', 'info'], declared: ['Declarado', 'neutral'], computed: ['Calculado', 'success'], simulated: ['Simulado', 'warning'], inferred: ['Inferido pelo modelo', 'neutral'] };
export const basisTag = (basis) => { const [label, tone] = BASIS[basis] || BASIS.inferred; return tag(label, tone); };

const sentence = (text) => readableDates(pluralText(readableText(text)));

function metricsBlock(block) {
  return el('dl', { class: 'eco-metrics' }, (block.items || []).flatMap((item) => [
    el('dt', { text: item.label }),
    el('dd', {}, [textSpan(displayMoney(item.value)), item.hint ? el('small', { class: 'muted', text: ` ${sentence(item.hint)}` }) : null])
  ]));
}

// Na coluna estreita, o símbolo da moeda não se separa do número.
const wholeMoney = (text) => text.replace(/(R\$|US\$|€|\b[A-Z]{3}) (?=[-\d])/g, '$1\u00a0');

function tableBlock(block) {
  const columns = block.columns || [];
  return el('div', { class: 'table-scroll' }, el('table', { class: columns.length > 3 ? 'data-table compact' : 'data-table compact keep', 'aria-label': block.title || 'Tabela' }, [
    el('thead', {}, el('tr', {}, columns.map((c) => el('th', { scope: 'col', text: c.label, class: c.align === 'end' ? 'num' : '' })))),
    el('tbody', {}, (block.rows || []).map((row) => el('tr', {}, columns.map((c, index) => {
      const value = wholeMoney(String(readableText(displayMoney(displayPeriod(row[c.key] ?? '—')))));
      const cell = index === 0 && typeof row.href === 'string' && row.href.startsWith('/finance/') ? el('a', { href: row.href, ...attrsForHref(row.href), text: value }) : textSpan(value);
      return el('td', { class: c.align === 'end' ? 'num' : index === 0 && columns.length > 3 ? 'cell-primary' : '', 'data-label': c.label }, cell);
    }))))
  ]));
}

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag_, attrs = {}) => { const node = document.createElementNS(NS, tag_); for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v)); return node; };
const compactBrl = (value) => new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(value);

const SERIES_COLORS = 4;
/** Topo do eixo das barras num valor redondo (1, 1,2, 1,6, 2, 3, 4, 5, 6 ou 8 × 10ⁿ): as marcas do meio também saem redondas. */
const roundTop = (value) => { const unit = 10 ** Math.floor(Math.log10(value)); return ([1, 1.2, 1.6, 2, 3, 4, 5, 6, 8, 10].find((step) => step * unit >= value - unit * 1e-9)) * unit; };
/** Marcas redondas para uma linha: de 3 a 6 valores que cobrem a faixa dos dados, com o zero sempre em cima de uma marca. */
function lineScale(lo, hi) {
  const raw = (hi - lo || Math.abs(hi) || 1) / 3, unit = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].find((n) => n * unit >= raw - unit * 1e-9) * unit;
  const from = Math.floor(lo / step + 1e-9), to = Math.max(from + 1, Math.ceil(hi / step - 1e-9));
  return { min: from * step, max: to * step, ticks: Array.from({ length: to - from + 1 }, (_, i) => (from + i) * step), digits: Math.max(0, -Math.floor(Math.log10(step) + 1e-9)) };
}
const brlFull = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const chartValue = (value, unit) => (unit === 'BRL' || unit === undefined ? brlFull.format(value) : /^[A-Z]{3}$/.test(unit) ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: unit }).format(value) : value.toLocaleString('pt-BR', { maximumFractionDigits: 4 }));

/**
 * Gráfico de linhas ou barras, desenhado na largura do lugar em que está: o texto do eixo tem sempre o mesmo tamanho. O
 * cursor (ou as setas, com o gráfico em foco) mostra os valores de cada ponto; a tabela do bloco diz o mesmo sem depender de
 * cor. Série `reference` é o ponto de partida: tinta neutra, tracejada.
 * Em barras: `y: null` é período sem registro (sem barra, e o cursor diz isso), `stacked` empilha componentes da mesma soma,
 * `slot` fixa a cor da série e `split` marca onde começa o período atual.
 */
function chartBlock(block) {
  const series = (block.series || []).filter((s) => s.points?.length);
  if (!series.length) return mutedText('Sem pontos para o gráfico.');
  const bars = block.kind === 'bar', H = 220, pad = { l: 56, r: 14, t: 12, b: 28 };
  // As legendas dos dois períodos ocupam uma linha acima das barras.
  const headroom = bars && block.split ? 1.14 : 1;
  // Componente negativo (estorno) não se empilha: volta a uma barra por série.
  const stacked = bars && Boolean(block.stacked) && series.every((s) => s.points.every((p) => p.y === null || p.y >= 0));
  const all = (stacked ? series[0].points.map((_, i) => series.reduce((sum, s) => sum + (s.points[i]?.y ?? 0), 0)) : series.flatMap((s) => s.points.map((p) => p.y))).filter((v) => v !== null);
  if (!all.length) return mutedText('Sem pontos para o gráfico.');
  const lo = Math.min(...all), hi = Math.max(...all);
  // Barras partem do zero; linhas ocupam a faixa dos dados, para que a diferença entre cenários apareça (o eixo mostra os valores).
  const scale = bars ? null : lineScale(lo, hi);
  const min = bars ? Math.min(0, lo) : scale.min, max = bars ? roundTop(Math.max(hi, 1) * headroom) : scale.max;
  const ticks = scale?.ticks ?? [0, 0.5, 1].map((t) => min + (max - min) * t);
  const axisText = (v) => (scale && Math.abs(v) < 1000 && scale.digits > 1 ? v.toLocaleString('pt-BR', { minimumFractionDigits: scale.digits, maximumFractionDigits: scale.digits }) : compactBrl(v));
  const xs = series[0].points.map((p) => p.x);
  let next = 0;
  const color = series.map((s) => (s.reference ? 'eco-ref' : `eco-s${(s.slot ?? next++) % SERIES_COLORS}`));
  const root = svg('svg', { class: 'eco-chart-svg', height: H, role: 'img', 'aria-label': block.title || 'Gráfico' });
  const tip = el('div', { class: 'eco-tip', hidden: true });
  const plot = el('div', { class: 'eco-plot', tabindex: '0', role: 'group', 'aria-label': `${block.title || 'Gráfico'}: use as setas para ler cada ponto` }, [root, tip]);
  let W = 0, x = null, guide = null, dots = [], at = -1;
  const y = (v) => pad.t + (1 - (v - min) / (max - min || 1)) * (H - pad.t - pad.b);

  function draw(width) {
    W = width;
    // Barras ocupam faixas dentro da área do gráfico; linhas vão de borda a borda. Nenhuma marca invade o eixo.
    const plotW = W - pad.l - pad.r;
    x = (i) => pad.l + (bars || xs.length === 1 ? ((i + 0.5) * plotW) / xs.length : (i * plotW) / (xs.length - 1));
    const nodes = [];
    for (const v of ticks) {
      const label = svg('text', { x: pad.l - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'eco-axis' }); label.textContent = axisText(v);
      nodes.push(svg('line', { x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v), class: 'eco-grid' }), label);
    }
    // Série que cruza o zero (saldo de caixa) mostra onde ele está.
    if (!bars && min < 0 && max > 0) nodes.push(svg('line', { x1: pad.l, x2: W - pad.r, y1: y(0), y2: y(0), class: 'eco-zero' }));
    const step = Math.max(1, Math.ceil(xs.length / Math.max(2, Math.floor(plotW / 84))));
    xs.forEach((value, i) => {
      if (i % step) return;
      const edge = !bars && i > 0 && i === xs.length - 1;
      const t = svg('text', { x: x(i), y: H - 8, 'text-anchor': edge ? 'end' : 'middle', class: 'eco-axis' }); t.textContent = displayPeriod(value); nodes.push(t);
    });
    guide = svg('line', { y1: pad.t, y2: H - pad.b, class: 'eco-guide', hidden: '' });
    nodes.push(guide);
    if (bars) {
      const bw = Math.max(6, Math.min(36, plotW / (xs.length * (stacked ? 1.8 : series.length + 1))));
      const floor = xs.map(() => 0);
      const place = (si, i) => (stacked ? x(i) - (bw - 2) / 2 : x(i) - (bw * series.length) / 2 + si * bw);
      series.forEach((s, si) => s.points.forEach((p, i) => {
        if (p.y === null) return;
        const from = stacked ? floor[i] : 0, to = from + p.y;
        if (stacked) floor[i] = to;
        const height = Math.abs(y(to) - y(from));
        // Entre segmentos empilhados fica uma fresta da cor do fundo, para que a divisão não dependa só da cor.
        nodes.push(svg('rect', { x: place(si, i), y: y(Math.max(to, from)), width: bw - 2, height: stacked && from > 0 && height > 3 ? height - 2 : height, rx: 2, class: `eco-bar ${color[si]}` }));
      }));
      const cut = block.split ? xs.indexOf(block.split.at) : -1;
      if (cut > 0) {
        const line = pad.l + (cut * plotW) / xs.length;
        const word = (text, at_, anchor) => { const node = svg('text', { x: at_, y: pad.t + 8, 'text-anchor': anchor, class: 'eco-axis' }); node.textContent = text; return node; };
        nodes.push(svg('line', { x1: line, x2: line, y1: pad.t, y2: H - pad.b, class: 'eco-split' }), word(block.split.before, line - 8, 'end'), word(block.split.after, line + 8, 'start'));
      }
      dots = [];
    } else {
      // A referência fica por baixo: onde as linhas coincidem, a alternativa continua visível.
      series.map((s, si) => [s, si]).sort((a, b) => Number(Boolean(b[0].reference)) - Number(Boolean(a[0].reference)))
        .forEach(([s, si]) => nodes.push(svg('polyline', { points: s.points.map((p, i) => `${x(i)},${y(p.y)}`).join(' '), class: `eco-line ${color[si]}`, fill: 'none' })));
      dots = series.map((s, si) => svg('circle', { r: 4, class: `eco-dot ${color[si]}`, hidden: '' }));
      nodes.push(...dots);
    }
    root.setAttribute('viewBox', `0 0 ${W} ${H}`);
    root.replaceChildren(...nodes);
    if (!tip.hidden) show(at);
  }

  function show(i) {
    at = Math.max(0, Math.min(xs.length - 1, i));
    guide.setAttribute('x1', x(at)); guide.setAttribute('x2', x(at)); guide.removeAttribute('hidden');
    series.forEach((s, si) => {
      const p = s.points[at], dot = dots[si];
      if (!dot) return;
      if (!p || p.y === null) { dot.setAttribute('hidden', ''); return; }
      dot.setAttribute('cx', x(at)); dot.setAttribute('cy', y(p.y)); dot.removeAttribute('hidden');
    });
    tip.replaceChildren(el('strong', { text: String(displayPeriod(xs[at])) }), el('dl', {}, series.flatMap((s, si) => (s.points[at] ? [
      el('dt', {}, [el('span', { class: `eco-swatch ${color[si]}`, 'aria-hidden': 'true' }), textSpan(s.label)]), el('dd', { text: s.points[at].y === null ? 'Sem registro' : chartValue(s.points[at].y, block.unit) })] : []))));
    tip.dataset.side = at > (xs.length - 1) / 2 ? 'left' : 'right';
    tip.style.setProperty('--at', `${(x(at) / W) * 100}%`);
    tip.hidden = false;
  }
  const hide = () => { tip.hidden = true; guide.setAttribute('hidden', ''); for (const dot of dots) dot.setAttribute('hidden', ''); };
  const near = (event) => {
    const box = root.getBoundingClientRect();
    const share = (((event.clientX - box.left) / (box.width || 1)) * W - pad.l) / (W - pad.l - pad.r);
    show(bars || xs.length === 1 ? Math.floor(share * xs.length) : Math.round(share * (xs.length - 1)));
  };
  // Depois do Esc, só um movimento de verdade reabre os valores: ao mudar o layout, o Safari reenvia o ponteiro parado.
  let still = null;
  plot.addEventListener('pointermove', (event) => {
    if (still === true) { still = `${event.clientX},${event.clientY}`; return; }
    if (still === `${event.clientX},${event.clientY}`) return;
    still = null; near(event);
  });
  plot.addEventListener('pointerdown', near);
  plot.addEventListener('pointerleave', () => { if (document.activeElement !== plot) hide(); });
  plot.addEventListener('blur', hide);
  plot.addEventListener('keydown', (event) => {
    const to = { ArrowRight: tip.hidden ? 0 : at + 1, ArrowLeft: tip.hidden ? xs.length - 1 : at - 1, Home: 0, End: xs.length - 1 }[event.key];
    if (event.key === 'Escape') { hide(); still = true; }
    if (to === undefined) return;
    event.preventDefault(); show(to);
  });
  draw(560);
  // A altura é fixa: redesenhar na largura real não desloca o que vem depois.
  if (typeof ResizeObserver === 'function') new ResizeObserver(([entry]) => { const width = Math.round(entry.contentRect.width); if (width > 0 && width !== W) draw(Math.max(260, width)); }).observe(plot);
  const legend = series.length > 1 ? el('ul', { class: 'eco-legend', role: 'list' }, series.map((s, si) => el('li', {}, [el('span', { class: `eco-swatch ${color[si]}`, 'aria-hidden': 'true' }), textSpan(s.label)]))) : null;
  return el('figure', { class: 'eco-chart' }, [plot, legend, block.note ? el('figcaption', { class: 'muted small', text: block.note }) : null]);
}

/** `under`: nível do título que fica logo acima do bloco, para a ordem dos títulos não pular nível. */
export function renderBlock(block, { under = 3 } = {}) {
  if (block.type === 'callout') return el('p', { class: `callout callout-${block.tone === 'attention' ? 'warning' : 'info'} compact` }, [icon('info', { size: 14 }), textSpan(sentence(block.text))]);
  const body = block.type === 'metrics' ? metricsBlock(block) : block.type === 'table' ? tableBlock(block) : block.type === 'chart' ? chartBlock(block) : null;
  if (!body) return null;
  // `bare`: o cartão em volta já tem o título.
  if (block.bare) return body;
  return el('section', { class: 'eco-block' }, [
    el('header', { class: 'eco-block-head' }, [el(under === 2 ? 'h3' : 'h4', { text: block.title || '' }), block.basis ? basisTag(block.basis) : null]),
    body
  ]);
}
