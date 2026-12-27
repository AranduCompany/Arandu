// Aviso do que não pôde ser conferido agora: a tela segue útil e diz o que pode estar faltando nela.
import { el, icon, textSpan } from '../../core.js';

export const unreadNote = (text, testid) => (text ? el('p', { class: 'callout callout-warning compact', role: 'status', 'data-testid': testid }, [icon('alert', { size: 14 }), textSpan(text)]) : null);
