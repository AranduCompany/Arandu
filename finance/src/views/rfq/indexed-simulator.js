// Simulação local; nenhuma alteração em proposta, negociação ou decisão.
import { fetchSgsDi, normalizeSgsDi } from '../../../../lib/finance/bcb-sgs-di.mjs';
import { el, money } from '../../core.js';
import { button, field, moneyControl } from '../../ui.js';
import { simulateIndexedCredit } from '../../../../lib/finance/indexed-credit.mjs';
import { buildAmortizationSchedule } from '../../../../lib/finance/amortization.mjs';

export function indexedSimulator() {
  const section = el('details', { class: 'comparison-evidence', id: 'indexed-credit-simulator' });
  section.append(el('summary', { text: 'Simular crédito CDI e comparar com prefixado' }));
  const input = (value = '', type = 'text') => el('input', { class: 'input', type, value });
  const cash = (value) => moneyControl({ class: 'input', value, readout: 'money' });
  const principal = cash(), term = input(), start = input('', 'date'), annual = input(), percentage = input('100'), spread = input('0'), fees = cash('0'), fixed = input(), source = input(), holidays = input();
  const mode = el('select', { class: 'input' }, [el('option', { value: 'projection', text: 'Projeção anual constante' }), el('option', { value: 'observed', text: 'Série histórica informada' })]);
  const stressAnnual = input(), stressSpread = input();
  const asOf = input('', 'date');
  const observations = el('textarea', { class: 'input', rows: '4', placeholder: '2024-01-02=0.00043739' });
  const sgsFile = el('input', { class: 'input', type: 'file', accept: '.json,application/json' });
  const sgsStatus = el('p', { class: 'small muted', 'aria-live': 'polite' });
  sgsFile.addEventListener('change', async () => {
    try {
      const file = sgsFile.files[0];
      if (!file || file.size > 1000000) throw Error('Selecione um arquivo JSON de até 1 MB.');
      const raw = JSON.parse(await file.text());
      const series = normalizeSgsDi(raw.rows, { collectedAt: raw.collectedAt, asOf: asOf.value });
      observations.value = series.observations.map(({ date, dailyRate }) => date + '=' + dailyRate).join('\n');
      mode.value = 'observed';
      source.value = series.source + ' | coleta declarada: ' + series.collected_at;
      observations.dispatchEvent(new Event('input'));
      sgsStatus.textContent = series.observations.length + ' observações importadas. Confira datas e calendário antes de simular.';
    } catch (error) {
      sgsStatus.textContent = error.message;
    }
  });
  const officialFrom = input('', 'date');
  const officialThrough = input('', 'date');
  const officialStatus = el('p', { class: 'small muted', 'aria-live': 'polite' });
  let officialReport = null;
  let requestVersion = 0;
  const applyOfficial = button('Aplicar série consultada', { onClick: () => {
    if (!officialReport) return;
    observations.value = officialReport.observations.map(({ date, dailyRate }) => date + '=' + dailyRate).join('\n');
    mode.value = 'observed';
    asOf.value = officialReport.as_of;
    source.value = `${officialReport.source} | coleta direta UTC: ${officialReport.collected_at}`;
    observations.dispatchEvent(new Event('input'));
    officialStatus.textContent = 'Série aplicada com referência na data da coleta. Confira feriados e cobertura antes de simular.';
  } });
  applyOfficial.disabled = true;
  const fetchOfficial = button('Consultar DI no Banco Central', { onClick: async () => {
    const version = ++requestVersion;
    officialReport = null;
    applyOfficial.disabled = true;
    fetchOfficial.disabled = true;
    officialStatus.textContent = 'Consultando série DI…';
    try {
      const report = await fetchSgsDi({ from: officialFrom.value, through: officialThrough.value });
      if (version !== requestVersion) return;
      officialReport = report;
      applyOfficial.disabled = false;
      officialStatus.textContent = `${report.observations.length} observações retornadas pelo Banco Central. A consulta atual não certifica publicação ou revisões em datas anteriores.`;
    } catch (error) {
      if (version === requestVersion) officialStatus.textContent = `Consulta indisponível: ${error.message}`;
    } finally {
      if (version === requestVersion) fetchOfficial.disabled = false;
    }
  } });
  for (const control of [officialFrom, officialThrough]) control.addEventListener('input', () => {
    requestVersion++;
    officialReport = null;
    applyOfficial.disabled = true;
    fetchOfficial.disabled = false;
    officialStatus.textContent = '';
  });
  const officialPanel = el('details', { class: 'comparison-evidence' }, [
    el('summary', { text: 'Consultar histórico DI do Banco Central' }),
    field({ label: 'Data inicial da consulta DI', control: officialFrom }),
    field({ label: 'Data final da consulta DI', control: officialThrough }),
    fetchOfficial, applyOfficial, officialStatus
  ]);
  const system = el('select', { class: 'input' }, [['price', 'PRICE'], ['sac', 'SAC'], ['bullet', 'Pagamento único']].map(([value, text]) => el('option', { value, text })));
  const result = el('div', { class: 'stack', 'aria-live': 'polite' });
  for (const control of [principal, term, start, annual, percentage, spread, fees, fixed, source, holidays, system, mode, asOf, observations, stressAnnual, stressSpread]) {
    control.addEventListener('input', () => result.replaceChildren());
    control.addEventListener('change', () => result.replaceChildren());
  }
  const number = (node) => node.value.trim() === '' ? NaN : Number(node.value.replace(',', '.'));
  const dec = (node) => node.value.trim().replace(',', '.');
  const run = () => {
    const calendar = holidays.value.trim();
    if (!calendar) { result.replaceChildren(el('p', { role: 'alert', class: 'callout callout-error compact', text: 'Informe os feriados ou escreva nenhum após conferir o calendário.' })); return; }
    const assumptions = { principal: number(principal), termMonths: number(term), startDate: start.value, mode: mode.value, asOf: asOf.value, observations: observations.value.trim() ? observations.value.trim().split(/\r?\n/).map((line) => { const parts = line.trim().split('='); return { date: parts[0]?.trim(), dailyRate: parts.length === 2 ? parts[1].trim() : undefined };  }) : [], annualDiPct: dec(annual), percentage: dec(percentage), annualSpreadPct: dec(spread), feesAmount: number(fees), system: system.value, source: source.value, holidays: calendar.toLowerCase() === 'nenhum' ? [] : calendar.split(',').map((v) => v.trim()) };
    const out = simulateIndexedCredit(assumptions);
    if (!out.ok) { result.replaceChildren(el('p', { role: 'alert', class: 'callout callout-error compact', text: out.reason })); return; }
    const alternative = buildAmortizationSchedule({ principal: number(principal), termMonths: number(term), monthlyRatePct: number(fixed), feesAmount: number(fees), system: system.value });
    if (!alternative.ok) { result.replaceChildren(el('p', { role: 'alert', class: 'callout callout-error compact', text: `Prefixado: ${alternative.reason}` })); return; }
    let sensitivity = null;
    if (stressAnnual.value.trim() || stressSpread.value.trim()) {
      if (mode.value !== 'projection' || !stressAnnual.value.trim() || !stressSpread.value.trim()) { result.replaceChildren(el('p', { role: 'alert', class: 'callout callout-error compact', text: 'Para a sensibilidade, selecione projeção e informe CDI e spread alternativos.' })); return; }
      sensitivity = simulateIndexedCredit({ ...assumptions, annualDiPct: dec(stressAnnual), annualSpreadPct: dec(stressSpread) });
      if (!sensitivity.ok) { result.replaceChildren(el('p', { role: 'alert', class: 'callout callout-error compact', text: `Cenário alternativo: ${sensitivity.reason}` })); return; }
    }
    const rows = out.schedule.rows.map((row, i) => el('tr', {}, [
      el('td', { dataset: { label: 'Período' }, text: `${out.periods[i].start} a ${out.periods[i].end}` }),
      el('td', { dataset: { label: 'Dias úteis' }, text: String(out.periods[i].businessDays) }),
      el('td', { dataset: { label: 'Fator' }, text: out.periods[i].combinedFactor }),
      el('td', { dataset: { label: 'Saldo inicial' }, text: money(row.opening_balance) }),
      el('td', { dataset: { label: 'Juros' }, text: money(row.interest) }),
      el('td', { dataset: { label: 'Amortização' }, text: money(row.amortization) }),
      el('td', { dataset: { label: 'Parcela' }, text: money(row.installment) }),
      el('td', { dataset: { label: 'Saldo final' }, text: money(row.closing_balance) })
    ]));
    result.replaceChildren(
      el('p', { class: 'callout callout-info compact', text: `${out.mode === 'projection' ? 'Projeção informada, não garantida' : 'Série histórica informada pelo usuário, não verificada'}. Estimativa não contratual. Não é CET; tarifas são pagas à parte. Não inclui impostos nem seguros.` }),
      el('p', { text: `${out.mode === 'projection' ? 'CDI estimado' : 'CDI histórico simulado'}: juros ${money(out.schedule.totals.interest)}; parcelas ${money(out.schedule.totals.installments)}; tarifas ${money(out.schedule.totals.fees)}; total estimado ${money(out.schedule.totals.total_cost)}.` }),
      el('p', { text: `Prefixado informado: juros ${money(alternative.totals.interest)}; parcelas ${money(alternative.totals.installments)}; tarifas ${money(alternative.totals.fees)}; total estimado ${money(alternative.totals.total_cost)}.` }),
      ...(sensitivity ? [el('section', { 'aria-label': 'Sensibilidade CDI e spread', class: 'stack-sm' }, [
        el('h4', { text: 'Sensibilidade: cenário alternativo' }),
        el('p', { text: `CDI ${sensitivity.annualDiPct}% a.a. e spread ${sensitivity.annualSpreadPct}% a.a.; juros ${money(sensitivity.schedule.totals.interest)}; parcelas ${money(sensitivity.schedule.totals.installments)}; total estimado ${money(sensitivity.schedule.totals.total_cost)}.` }),
        el('p', { class: 'small muted', text: 'Cenário determinístico informado, não é previsão. Demais premissas iguais ao cenário base.' }),
        el('div', { class: 'table-scroll' }, [el('table', { class: 'data-table' }, [el('thead', {}, el('tr', {}, ['Período', 'Parcela base', 'Parcela alternativa', 'Saldo base', 'Saldo alternativo'].map((text) => el('th', { text })))), el('tbody', {}, sensitivity.schedule.rows.map((row, i) => el('tr', {}, [el('td', { text: String(row.period) }), el('td', { text: money(out.schedule.rows[i].installment) }), el('td', { text: money(row.installment) }), el('td', { text: money(out.schedule.rows[i].closing_balance) }), el('td', { text: money(row.closing_balance) })])))])])
      ])] : []),
      el('p', { class: 'small muted', text: `Premissas: ${out.mode === 'projection' ? `CDI ${out.annualDiPct}% a.a. projetado constante, taxa diária ${out.dailyDi}` : `série diária declarada até ${out.asOf}`}, ${out.percentage}% do CDI, spread ${out.annualSpreadPct}% a.a. efetivo; base 252; taxa diária do spread ${out.dailySpread}, arredondada a 8 casas. Fatores multiplicados, datas inicial inclusiva e final exclusiva; vencimentos mensais sem ajuste. Fonte: ${out.source}. Feriados declarados: ${out.holidays.join(', ') || 'nenhum'}.` }),
      el('div', { class: 'table-scroll' }, [el('table', { class: 'data-table' }, [el('thead', {}, el('tr', {}, ['Período', 'Dias úteis', 'Fator', 'Saldo inicial', 'Juros', 'Amortização', 'Parcela', 'Saldo final'].map((text) => el('th', { text })))), el('tbody', {}, rows)])])
    );
  };
  section.append(el('div', { class: 'stack' }, [
    el('p', { class: 'small muted', text: 'Simulação local: informe projeção ou série histórica completa e confira todos os feriados do período. Datas de vencimento não são ajustadas. Nenhum dado é salvo.' }),
    el('div', { class: 'scenario-grid' }, [field({ label: 'Principal (R$)', control: principal }), field({ label: 'Prazo simulado (meses)', control: term }), field({ label: 'Data inicial (dia 1 a 28)', control: start }), field({ label: 'Amortização', control: system }), field({ label: 'Tipo de trajetória CDI', control: mode }), field({ label: 'CDI projetado (% ao ano; só projeção)', control: annual }), field({ label: 'Referência da série histórica (só histórico)', control: asOf }), field({ label: 'Taxas históricas: uma linha AAAA-MM-DD=fração diária', control: observations }), field({ label: 'Percentual do CDI (%)', control: percentage }), field({ label: 'Spread efetivo (% ao ano)', control: spread }), field({ label: 'CDI alternativo (% ao ano; opcional)', control: stressAnnual }), field({ label: 'Spread alternativo (% ao ano; opcional)', control: stressSpread }), field({ label: 'Tarifas à parte (R$)', control: fees }), field({ label: 'Taxa prefixada (% ao mês)', control: fixed }), field({ label: 'Fonte da projeção e calendário', control: source }), field({ label: 'Feriados ISO separados por vírgula, ou nenhum', control: holidays })]),
    officialPanel,
    field({ label: 'Importar arquivo da série DI (SGS 12)', control: sgsFile, hint: 'Informe antes a data de referência histórica. O JSON deve ter rows com data e valor do SGS e collectedAt com a data e hora UTC da coleta declarada.' }), sgsStatus,
    button('Simular estruturas', { variant: 'primary', onClick: run }), result
  ]));
  return section;
}
