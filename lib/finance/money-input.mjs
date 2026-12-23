// Valor em reais digitado por uma pessoa: "1.234,56", "1234,56", "1234.56" ou "400.000".
// Ponto seguido de grupos de três algarismos é separador de milhar, como se escreve em português: "400.000" é quatrocentos
// mil, nunca quatrocentos. Vale só para dinheiro: em taxa ou percentual, "1.250" continua ambíguo e segue a regra do campo.
// Texto que não é número devolve NaN: quem chama diz o erro, nunca assume zero.
export function moneyInput(text) {
  const value = String(text ?? '').trim().replace(/^R\$/, '').replace(/\s/g, '');
  if (!/^-?\d[\d.]*(,\d+)?$/.test(value)) return NaN;
  if (value.includes(',') || /^-?\d{1,3}(\.\d{3})+$/.test(value)) return Number(value.replace(/\./g, '').replace(',', '.'));
  return Number(value);
}
