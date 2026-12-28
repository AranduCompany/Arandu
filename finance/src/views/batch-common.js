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

/** Sessão vencida ou sem conexão: insistir nas operações seguintes só repetiria a falha. */
export const stopsBatch = (cause) => (cause.status === 401 || !cause.status ? cause : null);
/** O pedido nem chegou a sair: não há resposta a conferir. */
export const notSent = (cause) => cause.status === 401 || (cause.status === 0 && !cause.code);
export const definite = (cause) => cause.status >= 400 && cause.status < 500;

/**
 * Grava uma operação por vez e mostra o resultado. `saveOne(item)` define `item.state` e devolve o erro que interrompe as seguintes, ou null.
 * @param {{ ctx: object, area: HTMLElement, flags: object, saveOne: Function, words: { done: Function, none: string, state: Record<string,string>, complete?: string, after?: () => Node|null }, onFix: Function, next: (chosen: object[]) => Node|null }} options
 */
export function batchRunner({ ctx, area, flags, saveOne, words, onFix, next }) {
  async function run(chosen, first = true) {
    if (flags.saving) return;
    if (first) for (const item of chosen) item.state = 'waiting';
    const queue = chosen.filter((item) => !['done', 'refused'].includes(item.state));
    let stop = null;
    flags.saving = true;
    for (const [at, item] of queue.entries()) {
      area.replaceChildren(loading(`Registrando ${at + 1} de ${queue.length}: ${nameOf(item)}`));
      stop = await saveOne(item);
      if (stop) break;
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
      left.length ? el('ul', { class: 'plain-list small' }, left.map((item) => el('li', { text: `${nameOf(item)}: ${words.state[item.state]}.${item.reason ? ` ${item.reason}` : ''}` }))) : null,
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
