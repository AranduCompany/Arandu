// Monta a pergunta de cenários compostos a partir de campos declarados na tela. Não calcula nada: o texto
// carrega as hipóteses escritas pela pessoa (visíveis na conversa, sujeitas à guarda numérica do servidor)
// e os motores canônicos respondem no servidor. Campo vazio não vira zero nem valor padrão.
export const SCENARIO_FIELDS = Object.freeze([
  { key: 'cdi_pct', label: 'CDI (% a.a.)', min: 0, max: 100, unit: '% a.a.' },
  { key: 'ipca_annual_pct', label: 'IPCA (% a.a.)', min: -20, max: 100, unit: '% a.a.' },
  { key: 'fx_rate', label: 'Dólar (R$ por US$)', min: 0.0001, max: 1000, unit: 'R$ por US$', money: true },
  { key: 'ebitda_shock_pct', label: 'Variação do EBITDA (%)', min: -100, max: 1000, unit: '%' }
]);
export const MAX_SCENARIOS = 3;

const parse = (raw) => {
  const text = String(raw ?? '').trim().replace(/\s/g, '');
  if (!text) return { empty: true };
  const normalized = text.includes(',') ? text.replace(/\./g, '').replace(',', '.') : text;
  if (!/^[+-]?\d{1,12}(\.\d{1,6})?$/.test(normalized)) return { invalid: true };
  return { value: Number(normalized), text: (text.includes(',') ? text : text.replace('.', ',')).replace(/^\+/, '') };
};
const fmt = (field, parsed) => (field.money ? `R$ ${parsed.text}` : `${parsed.text}${field.unit.startsWith('%') ? '%' : ''}`);

/**
 * @param {{scenarios: Record<string,string>[], ebitda_brl?: string, denominator_brl?: string, covenant_title?: string}} input
 * @returns {{ok:true,text:string}|{ok:false,errors:string[]}}
 */
export function buildScenarioQuestion({ scenarios = [], ebitda_brl = '', denominator_brl = '', covenant_title = '' } = {}) {
  const errors = [];
  const lines = [];
  const used = scenarios.map((s) => s ?? {}).filter((s) => SCENARIO_FIELDS.some((f) => String(s[f.key] ?? '').trim()) || String(s.label ?? '').trim());
  if (used.length < 2) errors.push('Declare ao menos dois cenários; o primeiro é a referência.');
  if (used.length > MAX_SCENARIOS) errors.push(`No máximo ${MAX_SCENARIOS} cenários.`);
  used.slice(0, MAX_SCENARIOS).forEach((s, index) => {
    const label = String(s.label ?? '').trim().replace(/[\r\n]+/g, ' ').slice(0, 40) || (index === 0 ? 'Referência' : `Cenário ${index + 1}`);
    const parts = [];
    for (const field of SCENARIO_FIELDS) {
      const parsed = parse(s[field.key]);
      if (parsed.empty) continue;
      if (parsed.invalid || parsed.value < field.min || parsed.value > field.max) { errors.push(`${label}: ${field.label} fora do intervalo ou ilegível.`); continue; }
      parts.push(`${field.label.replace(/ \(.*\)/, '')} ${fmt(field, parsed)}`);
    }
    if (!parts.length) errors.push(`${label}: informe ao menos um fator.`);
    else lines.push(`${index === 0 ? 'Referência' : 'Alternativa'} "${label}": ${parts.join(', ')}.`);
  });
  const extra = [];
  const ebitda = parse(ebitda_brl), denominator = parse(denominator_brl), title = String(covenant_title ?? '').trim().replace(/[\r\n]+/g, ' ').slice(0, 120);
  const wantsEbitda = used.some((s) => String(s.ebitda_shock_pct ?? '').trim());
  if (wantsEbitda) {
    if (ebitda.empty || ebitda.invalid || ebitda.value <= 0) errors.push('Para variar o EBITDA, informe o EBITDA em reais.');
    else extra.push(`EBITDA de R$ ${ebitda.text}`);
    if (denominator.empty || denominator.invalid || denominator.value <= 0) errors.push('Para variar o EBITDA, informe o denominador do índice em reais.');
    else extra.push(`denominador do índice de R$ ${denominator.text}`);
    if (title.length < 3) errors.push('Para variar o EBITDA, informe o título do covenant registrado.');
    else extra.push(`covenant "${title}"`);
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, text: `Compare estes cenários compostos, cada canal com seu motor e sem total único entre canais. ${lines.join(' ')}${extra.length ? ` Para o EBITDA: ${extra.join(', ')}.` : ''}` };
}

/**
 * Mesmos campos do formulário, convertidos em etapas determinísticas de investigação (sem modelo): cada canal vai ao
 * seu motor canônico no servidor, com as hipóteses escritas pela pessoa como argumentos. Nada é calculado aqui e não
 * há total entre canais. Só CDI → compare_cdi_scenarios, com as mesmas hipóteses gravadas no plano (`plan.cdi_scenarios`);
 * CDI e IPCA → compare_multifactor_scenarios; só IPCA → compare_ipca_scenarios; dólar → compare_fx_scenarios (a base
 * é a taxa oficial do corte, no servidor). O primeiro cenário é a referência. EBITDA exige a fórmula do covenant, que
 * este formulário não pede: fica como etapa a completar na investigação, nunca com fórmula presumida.
 * @returns {{ok:true, plan:{cdi_scenarios?:object[]}, steps:{tool:string,args:object}[], pending:string[]}|{ok:false, errors:string[]}}
 */
export function buildScenarioSteps({ scenarios = [] } = {}) {
  const errors = [];
  const used = scenarios.map((s) => s ?? {}).filter((s) => SCENARIO_FIELDS.some((f) => String(s[f.key] ?? '').trim()) || String(s.label ?? '').trim());
  if (used.length < 2) errors.push('Declare ao menos dois cenários; o primeiro é a referência.');
  if (used.length > MAX_SCENARIOS) errors.push(`No máximo ${MAX_SCENARIOS} cenários.`);
  const rows = used.slice(0, MAX_SCENARIOS).map((s, index) => {
    const label = String(s.label ?? '').trim().replace(/[\r\n]+/g, ' ').replace(/[^\p{L}\p{N} .,+%/-]/gu, '').slice(0, 40) || (index === 0 ? 'Referência' : `Cenário ${index + 1}`);
    const values = {};
    for (const field of SCENARIO_FIELDS) {
      const parsed = parse(s[field.key]);
      if (parsed.empty) continue;
      if (parsed.invalid || parsed.value < field.min || parsed.value > field.max) { errors.push(`${label}: ${field.label} fora do intervalo ou ilegível.`); continue; }
      values[field.key] = String(parsed.value);
    }
    if (!Object.keys(values).length) errors.push(`${label}: informe ao menos um fator.`);
    return { label, values };
  });
  // Cada motor compara cenários com os mesmos fatores: fator declarado só em parte dos cenários é ambíguo.
  for (const key of ['cdi_pct', 'ipca_annual_pct', 'fx_rate', 'ebitda_shock_pct']) {
    const declared = rows.filter((r) => Object.hasOwn(r.values, key)).length;
    if (declared && declared !== rows.length) errors.push(`${SCENARIO_FIELDS.find((f) => f.key === key).label}: declare em todos os cenários ou em nenhum.`);
  }
  if (rows.some((r) => Object.hasOwn(r.values, 'cdi_pct') && Number(r.values.cdi_pct) <= 0)) errors.push('CDI precisa ser maior que zero.');
  if (rows.some((r) => Object.hasOwn(r.values, 'fx_rate') && Number(r.values.fx_rate) >= 100)) errors.push('Dólar: informe a taxa em R$ por US$ (menor que 100).');
  if (errors.length) return { ok: false, errors };
  const has = (key) => Object.hasOwn(rows[0].values, key);
  const pick = (pairs) => rows.map((r) => ({ label: r.label, ...Object.fromEntries(pairs.map(([from, to]) => [to, r.values[from]])) }));
  const plan = {};
  const steps = [];
  if (has('cdi_pct') && has('ipca_annual_pct')) steps.push({ tool: 'compare_multifactor_scenarios', args: { scenarios: pick([['cdi_pct', 'cdi_pct'], ['ipca_annual_pct', 'ipca_annual_pct']]) } });
  else if (has('cdi_pct')) { plan.cdi_scenarios = pick([['cdi_pct', 'cdi_pct']]); steps.push({ tool: 'compare_cdi_scenarios', args: { scenarios: plan.cdi_scenarios } }); }
  else if (has('ipca_annual_pct')) steps.push({ tool: 'compare_ipca_scenarios', args: { scenarios: pick([['ipca_annual_pct', 'ipca_annual_pct']]) } });
  if (has('fx_rate')) steps.push({ tool: 'compare_fx_scenarios', args: { scenarios: pick([['fx_rate', 'rate']]) } });
  return { ok: true, plan, steps, pending: has('ebitda_shock_pct') ? ['compare_covenant_ebitda'] : [] };
}
