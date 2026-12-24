// Depois de gravar, a tela relê e é trocada inteira. O que a pessoa mudou enquanto a leitura corria passa para a tela nova, na
// ordem em que ela mudou: texto digitado não some. Campo que deixou de existir (a etapa passou) não é recriado.
const EDITABLE = 'input[name]:not([type=file]):not([type=password]):not([type=hidden]), textarea[name], select[name]';
const choice = (control) => control.type === 'radio' || control.type === 'checkbox';
/** O mesmo campo nas duas telas: formulário, nome e, para escolhas, a opção. Ids gerados mudam a cada desenho. */
const keyOf = (control) => JSON.stringify([control.form?.id ?? '', control.tagName, control.name, choice(control) ? control.value : null]);

const WAIT_MS = 5000;

/** Leva o que a pessoa pôs no campo antigo e avisa a tela nova, para o que depende dele se atualizar. */
function restore(control, old) {
  if (choice(control)) { if (control.checked === old.checked) return; control.checked = old.checked; }
  else { if (control.value === old.value) return; control.value = old.value; }
  control.dispatchEvent(new Event('input', { bubbles: true }));
  control.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Começa a anotar o que muda em `root`. `after` aplica as mudanças quando a tela nova já está no lugar da antiga. */
export function keepTyping(root) {
  const edits = new Map();
  const note = ({ target }) => {
    if (!(target instanceof Element) || !target.matches(EDITABLE)) return;
    const key = keyOf(target);
    edits.delete(key);
    edits.set(key, target);
  };
  root.addEventListener('input', note);
  let focused = null;
  return {
    /** Imediatamente antes da troca: para de anotar e guarda onde estava o cursor. */
    before() {
      root.removeEventListener('input', note);
      const active = document.activeElement;
      if (active && root.contains(active) && active.matches(EDITABLE) && edits.has(keyOf(active))) focused = { key: keyOf(active), start: active.selectionStart, end: active.selectionEnd };
    },
    after() {
      if (!edits.size) return;
      const apply = () => {
        const present = [...root.querySelectorAll(EDITABLE)];
        for (const [key, old] of edits) {
          const same = present.filter((control) => keyOf(control) === key);
          if (!same.length) continue;
          edits.delete(key);
          const [control] = same;
          if (same.length > 1 || control.disabled || control.readOnly) continue;
          restore(control, old);
          if (focused?.key === key && (document.activeElement === document.body || !document.activeElement)) {
            control.focus({ preventScroll: true });
            if (typeof focused.start === 'number') control.setSelectionRange(focused.start, focused.end);
          }
        }
        return edits.size === 0;
      };
      if (apply()) return;
      // Parte da tela nova chega depois (aba sob demanda, bloco que ainda lê): espera por ela, por pouco tempo.
      const later = new MutationObserver(() => { if (apply()) later.disconnect(); });
      later.observe(root, { childList: true, subtree: true });
      setTimeout(() => later.disconnect(), WAIT_MS);
    }
  };
}
