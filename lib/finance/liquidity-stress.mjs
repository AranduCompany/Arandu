// Estresse do plano de liquidez (ARA-51). Puro e em centavos inteiros.
//
// Queda das entradas: percentual que a pessoa escreve, igual em todos os meses. Vale junto com o choque no CDI, quando há os dois.
// Recebimento e gasto de um mês não mudam: têm valor e data próprios.
//
// Folga das entradas: quanto a entrada mensal pode cair, igual em todos os meses, antes de o caixa ficar abaixo do piso. É o teste
// de estresse lido ao contrário: não pede hipótese nova, porque sai do saldo já calculado.
// Uma queda de `d` reais por mês tira `d` do primeiro mês com entrada, `2d` do segundo e assim por diante. O mês que limita é o de
// menor (saldo − piso) ÷ número de entradas até ele, que nem sempre é o do menor saldo. A folga arredonda para baixo e a falta para cima.
import { brl } from './economic-impact-copy.mjs';
import { displayPeriod } from './display-period.mjs';

export const INFLOW_MARGIN_METHODOLOGY = 'inflow-margin-v1';

const cents = (text) => { const negative = String(text).startsWith('-'); const [whole, fraction = ''] = String(text).replace('-', '').split('.'); const value = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')); return negative ? -value : value; };
const money = (value) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;

/**
 * @param {{path:{month:string,balance:string}[], monthlyInflow:string|null, floor:string|null}} input `path[0]` é o mês do corte, sem entrada mensal; `floor` nulo vale zero
 * @returns {{state:'room',monthly:string,pct:number,month:string} | {state:'covered'} | {state:'short',monthly:string,month:string} | {state:'before_inflow',month:string} | null}
 *   `room`: pode cair até `monthly`; `covered`: aguenta sem entrada nenhuma; `short`: faltam `monthly` por mês; `before_inflow`: já está abaixo antes da primeira entrada
 */
export function inflowMargin({ path, monthlyInflow, floor = null }) {
  const inflow = monthlyInflow === null || monthlyInflow === undefined ? 0n : cents(monthlyInflow), limit = floor === null ? 0n : cents(floor);
  if (!Array.isArray(path) || path.length < 2 || inflow <= 0n) return null;
  const rows = path.map((row) => ({ month: row.month, over: cents(row.balance) - limit }));
  if (rows[0].over < 0n) return { state: 'before_inflow', month: rows[0].month };
  let room = null, short = null;
  rows.slice(1).forEach(({ month, over }, index) => {
    const count = BigInt(index + 1);
    if (over < 0n) { const need = (-over + count - 1n) / count; if (short === null || need > short.value) short = { value: need, month }; }
    else if (room === null || over / count < room.value) room = { value: over / count, month };
  });
  if (short) return { state: 'short', monthly: money(short.value), month: short.month };
  return room.value >= inflow ? { state: 'covered' } : { state: 'room', monthly: money(room.value), pct: Number(room.value * 1000n / inflow) / 10, month: room.month };
}

const dropBps = (pct) => Math.round(pct * 100);
/** Queda declarada: acima de zero, até 100%, com até duas casas. */
export const validInflowDrop = (pct) => typeof pct === 'number' && Number.isFinite(pct) && pct > 0 && pct <= 100 && Math.abs(pct * 100 - dropBps(pct)) < 1e-6;
/** Entrada mensal depois da queda, arredondada ao centavo mais próximo. */
export const droppedInflow = (amount, pct) => money((cents(amount) * BigInt(10000 - dropBps(pct)) + 5000n) / 10000n);

const digits = (value) => String(value).trim().replace(/^[-+]/, '').replace('.', ',');
const nonZero = (value) => value !== null && value !== undefined && String(value).trim() !== '' && Number(String(value).replace(',', '.')) !== 0;
/** Nome do estresse em tela e no guardado: "CDI +2 p.p. e entradas −20%". Vazio quando não há nenhum. */
export function stressText({ cdi_shock_pp: cdi = null, inflow_drop_pct: drop = null } = {}) {
  return [nonZero(cdi) ? `CDI ${String(cdi).trim().startsWith('-') ? '−' : '+'}${digits(cdi)} p.p.` : null, nonZero(drop) ? `entradas −${digits(drop)}%` : null].filter(Boolean).join(' e ');
}

/** Folga em texto de tela: o número e o que ele quer dizer. */
export function marginText(margin, minimumCash = null) {
  const limit = minimumCash === null ? 'de zero' : 'do mínimo';
  if (margin.state === 'covered') return { main: 'Toda a entrada', note: 'o caixa aguenta o período sem ela' };
  if (margin.state === 'before_inflow') return { main: 'Nenhuma', note: `o caixa já está abaixo ${limit} em ${displayPeriod(margin.month)}, antes das entradas` };
  if (margin.state === 'short') return { main: `Faltam ${brl(margin.monthly)}`, note: `por mês para não ficar abaixo ${limit}; limite em ${displayPeriod(margin.month)}` };
  return { main: `${margin.pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`, note: `até ${brl(margin.monthly)} por mês; limite em ${displayPeriod(margin.month)}` };
}
