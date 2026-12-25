// Monta a pergunta de cenários compostos a partir de campos declarados na tela. Não calcula nada: o texto
// carrega as hipóteses escritas pela pessoa (visíveis na conversa, sujeitas à guarda numérica do servidor)
// e os motores canônicos respondem no servidor. Campo vazio não vira zero nem valor padrão.
import { moneyInput } from './money-input.mjs';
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
// Reais escritos como a pessoa escreve: "3.000.000" é três milhões, não um número ilegível.
const money = (raw) => {
  if (!String(raw ?? '').trim()) return { empty: true };
  const value = moneyInput(raw);
  return Number.isFinite(value) ? { value, text: value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) } : { invalid: true };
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
  const ebitda = money(ebitda_brl), denominator = money(denominator_brl), title = String(covenant_title ?? '').trim().replace(/[\r\n]+/g, ' ').slice(0, 120);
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
