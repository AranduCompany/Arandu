// Aviso de dívida no nível do grupo, nas telas de uma empresa (ARA-44, ARA-58). O caminho leva à visão do grupo no Twin.
import { groupLevelPaymentsText, groupLevelText, isGroupLevelGap } from '../../../../lib/finance/group-level-debt.mjs';
import { el, textSpan } from '../../core.js';

const note = (ctx, text, path = '/finance/twin.html?entidade=grupo#estrutura') => (text ? el('p', { class: 'focus-note', 'data-testid': 'group-level-debt' }, [textSpan(text.replace(/\$ /g, '$\u00a0')), el('a', { href: ctx.href(path), text: 'Ver o grupo' })]) : null);
/** @param {object} structure Leitura da estrutura da dívida (`structure.group_level`). `path`: onde ver o grupo, se não for no Twin. */
export const groupLevelNote = (ctx, structure, path) => note(ctx, groupLevelText(structure?.group_level), path);
/** Pagamentos e tarifas lançados sem uma empresa específica (`group_level` de spend/history). */
export const groupLevelPaymentsNote = (ctx, level, path) => note(ctx, groupLevelPaymentsText(level), path);
/** @param {string[]} gaps Lacunas de um cálculo da empresa: a frase já vem pronta do servidor. */
export const groupLevelGapNote = (ctx, gaps) => note(ctx, (gaps ?? []).find(isGroupLevelGap));
