// Texto que o servidor grava junto do resultado (lacunas, avisos, premissas) entra no registro da etapa e não pode mudar na
// origem. Na tela ele é só arrumado: contagem com a forma certa e valor em moeda no formato brasileiro. Nada é calculado.

const SINGULAR_VERB = { ficaram: 'ficou', foram: 'foi', cruzam: 'cruza', estão: 'está', têm: 'tem' };
const inflect = (word, ending, one) => (one ? word : ending === 'ões' ? `${word.replace(/ão$/, '')}ões` : ending === 'is' ? `${word.replace(/l$/, '')}is` : ending === 'eis' ? `${word.replace(/il$/, '')}eis` : `${word.replace(/ês$/, 'es')}${ending}`);

/** "1 operação(ões)" → "1 operação"; "3 exposição(ões) incompleta(s)" → "3 exposições incompletas". */
export function pluralText(text) {
  if (typeof text !== 'string' || !/\p{L}\((?:ões|s|es|is|eis)\)/u.test(text)) return text;
  return text.replace(/(\d[\d.]*)((?:\s+\p{L}+(?:\((?:ões|s|es|is|eis)\))?)+)/gu, (all, count, rest) => {
    if (!rest.includes('(')) return all;
    const one = count === '1';
    const words = rest.replace(/(\p{L}+)\((ões|s|es|is|eis)\)/gu, (_, word, ending) => inflect(word, ending, one));
    return count + (one ? words.replace(/\p{L}+/gu, (word) => SINGULAR_VERB[word] ?? word) : words);
  });
}

/** Datas ISO dentro de uma frase, como o servidor grava: "janela 2026-11-24 a 2026-12-22" → "janela 24/11/2026 a 22/12/2026". */
export const readableDates = (text) => (typeof text !== 'string' ? text : text.replace(/(?<![\w-])(\d{4})-(\d{2})-(\d{2})(?![\w-])/g, '$3/$2/$1'));

/** "USD 500000.00" → "USD 500.000,00". Só valor exato com moeda e centavos; o resto passa intacto. */
export function displayMoney(value) {
  const m = typeof value === 'string' ? /^([A-Z]{3}) (-?)(\d+)\.(\d{2})$/.exec(value) : null;
  return m ? `${m[1]} ${m[2]}${m[3].replace(/\B(?=(\d{3})+$)/g, '.')},${m[4]}` : value;
}

/** Para a tela: o símbolo da moeda não se separa do número na quebra de linha. */
export const wholeMoney = (text) => text.replace(/(R\$|US\$|€|\b[A-Z]{3}) (?=[-\d])/g, '$1\u00a0');

/** Valor exato ("1250000.50") na moeda informada: "R$ 1.250.000,50". Sem valor, nulo: quem chama diz o que falta. */
export function moneyText(value, currency) {
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return null;
  try { return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(Number(value)).replace(/\u00a0/g, ' '); } catch { return `${currency ?? ''} ${value}`.trim(); }
}
