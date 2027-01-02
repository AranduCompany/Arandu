// Peças comuns do registro de várias operações em uma tela (contratos e cronogramas): a ficha de cada operação, a gravação uma a uma,
// o resultado e a gaveta. O que cada item grava, e como confere uma resposta que não chegou, é da tela que chama.
import { el, plural, textSpan } from '../core.js';
import { button, discardDialog, drawer, linkButton, loading, mutedText, sessionLink } from '../ui.js';
import { returnPoint } from './return-point.js';

/** Itens em aberto: ainda não enviados ou recusados com motivo. */
export const openItems = (items) => items.filter((item) => item.state === null || item.state === 'refused');

/** Erro de campo some quando a pessoa mexe nele; o próximo "Conferir" diz se ainda falta algo. */
export const clearOnInput = (fields) => { for (const wrap of Object.values(fields)) wrap.addEventListener('input', () => wrap.setError('')); };

/** Como o item se chama na tela. Quando a mesma operação aparece mais de uma vez, `label` diz qual é cada uma. */
const nameOf = (item) => item.label ?? item.facility.name;

/** Ficha de uma operação, com a escolha de entrar ou não. `item.include` é a caixa; desmarcada, os campos somem. */
export function batchItem(item, { sub = [], checked = true, note = null, body }) {
  item.include = el('input', { type: 'checkbox', checked });
  const sync = () => { body.hidden = !item.include.checked; };
  item.include.addEventListener('change', sync); sync();
  clearOnInput(item.fields);
  return el('fieldset', { class: 'batch-item', dataset: { facility: item.facility.id } }, [
    el('legend', { class: 'sr-only', text: nameOf(item) }),
    el('label', { class: 'check-row' }, [item.include, el('span', {}, [el('strong', { text: item.facility.name }), el('span', { class: 'row-sub', text: sub.filter(Boolean).join(' · ') })])]),
    note, item.state === 'refused' ? el('p', { class: 'callout callout-warning compact', text: `Não registrado. ${item.reason ?? ''}`.trim() }) : null, body].filter(Boolean));
}

/** Acima disto, a pessoa marca o que vai preencher agora: ninguém desmarca duzentas operações para gravar dez. */
export const LONG_LIST = 12;
/** Quantas estão marcadas, com um toque para marcar ou desmarcar todas; nada em lista curta. */
export function pickBar(items) {
  if (items.length <= LONG_LIST) return null;
  const count = el('span', { class: 'small', role: 'status' });
  const sync = () => { const chosen = items.filter((item) => item.include.checked).length; count.textContent = chosen ? `${chosen} de ${items.length} marcadas.` : `Nenhuma de ${items.length} marcada. Marque as que vai preencher agora; as outras ficam para depois.`; };
  const mark = (checked) => () => { for (const item of items) if (item.include.checked !== checked) { item.include.checked = checked; item.include.dispatchEvent(new Event('change')); } };
  for (const item of items) item.include.addEventListener('change', sync);
  sync();
  return el('div', { class: 'stack-sm', 'data-testid': 'batch-pick' }, [count, el('div', { class: 'row-actions' }, [button('Marcar todas', { size: 'sm', onClick: mark(true) }), button('Desmarcar todas', { size: 'sm', variant: 'ghost', onClick: mark(false) })])]);
}

/** Sessão vencida, sem conexão ou limite da conta: insistir nas operações seguintes só repetiria a falha. */
export const stopsBatch = (cause) => (!cause.status || [401, 429].includes(cause.status) ? cause : null);
/** O pedido nem chegou a sair, ou foi barrado antes de gravar: não há resposta a conferir, e ele pode ser refeito igual. */
export const notSent = (cause) => [401, 429].includes(cause.status) || (cause.status === 0 && !cause.code);
/** Recusa com motivo desta operação. Limite da conta não é recusa dela. */
export const definite = (cause) => cause.status >= 400 && cause.status < 500 && cause.status !== 429;

const GROUP = 25, GROUP_TEXT = 90000;
/**
 * Junta as gravações pedidas ao mesmo tempo numa requisição só (batch-writes). Cada chamada recebe a própria resposta ou o próprio erro, como
 * se tivesse ido sozinha; se a requisição inteira falhar, todas recebem essa falha.
 */
export function groupedSend(ctx) {
  let waiting = [];
  const deliver = async (calls) => {
    if (calls.length === 1) return void ctx.send(calls[0].path, calls[0].body).then(calls[0].resolve, calls[0].reject);
    try {
      const { results } = await ctx.send('batch-writes', { writes: calls.map(({ path, body }) => ({ path, body })) });
      calls.forEach(({ resolve, reject }, at) => {
        const own = results?.[at];
        // Resposta que não dá para ler é resultado desconhecido, como a que não chegou.
        if (!own?.body) reject(Object.assign(new Error('O servidor não confirmou a operação.'), { status: 0, code: 'unreadable_answer' }));
        else if (own.status < 400) resolve(own.body);
        else reject(Object.assign(new Error(own.body.error || `Falha ${own.status}.`), { status: own.status, code: own.body.code }));
      });
    } catch (cause) { for (const { reject } of calls) reject(cause); }
  };
  const flush = () => {
    const calls = waiting; waiting = [];
    let part = [], size = 0;
    for (const call of calls) {
      const length = JSON.stringify(call.body).length;
      if (part.length && (part.length === GROUP || size + length > GROUP_TEXT)) { deliver(part); part = []; size = 0; }
      part.push(call); size += length;
    }
    if (part.length) deliver(part);
  };
  return (path, body) => new Promise((resolve, reject) => { waiting.push({ path, body, resolve, reject }); if (waiting.length === 1) setTimeout(flush, 0); });
}
/** Pendências com o mesmo estado e motivo, quando são muitas, numa linha só. */
function pendingLines(items, words) {
  const groups = new Map();
  for (const item of items) { const key = `${item.state}|${item.reason ?? ''}`; groups.set(key, [...(groups.get(key) ?? []), item]); }
  return [...groups.values()].flatMap((same) => {
    const text = `${words.state[same[0].state]}.${same[0].reason ? ` ${same[0].reason}` : ''}`;
    return same.length > LONG_LIST ? [`${same.slice(0, 3).map(nameOf).join(', ')} e mais ${same.length - 3}: ${text}`] : same.map((item) => `${nameOf(item)}: ${text}`);
  });
}

/**
 * Grava uma operação por vez, ou em grupos quando são muitas, e mostra o resultado. `saveOne(item, send)` grava por `send`, define `item.state` e
 * devolve o erro que interrompe as seguintes, ou null.
 * @param {{ ctx: object, area: HTMLElement, flags: object, saveOne: Function, words: { done: Function, none: string, state: Record<string,string>, complete?: string, after?: () => Node|null }, onFix: Function, next: (chosen: object[]) => Node|null }} options
 */
export function batchRunner({ ctx, area, flags, saveOne, words, onFix, next }) {
  async function run(chosen, first = true) {
    if (flags.saving) return;
    if (first) for (const item of chosen) item.state = 'waiting';
    const queue = chosen.filter((item) => !['done', 'refused'].includes(item.state));
    let stop = null;
    flags.saving = true;
    const size = queue.length > LONG_LIST ? GROUP : 1, send = size > 1 ? groupedSend(ctx) : (path, body) => ctx.send(path, body);
    for (let at = 0; at < queue.length && !stop; at += size) {
      const group = queue.slice(at, at + size);
      area.replaceChildren(loading(size > 1 ? `Registrando ${at + 1} a ${at + group.length} de ${queue.length}` : `Registrando ${at + 1} de ${queue.length}: ${nameOf(group[0])}`));
      stop = (await Promise.all(group.map((item) => saveOne(item, send)))).find(Boolean) ?? null;
    }
    flags.saving = false; flags.dirty = false;
    result(chosen, stop);
  }
  function result(chosen, stop) {
    const left = chosen.filter((item) => item.state !== 'done'), retry = left.filter((item) => item.state !== 'refused'), done = chosen.length - left.length;
    const back = returnPoint(ctx);
    area.replaceChildren(...[
      el('div', { class: `callout callout-${left.length ? 'warning' : 'success'}`, role: 'status', text: `${done ? words.done(done) : words.none}${left.length ? ` ${plural(left.length, 'ficou pendente', 'ficaram pendentes')}.` : ''}` }),
      stop && sessionLink(stop) ? el('p', { class: 'small' }, [textSpan('Sua sessão expirou. '), sessionLink(stop)]) : null,
      stop?.status === 429 ? el('p', { class: 'small', text: `O limite de gravações seguidas da conta foi atingido. Espere ${plural(Math.ceil((stop.retryAfter || 60) / 60), 'minuto', 'minutos')} e continue: o que já foi gravado não se repete.` }) : null,
      left.length ? el('ul', { class: 'plain-list small' }, pendingLines(left, words).map((text) => el('li', { text }))) : null,
      retry.some((item) => item.state === 'unknown') ? mutedText('Continuar confere primeiro o que o servidor já gravou. Nada é duplicado.') : null,
      !left.length && words.complete ? mutedText(words.complete) : null, left.length ? null : words.after?.() ?? null,
      el('div', { class: 'form-actions' }, [
        left.some((item) => item.state === 'refused') ? button('Corrigir os recusados', { variant: 'ghost', onClick: () => { for (const item of left) if (item.state === 'refused') item.node = null; onFix(); } }) : null,
        retry.length ? button('Continuar o que faltou', { variant: 'primary', iconName: 'refresh', onClick: () => run(chosen, false) }) : null,
        done && !retry.length && back ? linkButton(back.back, back.href) : null,
        done && !retry.length ? next(chosen) : null].filter(Boolean))
    ].filter(Boolean));
  }
  return run;
}

export function batchDrawer({ ctx, area, flags, title, subtitle, unsaved }) {
  return drawer({
    title, subtitle, className: 'drawer-wide import-drawer', body: area,
    confirmClose: () => (flags.saving ? false : !flags.dirty || discardDialog({ description: unsaved })),
    onClose: () => { if (flags.wrote) ctx.reload(); }
  });
}
