// Valor em reais digitado por uma pessoa: "1.234,56", "1234,56", "1234.56" ou "400.000".
// Ponto seguido de grupos de três algarismos é separador de milhar, como se escreve em português: "400.000" é quatrocentos
// mil, nunca quatrocentos. Vale só para dinheiro: em taxa ou percentual, "1.250" continua ambíguo e segue a regra do campo.
// Grupo que começa em zero não é milhar: "0.125" é uma fração (tarifa por transação).
// Texto que não é número devolve NaN: quem chama diz o erro, nunca assume zero.
export function moneyInput(text) {
  const value = String(text ?? '').trim().replace(/^R\$/, '').replace(/\s/g, '');
  if (!/^-?\d[\d.]*(,\d+)?$/.test(value)) return NaN;
  if (value.includes(',') || /^-?[1-9]\d{0,2}(\.\d{3})+$/.test(value)) return Number(value.replace(/\./g, '').replace(',', '.'));
  return Number(value);
}

/** Taxa, percentual ou índice: vírgula ou ponto é decimal ("1,45" e "1.45"). Com os dois, não se adivinha: NaN. */
export function rateInput(text) {
  const value = String(text ?? '').trim().replace(/%$/, '').trim();
  return /^-?\d+([.,]\d+)?$/.test(value) ? Number(value.replace(',', '.')) : NaN;
}

/** O que foi digitado → texto canônico ("400000.5"), '' quando vazio. O que não dá para ler volta como está, para ser recusado. */
export function moneyCanonical(text, read = moneyInput) {
  const typed = String(text ?? '').trim();
  const value = typed ? read(typed) : NaN;
  return Number.isFinite(value) ? String(value) : typed;
}

/** Valor vindo do código ("400000.5") → texto do campo ("400000,5"). Com ponto, "400.125" seria relido como milhar. */
/** Valor já lido de volta ao campo como a pessoa escreveria: 42000000 → "42.000.000,00". O que não é número volta como está. */
export const moneyTyped = (value) => { const n = typeof value === 'number' ? value : /^-?\d+(?:\.\d+)?$/.test(String(value ?? '').trim()) ? Number(value) : NaN;
  return Number.isFinite(n) ? n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(value ?? ''); };
export const moneyShown = (value) => { const text = String(value ?? ''); return /^-?\d+\.\d+$/.test(text) ? text.replace('.', ',') : text; };

/** Por que o texto não serve, ou null. Vazio não é problema aqui: quem exige o campo é o formulário. */
export function moneyProblem(text, { min = null, max = null, decimals = null, read = moneyInput, example = '1.500.000,00' } = {}) {
  if (!String(text ?? '').trim()) return null;
  const value = read(text);
  const pt = (n) => Number(n).toLocaleString('pt-BR');
  if (!Number.isFinite(value)) return `Escreva o valor em números, como ${example}.`;
  if (min !== null && value < min) return `Use um valor a partir de ${pt(min)}.`;
  if (max !== null && value > max) return `Use um valor de até ${pt(max)}.`;
  if (decimals !== null && (String(value).split('.')[1]?.length ?? 0) > decimals) return `Use até ${decimals} casas decimais.`;
  return null;
}
