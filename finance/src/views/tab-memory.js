// Rascunho guardado só nesta aba do navegador (ARA-51), por pessoa, organização e empresa. Nada vai ao servidor.
// Telas de estudo mandam a pessoa a outra tela para completar um registro; na volta, o que ela digitou continua lá.
// Sair da conta apaga tudo: a chave precisa estar na lista de `shell.js`.
import { button } from '../ui.js';
import { el, icon, textSpan } from '../core.js';

const LIMIT = 12;

/** `scopeKey` devolve pessoa, organização e empresa; `filled` diz se há algo que valha guardar. */
export function tabMemory(storageKey, scopeKey, filled = Boolean) {
  const readAll = () => { try { const all = JSON.parse(sessionStorage.getItem(storageKey) || '{}'); return all && typeof all === 'object' && !Array.isArray(all) ? all : {}; } catch { return {}; } };
  const writeAll = (all) => { try { sessionStorage.setItem(storageKey, JSON.stringify(all)); } catch { /* segue sem memória */ } };
  return {
    read: () => readAll()[scopeKey()] ?? null,
    keep(draft) {
      const key = scopeKey(), { [key]: _, ...rest } = readAll();
      writeAll(filled(draft) ? Object.fromEntries([...Object.entries(rest).slice(1 - LIMIT), [key, draft]]) : rest);
    },
    forget() { const { [scopeKey()]: _, ...rest } = readAll(); writeAll(rest); }
  };
}

/** Diz de onde vieram os valores e deixa começar de novo. */
export function memoryCallout({ text, warning = false, testid }, onReset) {
  return el('div', { class: `callout callout-${warning ? 'warning' : 'info'} compact liq-memory`, role: 'status', 'data-testid': testid }, [icon(warning ? 'alert' : 'info', { size: 14 }),
    el('div', { class: 'stack-xs' }, [textSpan(text), button('Começar do zero', { size: 'sm', variant: 'ghost', onClick: onReset })])]);
}
