// Volta à tela de estudo (ARA-51). Central, Cenários, Twin, Investigações, Qualidade dos dados e Covenants mandam a pessoa à Carteira ou a outra tela de registro para completar
// um registro; aqui fica, só nesta aba, de onde ela saiu. As telas de registro mostram o caminho de volta; sair delas esquece.
// Sair da conta apaga: a chave está na lista de `shell.js`.
import { el, icon, textSpan } from '../core.js';
import { linkButton } from '../ui.js';

export const RETURN_KEY = 'arandu-volta';
const RECORDS = ['portfolio', 'contracts', 'covenants', 'data-quality', 'providers'];
const isRecordPage = (path) => RECORDS.some((name) => path.endsWith(`/finance/${name}.html`));
const forget = () => { try { sessionStorage.removeItem(RETURN_KEY); } catch { /* sem armazenamento */ } };

/** A tela de estudo aberta: `place()` diz como ela se chama, `{ at, back, entity }`, e o endereço (`href`) quando o da barra não basta; sem resposta, vale o caminho que já havia. A releitura monta a tela de novo; o ouvinte é um só. */
let study = null;
export function keepReturnPoint(ctx, root, place) {
  if (!study) document.addEventListener('click', remember);
  study = { ctx, root, place };
}
function remember(event) {
  const link = event.target.closest?.('a[href]');
  // Outra aba do navegador tem a própria memória: aqui a pessoa continua onde está. O menu não é passo do estudo.
  if (!link || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || link.target === '_blank' || !(study.root.contains(link) || link.closest('dialog'))) return;
  const to = new URL(link.href, location.href);
  if (to.origin !== location.origin || !isRecordPage(to.pathname)) return;
  const place = study.place();
  if (!place) return;
  const point = { href: location.pathname + location.search + location.hash, ...place, org: study.ctx.organization?.id ?? null };
  try { sessionStorage.setItem(RETURN_KEY, JSON.stringify(point)); } catch { /* segue sem o caminho de volta */ }
}

/** De onde a pessoa saiu, se a tela de agora é de registro. Fora delas o caminho deixa de valer. */
export function returnPoint(ctx) {
  if (!isRecordPage(location.pathname)) { forget(); return null; }
  try {
    const point = JSON.parse(sessionStorage.getItem(RETURN_KEY) || 'null');
    // Já se está no lugar a que o caminho levava.
    if (point && String(point.href).split(/[?#]/)[0] === location.pathname) { forget(); return null; }
    // Só endereço interno, da mesma organização.
    return point && typeof point.back === 'string' && /^\/(demo\/)?finance\/[a-z-]+\.html([?#]|$)/.test(point.href) && point.org === (ctx.organization?.id ?? null) ? point : null;
  } catch { return null; }
}

export function returnButton(ctx) {
  const point = returnPoint(ctx);
  return point ? linkButton(point.back, point.href, { size: 'sm' }) : null;
}

/** Linha no topo da tela de registro. */
export function returnStrip(ctx) {
  const point = returnPoint(ctx);
  return point ? el('nav', { class: 'callout callout-info compact return-strip', 'aria-label': 'Caminho de volta', 'data-testid': 'return-strip' }, [icon('info', { size: 14 }),
    el('div', {}, [textSpan(`Você saiu ${point.at}${point.entity ? ` (${point.entity})` : ''}.`), returnButton(ctx)])]) : null;
}
