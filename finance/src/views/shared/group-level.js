// Dívida que a leitura de uma empresa deixa de fora: no nível do grupo ou nas unidades (filiais) dela (ARA-44, ARA-58).
// O caminho do grupo leva à visão do grupo no Twin; o das unidades, à Carteira, que soma a empresa e as unidades.
import { groupLevelPaymentsText, groupLevelText, isGroupLevelGap, isUnitLevelGap, unitLevelPaymentsText, unitLevelText } from '../../../../lib/finance/group-level-debt.mjs';
import { el, textSpan } from '../../core.js';

const note = (ctx, text, { path, label, testid }) => (text ? el('p', { class: 'focus-note', 'data-testid': testid }, [textSpan(text.replace(/\$ /g, '$\u00a0')), path ? el('a', { href: ctx.href(path), text: label }) : null].filter(Boolean)) : null);
const both = (notes) => { const shown = notes.filter(Boolean); return shown.length > 1 ? el('div', { class: 'stack-sm' }, shown) : shown[0] ?? null; };
const groupNote = (ctx, text, path = '/finance/twin.html?entidade=grupo#estrutura') => note(ctx, text, { path, label: 'Ver o grupo', testid: 'group-level-debt' });
const unitNote = (ctx, text, entity) => note(ctx, text, { path: entity && `/finance/portfolio.html?entidade=${encodeURIComponent(entity)}`, label: 'Ver com as unidades na Carteira', testid: 'unit-level-debt' });

/** @param {object} structure Leitura da estrutura da dívida (`group_level`, `unit_level`). `path`: onde ver o grupo, se não for no Twin. */
export const outsideDebtNote = (ctx, structure, path) => both([groupNote(ctx, groupLevelText(structure?.group_level), path), unitNote(ctx, unitLevelText(structure?.unit_level), structure?.unit_level?.entity)]);
/** Pagamentos e tarifas fora da leitura (`group_level` e `unit_level` de spend/history). A unidade se escolhe no próprio seletor da tela. */
export const outsidePaymentsNote = (ctx, history, path) => both([groupNote(ctx, groupLevelPaymentsText(history?.group_level), path), unitNote(ctx, unitLevelPaymentsText(history?.unit_level), null)]);
/** @param {string[]} gaps Lacunas de um cálculo da empresa: as frases já vêm prontas do servidor. */
export const outsideGapNote = (ctx, gaps, entity) => both([groupNote(ctx, (gaps ?? []).find(isGroupLevelGap)), unitNote(ctx, (gaps ?? []).find(isUnitLevelGap), entity)]);
