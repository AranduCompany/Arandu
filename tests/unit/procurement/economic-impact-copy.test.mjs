import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CALCULATION_COPY, baselineReasonText, exposureReasonText, covenantReasonText, premiseFromForm, suggestedPremiseStart, shockFromForm,
  windowFromForm, holidaysText, isCalendarDay, brl, ratePercent, coveragePercent, IMPACT_BOUNDARY, ppText, mergeHolidays
} from '../../../lib/finance/economic-impact-copy.mjs';
import { simulateIndexedCredit } from '../../../lib/finance/indexed-credit.mjs';

// Textos e validação da tela Impacto econômico (ARA-44, Onda 1). Dados sintéticos.

const VALID_PREMISE = { startDate: '2025-01-15', termMonths: '36', system: 'price', holidays: 'nenhum', source: 'Contrato, cláusula 4.1' };

test('cada status de cálculo tem texto próprio e nenhum status é tratado como zero', () => {
  for (const status of ['calculated', 'no_eligible_exposure', 'baseline_unavailable', 'alternative_out_of_range']) {
    assert.ok(CALCULATION_COPY[status].title.length > 0, status);
    assert.ok(CALCULATION_COPY[status].text.length > 0, status);
  }
  assert.match(CALCULATION_COPY.no_eligible_exposure.text, /Isto não é zero/);
});

test('motivos de exposição conhecidos viram frase em português, sem código cru', () => {
  for (const reason of ['schedule_premises_missing', 'balance_behind_schedule', 'premises_refused', 'contract_terms_incomplete', 'indexer_unconfirmed', 'balance_unavailable', 'evidence_conflict', 'currency_outside_scope', 'indexer_not_di']) {
    const text = exposureReasonText(reason);
    assert.ok(!/_/.test(text), `${reason} vazou código: ${text}`);
    assert.notEqual(text, 'Motivo não detalhado pela leitura.', reason);
  }
  assert.match(exposureReasonText('status_inactive'), /não estava ativa/);
  assert.equal(exposureReasonText('motivo_novo_desconhecido'), 'Motivo não detalhado pela leitura.');
});

test('motivo de linha de base e de covenant não expõem o código', () => {
  assert.match(baselineReasonText('baseline_capture_incomplete'), /captura coletada até a data de corte/);
  assert.equal(baselineReasonText('qualquer_coisa'), 'Não foi possível obter a linha de base do CDI para esta data.');
  assert.match(covenantReasonText('di_coverage_incomplete'), /cobertura DI está incompleta/);
  assert.equal(covenantReasonText('codigo_novo'), 'Margem não avaliada por este motivo.');
});

test('premissa válida é devolvida como declaração, com prazo numérico', () => {
  const out = premiseFromForm(VALID_PREMISE);
  assert.equal(out.ok, true);
  assert.deepEqual(out.premise, { startDate: '2025-01-15', termMonths: 36, system: 'price', holidays: 'nenhum', source: 'Contrato, cláusula 4.1' });
});

test('premissa inválida diz o que corrigir em cada campo, sem aceitar data inexistente', () => {
  const out = premiseFromForm({ startDate: '2025-02-30', termMonths: '0', system: 'linear', holidays: 'amanhã', source: 'x' });
  assert.equal(out.ok, false);
  assert.deepEqual(Object.keys(out.fields), ['startDate', 'termMonths', 'system', 'source', 'holidays']);
  assert.match(out.fields.startDate, /data válida/);
  assert.match(out.fields.termMonths, /1 a 120/);
  assert.match(out.fields.system, /Price, SAC ou Bullet/);
  assert.match(out.fields.source, /3 a 200/);
  assert.match(out.fields.holidays, /DD\/MM\/AAAA/);
});

test('premissa: o formulário recusa exatamente o que o motor recusa no início e no prazo, e a data sugerida é sempre aceita', () => {
  const engine = (startDate, termMonths) => simulateIndexedCredit({ principal: 1000, startDate, termMonths, system: 'sac', feesAmount: 0, holidays: [], source: 'Contrato', annualDiPct: '10', annualSpreadPct: '1', percentage: '100' }).ok;
  const form = (startDate, termMonths) => premiseFromForm({ ...VALID_PREMISE, startDate, termMonths: String(termMonths) }).ok;
  for (const day of ['01', '15', '27', '28', '29', '30', '31']) assert.equal(form(`2026-12-${day}`, 12), engine(`2026-12-${day}`, 12), `dia ${day}`);
  for (const term of [1, 12, 120, 121, 360]) assert.equal(form('2026-12-15', term), engine('2026-12-15', term), `${term} meses`);
  assert.match(premiseFromForm({ ...VALID_PREMISE, startDate: '2026-12-30' }).fields.startDate, /dia de 1 a 28.*diga isso na fonte/);
  for (const [today, start] of [['2026-12-28', '2026-12-28'], ['2026-12-29', '2026-12-28'], ['2026-12-31', '2026-12-28'], ['2027-01-01', '2027-01-01']]) {
    assert.equal(suggestedPremiseStart(today), start);
    assert.equal(engine(start, 12), true);
  }
});

test('feriados: aceita "nenhum", datas válidas e recusa data que não existe', () => {
  assert.deepEqual(holidaysText(''), { ok: true, value: 'nenhum' });
  assert.deepEqual(holidaysText('2026-01-01, 2026-04-21'), { ok: true, value: '2026-01-01,2026-04-21' });
  assert.deepEqual(holidaysText('01/01/2026, 21/04/2026'), { ok: true, value: '2026-01-01,2026-04-21' });
  assert.equal(holidaysText('2026-02-30').ok, false);
  assert.equal(holidaysText('30/02/2026').ok, false);
  assert.equal(holidaysText('amanha').ok, false);
  assert.equal(isCalendarDay('2024-02-29'), true);
  assert.equal(isCalendarDay('2025-02-29'), false);
});

test('choque aceita até quatro casas e vírgula decimal; recusa o resto', () => {
  assert.deepEqual(shockFromForm('1'), { ok: true, value: '1' });
  assert.deepEqual(shockFromForm('0,5'), { ok: true, value: '0.5' });
  assert.deepEqual(shockFromForm('-0.1234'), { ok: true, value: '-0.1234' });
  assert.deepEqual(shockFromForm(''), { ok: true, value: '0' });
  assert.equal(shockFromForm('1.12345').ok, false);
  assert.equal(shockFromForm('um').ok, false);
});

test('janela de dias úteis respeita 5 a 252', () => {
  assert.deepEqual(windowFromForm('21'), { ok: true, value: 21 });
  assert.equal(windowFromForm('4').ok, false);
  assert.equal(windowFromForm('253').ok, false);
  assert.equal(windowFromForm('2,5').ok, false);
});

test('valores em texto viram reais e taxas com unidade, sem ponto flutuante na origem', () => {
  assert.match(brl('1234.56'), /R\$\s?1\.234,56/);
  assert.equal(brl(null), 'Não informado');
  assert.equal(brl(''), 'Não informado');
  assert.match(ratePercent('14.1500'), /14,15% a\.a\./);
  assert.equal(ratePercent(undefined), 'Não informado');
  assert.equal(coveragePercent(10000), '100%');
  assert.equal(coveragePercent(null), 'Não calculada');
});

test('texto fixo de limite diz que é estimativa e não aprova ação', () => {
  assert.match(IMPACT_BOUNDARY, /Estimativa/);
  assert.match(IMPACT_BOUNDARY, /não aprova/);
});

test('comparação de choques: até três, vírgula decimal, sem repetição e sem lista vazia', async () => {
  const { shockListFromForm } = await import('../../../lib/finance/economic-impact-copy.mjs');
  assert.deepEqual(shockListFromForm('-2; 1; 0,5'), { ok: true, values: ['-2', '1', '0.5'] });
  assert.deepEqual(shockListFromForm('1\n2').values, ['1', '2']);
  assert.equal(shockListFromForm('').ok, false);
  assert.equal(shockListFromForm('1; 2; 3; 4').ok, false);
  assert.equal(shockListFromForm('1; 1,0').ok, false);
  assert.equal(shockListFromForm('1; abc').ok, false);
});

test('choque em p.p. aparece sem zeros técnicos e com vírgula decimal', () => {
  assert.equal(ppText('1.0000'), '1');
  assert.equal(ppText('-0.5000'), '−0,5');
  assert.equal(ppText('0.2500'), '0,25');
  assert.equal(ppText(null), 'Não informado');
  assert.equal(ppText('abc'), 'Não informado');
});

test('feriados declarados por botão juntam-se ao campo, sem repetir e sem aceitar data inexistente', () => {
  assert.equal(mergeHolidays('nenhum', ['2026-11-20']), '20/11/2026');
  assert.equal(mergeHolidays('2026-12-25, 2026-11-20', ['2026-11-20', '2026-11-15']), '15/11/2026, 20/11/2026, 25/12/2026');
  assert.equal(mergeHolidays('nenhum', ['2026-02-30']), 'nenhum');
  assert.equal(mergeHolidays('texto inválido', ['2026-11-20']), '20/11/2026');
  assert.equal(holidaysText(mergeHolidays('nenhum', ['2026-11-20', '2026-12-25'])).ok, true, 'o resultado é aceito pelo campo');
});
