import { el, money, plural } from '../../core.js';
import { button, field, moneyControl } from '../../ui.js';
import { moneyInput, moneyShown } from '../../../../lib/finance/money-input.mjs';
import { projectStructuredFunding } from '../../../../lib/finance/structured-funding-plan.mjs';
import { compareStructuredRefinancing } from '../../../../lib/finance/structured-refinancing.mjs';
import { compareStructuredScenarioVersions, createStructuredScenario, reviseStructuredScenario, readStructuredScenario } from '../../../../lib/finance/structured-scenario.mjs';
import { simulateStructuredCredit } from '../../../../lib/finance/structured-credit.mjs';

export function structuredSimulator(ctx) {
  const panel = el('details', { class: 'comparison-evidence', id: 'structured-credit-simulator' });
  panel.append(el('summary', { text: 'Estruturar crédito: carência capitalizada, amortizações e custos' }));
  const controls = {};
  let latestInput = null, scenarioDocument = null;
  const scenarioName = el('input', { class: 'input', value: 'Meu cenário' });
  const notes = el('textarea', { class: 'input', rows: '2' });
  const portableResult = el('p', { class: 'small muted', 'aria-live': 'polite' });
  const input = (key, label, value = '') => {
    const control = label.includes('(R$)') ? moneyControl({ class: 'input', value, readout: 'money' }) : el('input', { class: 'input', value, inputmode: 'decimal' }); controls[key] = control;
    return field({ label, control });
  };
  const system = el('select', { class: 'input' }, [['price', 'PRICE'], ['sac', 'SAC'], ['custom', 'Personalizada']].map(([value, text]) => el('option', { value, text })));
  const events = (key, label, placeholder) => {
    const control = el('textarea', { class: 'input', rows: '3', placeholder }); controls[key] = control;
    return field({ label, control });
  };
  const result = el('div', { class: 'stack', 'aria-live': 'polite' });
  const number = value => value.trim() ? Number(value.replace(',', '.')) : NaN;
  const parse = node => node.value.trim() ? node.value.trim().split(/\r?\n/).map(line => {
    const parts = line.split('='); if (parts.length !== 2) throw Error('Use uma linha por evento: período=valor.');
    return { period: number(parts[0]), amount: moneyInput(parts[1]) };
  }) : [];
  const run = (restored) => {
    refiResult.replaceChildren();
    fundingResult.replaceChildren();
    try {
      const costs = [];
      for (const key of ['upfront', 'financed']) costs.push({ id: key, payment: key, amount: number(controls[key].value) });
      for (const [i, event] of parse(controls.costs).entries()) costs.push({ id: `period-${i}`, payment: 'periodic', ...event });
      const calculationInput = restored ?? { principal: number(controls.principal.value), monthlyRatePct: number(controls.rate.value), termMonths: number(controls.term.value), graceMonths: number(controls.grace.value), system: system.value, costs, amortizations: parse(controls.amortizations), extras: parse(controls.extras) };
      const out = simulateStructuredCredit(calculationInput);
      if (!out.ok) throw Error(out.reason);
      latestInput = calculationInput;
      const t = out.totals;
      result.replaceChildren(
        el('p', { text: `Dívida inicial ${money(t.initial_debt)}; líquido recebido ${money(t.net_proceeds)}; juros capitalizados ${money(t.capitalized_interest)}; juros totais ${money(t.total_interest)}; custos adicionais ${money(t.additional_costs)}; pagamentos ${money(t.payments)}; custo financeiro ${money(t.total_financial_cost)}.` }),
        el('div', { class: 'table-scroll' }, [el('table', { class: 'data-table' }, [
          el('thead', {}, el('tr', {}, ['Período', 'Saldo inicial', 'Juros', 'Capitalizados', 'Amortização da dívida', 'Extraordinária', 'Custos', 'Pagamento', 'Saldo final'].map(text => el('th', { text })))),
          el('tbody', {}, out.rows.map(row => el('tr', {}, ['period', 'opening_balance', 'interest', 'capitalized_interest', 'debt_repayment', 'extraordinary_repayment', 'costs', 'payment', 'closing_balance'].map(key => el('td', { text: key === 'period' ? String(row[key]) : money(row[key]) })))))
        ])]),
        el('details', {}, [el('summary', { text: 'Fluxos líquidos da empresa' }), el('ul', {}, out.cash_flows.map(flow => el('li', { text: `Período ${flow.period}: ${money(flow.amount)}` })))]),
        el('ul', { class: 'small muted' }, out.assumptions.map(text => el('li', { text })))
      );
    } catch (error) { latestInput = null; result.replaceChildren(el('p', { role: 'alert', class: 'callout callout-error compact', text: error.message })); }
  };
  const structureForm = el('form', { 'aria-label': 'Premissas da estrutura financeira', class: 'stack' });
  structureForm.addEventListener('submit', event => event.preventDefault());
  panel.append(structureForm);
  structureForm.append(el('p', { class: 'small muted', text: 'Simulação temporária em BRL. O prazo total inclui a carência com juros capitalizados mensalmente em centavos. Eventos são amortizações da dívida, não parcelas totais. Extras ocorrem após a parcela regular; no PRICE/SAC reduzem parcelas futuras mantendo o prazo. Custos são valores fixos informados, sem alíquotas presumidas.' }),
    input('principal', 'Principal liberado (R$)'), input('rate', 'Taxa efetiva mensal (%)'), input('term', 'Prazo total (meses)'), input('grace', 'Carência capitalizada (meses)', '0'), field({ label: 'Estrutura', control: system }),
    input('upfront', 'Custos à vista (R$)', '0'), input('financed', 'Custos financiados (R$)', '0'),
    events('costs', 'Custos por período: período=valor (R$)', '1=10\n2=10'),
    events('amortizations', 'Amortizações personalizadas: período=valor (R$)', '3=500\n4=500'),
    events('extras', 'Amortizações extraordinárias: período=valor (R$)', '3=100'),
    button('Calcular estrutura financeira', { onClick: () => run() }), result);
  const imported = el('input', { class: 'input', type: 'file', accept: '.json,application/json' });
  const baseline = el('select', { class: 'input' });
  const alternative = el('select', { class: 'input' });
  const versionReview = el('div', { class: 'stack', hidden: true });
  const comparisonResult = el('div', { 'aria-live': 'polite' });
  function restoreVersion(version) {
    const value = version.input;
      controls.principal.value = String(value.principal); controls.rate.value = String(value.monthlyRatePct);
      controls.term.value = String(value.termMonths); controls.grace.value = String(value.graceMonths || 0); system.value = value.system;
      const costs = value.costs || [];
      for (const payment of ['upfront', 'financed']) controls[payment].value = String(costs.filter(c => c.payment === payment).reduce((sum, c) => sum + Math.round(c.amount * 100), 0) / 100);
      const lines = entries => entries.map(e => `${e.period}=${moneyShown(e.amount)}`).join('\n');
      controls.costs.value = lines(costs.filter(c => c.payment === 'periodic'));
      controls.amortizations.value = lines(value.amortizations || []); controls.extras.value = lines(value.extras || []);
    notes.value = version.assumptions;
    run(value);
  }
  function refreshVersions() {
    const versions = scenarioDocument.versions;
    const options = () => versions.map(({ number }) => el('option', { value: String(number), text: `Versão ${number}` }));
    baseline.replaceChildren(...options());
    alternative.replaceChildren(...options());
    alternative.value = String(versions.at(-1).number);
    comparisonResult.replaceChildren();
    versionReview.hidden = false;
  }
  const differenceText = cents => {
    const negative = cents.startsWith('-');
    const digits = (negative ? cents.slice(1) : cents).padStart(3, '0');
    return `${negative ? '−' : ''}R$ ${digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${digits.slice(-2)}`;
  };
  const compareVersions = () => {
    try {
      const result = compareStructuredScenarioVersions(scenarioDocument, Number(baseline.value), Number(alternative.value));
      const labels = { net_proceeds: 'Líquido recebido', total_interest: 'Juros totais', additional_costs: 'Custos adicionais', payments: 'Pagamentos', total_financial_cost: 'Custo financeiro' };
      comparisonResult.replaceChildren(
        el('p', { text: `Versão ${result.base.number}: ${result.base.assumptions || 'sem premissas descritas'}. Versão ${result.alternative.number}: ${result.alternative.assumptions || 'sem premissas descritas'}.` }),
        el('ul', {}, result.metrics.map(row => el('li', { text: `${labels[row.key]}: ${money(row.base)} → ${money(row.alternative)}. Diferença ${differenceText(row.difference)}.` })))
      );
    } catch (error) { comparisonResult.replaceChildren(el('p', { role: 'alert', text: error.message })); }
  };
  versionReview.append(
    field({ label: 'Versão de referência do arquivo', control: baseline }),
    field({ label: 'Versão alternativa do arquivo', control: alternative }),
    button('Comparar versões do arquivo', { onClick: compareVersions }),
    button('Carregar versão alternativa no simulador', { onClick: () => {
      const version = scenarioDocument.versions.find(item => item.number === Number(alternative.value));
      if (version) restoreVersion(version);
    } }),
    comparisonResult
  );
  for (const select of [baseline, alternative]) select.addEventListener('change', () => comparisonResult.replaceChildren());
  imported.addEventListener('change', async () => {
    try {
      const file = imported.files[0];
      if (!file || file.size > 100000) throw Error('Selecione arquivo JSON de até 100 KB.');
      const doc = readStructuredScenario(JSON.parse(await file.text()));
      scenarioDocument = doc;
      scenarioName.value = doc.name;
      restoreVersion(doc.versions.at(-1));
      refreshVersions();
      portableResult.textContent = `Cenário importado: ${doc.versions.length} versões preservadas no arquivo. Revise as entradas.`;
    } catch (error) { portableResult.textContent = error.message; }
  });
  const download = doc => {
    const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
    if (blob.size > 100000) throw Error('Histórico excede 100 KB; crie um novo cenário.');
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'arandu-cenario-financeiro.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const exportScenario = () => {
    try {
      if (!latestInput) throw Error('Calcule a estrutura com as entradas atuais antes de exportar.');
      const next = scenarioDocument ? reviseStructuredScenario(scenarioDocument, { input: latestInput, assumptions: notes.value }) : createStructuredScenario({ name: scenarioName.value, input: latestInput, assumptions: notes.value });
      next.name = scenarioName.value;
      const valid = readStructuredScenario(next);
      download(valid);
      scenarioDocument = valid;
      refreshVersions();
      portableResult.textContent = `Versão ${valid.versions.length} exportada. Arquivo local; não salvo na organização.`;
    } catch (error) { portableResult.textContent = error.message; }
  };
  panel.append(el('h4', { text: 'Reutilizar cenário por arquivo' }), el('p', { class: 'small muted', text: 'O arquivo preserva entradas, hipóteses e versões para reprodução. Não é cenário persistido na organização nem snapshot aprovado.' }), field({ label: 'Nome do cenário portátil', control: scenarioName }), field({ label: 'Hipóteses e origem informadas pelo usuário', control: notes }), button('Exportar cenário com versões', { onClick: exportScenario }), field({ label: 'Importar cenário JSON', control: imported }), portableResult, versionReview);
  if (ctx?.organization?.id && ctx.mode !== 'demo') {
    const organization_id = ctx.organization.id;
    const picker = el('select', { class: 'input' });
    const status = el('p', { role: 'status', 'aria-live': 'polite' });
    const box = el('fieldset', { class: 'stack' });
    let selection = null;
    let savedDocument = null;
    let scenarios = new Map();
    let savedVersions = [];
    const request = async action => {
      box.disabled = true;
      status.textContent = 'Carregando cenários…';
      try { status.textContent = await action(); }
      catch (error) { status.textContent = error.message || 'Não foi possível acessar os cenários.'; }
      finally { box.disabled = false; }
    };
    const list = async () => {
      const { rows } = await ctx.api(`lab-scenarios?organization_id=${encodeURIComponent(organization_id)}`);
      scenarios = new Map(rows.map(row => [row.id, row]));
      picker.replaceChildren(...rows.map(row => el('option', {
        value: row.id, text: row.archived_at ? `${row.name} (arquivado)` : row.name
      })));
      return rows.length ? 'Selecione um cenário para abrir o histórico.' : 'Nenhum cenário salvo na organização.';
    };
    const open = async id => {
      const { rows } = await ctx.api(`lab-scenarios/versions?organization_id=${encodeURIComponent(organization_id)}&id=${encodeURIComponent(id)}`);
      if (!rows.length) throw Error('Nenhuma versão disponível para esse cenário.');
      const name = scenarios.get(id)?.name;
      const versions = rows.toReversed();
      const doc = readStructuredScenario({ schema: 'arandu-structured-scenario-v1', name,
        versions: versions.map(row => ({ number: row.version, methodology: row.methodology, assumptions: row.assumptions, input: row.inputs })) });
      selection = id;
      savedVersions = versions;
      savedDocument = doc;
      scenarioDocument = doc;
      scenarioName.value = doc.name;
      restoreVersion(doc.versions.at(-1));
      refreshVersions();
      return `Cenário aberto. ${plural(versions.length, 'versão', 'versões')}.`;
    };
    const write = operation => request(async () => {
      const existing = operation === 'revise' || operation === 'archive';
      if (existing && !selection) throw Error('Abra um cenário salvo primeiro.');
      if (['create', 'revise'].includes(operation) && !latestInput) throw Error('Calcule a estrutura antes de salvar.');
      const source = savedVersions.find(item => item.version === Number(alternative.value));
      if (operation === 'duplicate' && !source) throw Error('Abra um cenário salvo e selecione a versão alternativa.');
      const response = await ctx.send(`lab-scenarios/${operation}`, {
        organization_id, id: selection, expected_version: savedVersions.at(-1)?.version,
        name: scenarioName.value, input: latestInput, assumptions: notes.value, source_version_id: source?.id
      });
      await list();
      picker.value = response.scenario.id;
      await open(response.scenario.id);
      return operation === 'archive' ? 'Cenário arquivado. Histórico preservado.' : 'Cenário salvo na organização.';
    });
    box.append(el('legend', { text: 'Cenários da organização' }), field({ label: 'Cenário salvo', control: picker }),
      button('Consultar cenários salvos', { onClick: () => request(list) }),
      button('Abrir cenário salvo', { onClick: () => request(() => open(picker.value)) }),
      button('Exportar histórico salvo', { onClick: () => request(() => {
        if (!savedDocument) throw Error('Abra um cenário salvo primeiro.');
        download(savedDocument);
        return 'Histórico salvo exportado.';
      }) }),
      ...(ctx.can('edit_scenario') ? [
        button('Salvar novo cenário', { onClick: () => write('create') }),
        button('Salvar revisão do cenário aberto', { onClick: () => write('revise') }),
        button('Duplicar versão salva selecionada', { onClick: () => write('duplicate') }),
        button('Arquivar cenário aberto', { onClick: () => write('archive') })
      ] : []), status);
    panel.append(box);
    panel.addEventListener('toggle', () => { if (panel.open && !status.textContent) request(list); });
    imported.addEventListener('change', () => { selection = null; savedVersions = []; savedDocument = null; });
  }
  const refi = {}, refiResult = el('div', { class: 'stack', 'aria-live': 'polite' });
  const refiField = (key, label, value = '') => { const control = label.includes('(R$)') ? moneyControl({ class: 'input', value, readout: 'money' }) : el('input', { class: 'input', value, inputmode: 'decimal' }); refi[key] = control; control.addEventListener('input', () => refiResult.replaceChildren()); return field({ label, control }); };
  const refiSystem = el('select', { class: 'input' }, ['price', 'sac'].map(value => el('option', { value, text: value.toUpperCase() })));
  refiSystem.addEventListener('change', () => refiResult.replaceChildren());
  const compareRefinancing = () => {
    if (!latestInput) { refiResult.replaceChildren(el('p', { role: 'alert', text: 'Calcule a estrutura atual antes de comparar refinanciamento.' })); return; }
    const out = compareStructuredRefinancing(latestInput, { afterPeriod: number(refi.period.value), settlementFee: number(refi.fee.value), discountRatePct: refi.discount.value.trim() ? number(refi.discount.value) : undefined, replacement: { monthlyRatePct: number(refi.rate.value), termMonths: number(refi.term.value), system: refiSystem.value, costs: [{ id: 'upfront', payment: 'upfront', amount: number(refi.upfront.value) }, { id: 'financed', payment: 'financed', amount: number(refi.financed.value) }] } });
    if (!out.ok) { refiResult.replaceChildren(el('p', { role: 'alert', text: out.reason })); return; }
    refiResult.replaceChildren(el('p', { text: `Liquidação estimada ${money(out.estimated_payoff)}. Manter: pagamentos futuros ${money(out.keeping_payments)}. Refinanciar: pagamentos e custos à vista ${money(out.replacement_payments_and_upfront)}. Diferença nominal ${money(out.nominal_difference)}.` }), ...(out.present_value ? [el('p', { text: `Valor presente na data de referência, à taxa de ${out.present_value.monthly_discount_rate_pct}% ao mês. Manter ${money(out.present_value.keeping)}. Refinanciar ${money(out.present_value.replacement)}. Diferença ${money(out.present_value.difference)}.` })] : []), el('ul', { class: 'small muted' }, out.assumptions.map(text => el('li', { text }))));
  };
  const refinancingForm = el('form', { 'aria-label': 'Premissas do refinanciamento', class: 'stack' });
  refinancingForm.addEventListener('submit', event => event.preventDefault());
  panel.append(refinancingForm);
  refinancingForm.append(el('h4', { text: 'Comparar manter versus refinanciar' }), el('p', { class: 'small muted', text: 'Use uma referência logo após o pagamento de um período. A nova liberação cobre a liquidação estimada; custos à vista são desembolsados pela empresa. Comparação nominal, com hipótese de encerramento dos custos futuros da dívida anterior.' }), refiField('period', 'Refinanciamento após período', '0'), refiField('fee', 'Custo conhecido de liquidação (R$)', '0'), refiField('rate', 'Nova taxa efetiva mensal (%)'), refiField('term', 'Novo prazo total (meses)'), field({ label: 'Nova estrutura', control: refiSystem }), refiField('upfront', 'Novos custos à vista (R$)', '0'), refiField('financed', 'Novos custos financiados (R$)', '0'), refiField('discount', 'Taxa mensal de desconto comum (%)'), button('Comparar refinanciamento', { onClick: compareRefinancing }), refiResult);
  const firstDue = el('input', { class: 'input', type: 'date' }), leadTime = el('input', { class: 'input', type: 'number', min: '0', max: '365', value: '30' });
  const fundingResult = el('div', { class: 'stack', 'aria-live': 'polite' });
  const plan = () => {
    if (!latestInput) { fundingResult.replaceChildren(el('p', { role: 'alert', text: 'Calcule a estrutura atual antes de projetar calendário.' })); return; }
    const out = projectStructuredFunding(latestInput, { firstDueDate: firstDue.value, leadTimeDays: number(leadTime.value) });
    if (!out.ok) { fundingResult.replaceChildren(el('p', { role: 'alert', text: out.reason })); return; }
    const dateText = iso => iso.split('-').reverse().join('/');
    fundingResult.replaceChildren(el('ul', {}, out.rows.map(row => el('li', { text: `${dateText(row.due_date)}: pagamento projetado ${money(row.amount)}; iniciar negociação até ${dateText(row.negotiation_start)} pela antecedência informada.` }))), el('ul', { class: 'small muted' }, out.assumptions.map(text => el('li', { text }))));
  };
  for (const control of [firstDue, leadTime]) control.addEventListener('input', () => fundingResult.replaceChildren());
  panel.append(el('h4', { text: 'Calendário prospectivo do cenário' }), el('p', { class: 'small muted', text: 'Projeção do cenário calculado. Não são obrigações contratadas ou caixa realizado. Informe o vencimento do primeiro período (incluindo carência), dia de 1 a 28, sem ajuste de feriados.' }), field({ label: 'Primeiro vencimento projetado', control: firstDue }), field({ label: 'Antecedência para negociação (dias corridos)', control: leadTime }), button('Projetar calendário de captação', { onClick: plan }), fundingResult);
  for (const control of [...Object.values(controls), system]) control.addEventListener('input', () => { latestInput = null; result.replaceChildren(); refiResult.replaceChildren(); fundingResult.replaceChildren(); portableResult.textContent = ''; });
  return panel;
}
