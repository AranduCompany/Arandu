// Acumulação DI-B3 a partir de taxas diárias já apuradas e arredondadas.
// Fonte: https://www.b3.com.br/pt_br/market-data-e-indices/indices/indices-de-segmentos-e-setoriais/di/metodologia-de-calcudo-acumulado-de-di/
// Não estima taxas, calendários ou liquidação contratual. A seleção dos dias,
// sua proveniência e a classificação observado/projetado pertencem ao chamador.
const SCALE = 10n ** 16n;
const DAILY_SCALE = 10n ** 8n;
const PERCENT_SCALE = 10n ** 4n;

function decimalUnits(value, places) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value)) return null;
  const [integer, fraction = ''] = value.split('.');
  if (fraction.length > places || integer.length > 12) return null;
  return BigInt(integer) * 10n ** BigInt(places) + BigInt(fraction.padEnd(places, '0') || '0');
}

function fixedText(value, places) {
  const scale = 10n ** BigInt(places);
  return `${value / scale}.${String(value % scale).padStart(places, '0')}`;
}

/**
 * Taxas diárias fracionárias, em strings decimais (ex.: 0.00050000), já
 * arredondadas a 8 casas. Percentual DI em % com até 4 casas (100 = 100%).
 * O resultado é um fator decimal com 8 casas, não um valor monetário nem CET.
 */
export function accumulateDi({ dailyRates, percentage } = {}) {
  if (!Array.isArray(dailyRates) || dailyRates.length < 1 || dailyRates.length > 15000) {
    return { ok: false, reason: 'Informe de 1 a 15000 taxas diárias DI.' };
  }
  const percent = decimalUnits(percentage, 4);
  if (percent === null || percent > 1000n * PERCENT_SCALE) {
    return { ok: false, reason: 'Informe o percentual do DI entre 0 e 1000, com até 4 casas decimais.' };
  }
  let accumulated = SCALE;
  for (const raw of dailyRates) {
    const daily = decimalUnits(raw, 8);
    if (daily === null || daily > DAILY_SCALE) {
      return { ok: false, reason: 'Cada taxa diária deve ser uma fração entre 0 e 1, com até 8 casas decimais.' };
    }
    // (1 + taxa diária × percentual/100), truncado a 16 casas.
    const factor = SCALE + daily * percent * SCALE / (DAILY_SCALE * PERCENT_SCALE * 100n);
    accumulated = accumulated * factor / SCALE;
    // Limite explícito evita uso desproporcional de memória em entradas extremas.
    if (accumulated > 10n ** 46n) return { ok: false, reason: 'Fator acumulado excede o limite representável.' };
  }
  // 16 para 8 casas, arredondamento meio para cima.
  const rounded = (accumulated + 50_000_000n) / 100_000_000n;
  return { ok: true, factor: fixedText(rounded, 8), days: dailyRates.length };
}
