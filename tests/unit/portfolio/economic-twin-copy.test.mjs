import test from 'node:test';
import assert from 'node:assert/strict';
import { DI_TWIN_CLASSIFICATIONS, DI_TWIN_LIMITATIONS, projectDiExposureSnapshot } from '../../../lib/finance/economic-twin.mjs';
import { IPCA_CLASSIFICATIONS, ipcaCoverage } from '../../../lib/finance/economic-twin-ipca.mjs';
import { MONTHLY_SCHEDULE, explicitMonthlySchedule, indexTermGaps, normalizeContractTerms } from '../../../lib/finance/contract-terms.mjs';
import { classificationView, CLASSIFICATION_ORDER, exposureGaps, exposureSteps, exposureRank, exposureView, consolidatedView, ipcaView, limitationText, indexerLabel, missingText, termText, withIpca, withoutSchedule } from '../../../lib/finance/economic-twin-copy.mjs';

test('toda classificação do snapshot tem rótulo próprio e entra na ordem de leitura', () => {
  for (const code of DI_TWIN_CLASSIFICATIONS) {
    assert.notEqual(classificationView(code).label, 'Situação não reconhecida', code);
    assert.ok(CLASSIFICATION_ORDER.includes(code), code);
  }
  // As duas situações próprias do IPCA entram na mesma ordem; o conflito é o mesmo.
  const ipca = IPCA_CLASSIFICATIONS.map((classification) => withIpca({ exposures: [{ facility_id: 'a' }], ipca: { exposures: [{ facility_id: 'a', classification }] } })[0].classification);
  for (const code of ipca) assert.ok(CLASSIFICATION_ORDER.includes(code) && classificationView(code).label !== 'Situação não reconhecida', code);
  assert.equal(CLASSIFICATION_ORDER.length, new Set([...DI_TWIN_CLASSIFICATIONS, ...ipca]).size);
});

test('toda limitação declarada pelo snapshot tem texto próprio', () => {
  for (const code of DI_TWIN_LIMITATIONS) assert.notEqual(limitationText(code), 'Limitação adicional declarada pelo servidor.', code);
});

test('código desconhecido vira texto genérico, nunca o código cru', () => {
  assert.equal(classificationView('nova_situacao').label, 'Situação não reconhecida');
  assert.equal(missingText('campo_novo'), 'dado necessário ausente');
  const gaps = exposureGaps({ conflicts: ['x_y'], missing_terms: ['di_percentage', 'z_w'], reasons: ['status_matured'] });
  assert.deepEqual(gaps, ['registros em conflito', 'percentual do CDI ausente', 'dado necessário ausente', 'operação encerrada']);
  for (const text of gaps) assert.doesNotMatch(text, /_/);
  assert.equal(indexerLabel(null), 'Não informado');
  assert.equal(indexerLabel('xyz'), 'Outro');
});

test('total consolidado: ausência não vira zero e pendência não vira soma parcial', () => {
  assert.deepEqual(consolidatedView({ consolidated_di_exposure: { status: 'no_di_exposure_registered', by_currency: null } }).amounts, []);
  const partial = consolidatedView({ consolidated_di_exposure: { status: 'partial', by_currency: null, blocking: ['candidate_incomplete'] } });
  assert.equal(partial.status, 'partial');
  assert.deepEqual(partial.amounts, []);
  const complete = consolidatedView({ consolidated_di_exposure: { status: 'complete', by_currency: { BRL: '1500000.00' } } });
  assert.deepEqual(complete.amounts, [{ currency: 'BRL', amount: '1500000.00' }]);
  assert.equal(consolidatedView(null).status, 'unavailable');
});

test('passo seguinte de cada operação em CDI: contrato antes dos termos, saldo à parte, conflito sem atalho', () => {
  const row = (classification, missing_terms = []) => ({ classification, missing_terms });
  assert.deepEqual(exposureSteps(row('candidate_incomplete', ['balance_known_at_cutoff', 'contract'])), ['contract', 'balance']);
  assert.deepEqual(exposureSteps(row('candidate_incomplete', ['di_calendar', 'di_percentage'])), ['terms']);
  assert.deepEqual(exposureSteps(row('candidate_incomplete', ['balance_amount_unavailable'])), ['balance']);
  assert.deepEqual(exposureSteps(row('unknown_indexer')), ['indexer']);
  for (const done of ['evidence_conflict', 'calculable_di_252', 'outside_di', 'out_of_scope']) assert.deepEqual(exposureSteps(row(done, ['contract'])), [], done);
  assert.deepEqual(exposureSteps(null), []);
});

test('com termos e saldo mas sem as parcelas, a operação não aparece como calculável', () => {
  const ready = { classification: 'calculable_di_252' }, old = { ...ready, schedule_gaps: ['balance_older_than_last_due_date'] }, loose = { ...ready, schedule_gaps: ['payment_schedule_monthly_period_end', 'due_day_after_28'] };
  assert.deepEqual([ready, old, loose].map((row) => exposureView(row).label), ['Calculável', 'Saldo antigo', 'Falta o cronograma']);
  assert.deepEqual([ready, old, loose].map(exposureSteps), [[], ['balance'], ['terms']]);
  assert.deepEqual(exposureGaps(old), [], 'o texto da situação já diz: não se repete');
  assert.deepEqual(exposureGaps(loose), ['pagamento mensal, sem carência e no fim do período, não declarado nos termos', 'parcelas depois do dia 28 do mês, que a conta ainda não cobre']);
  assert.deepEqual([exposureSteps({ ...ready, schedule_gaps: ['due_day_after_28'] }), exposureSteps({ ...ready, schedule_gaps: ['term_dates'] })], [[], ['dates']], 'limite da conta não manda conferir uma data que está certa');
  assert.deepEqual([exposureView({ ...ready, schedule_gaps: ['due_day_after_28'] }).label, exposureGaps({ ...ready, schedule_gaps: ['due_day_after_28'] }).length], ['Parcelas não calculadas', 1]);
  const ended = { ...ready, schedule_gaps: ['maturity_passed'] };
  assert.deepEqual([exposureView(ended).label, exposureGaps(ended), exposureSteps(ended)], ['Vencimento passado', [], ['dates']]);
  assert.equal(withoutSchedule([ready, old, loose, { classification: 'outside_di' }]), 2);
  assert.ok(exposureRank(old) < exposureRank(ready), 'o que pede ação vem antes');
  assert.equal(exposureView({ classification: 'outside_di', schedule_gaps: ['x'] }).label, 'Fora do CDI e do IPCA');
  const complete = { consolidated_di_exposure: { status: 'complete', by_currency: { BRL: '10.00' } } };
  assert.match(consolidatedView(complete, [ready, old]).text, /Em 1 operação o saldo é anterior à última parcela vencida: o total pode não ser a dívida de hoje/);
  assert.deepEqual(consolidatedView(complete, [ready, old]).amounts, [{ currency: 'BRL', amount: '10.00' }], 'o total registrado não muda');
  assert.match(consolidatedView(complete, [ready]).text, /têm termos e saldo conhecidos/);
});

test('toda lacuna de cronograma tem texto próprio', () => {
  for (const code of ['term_dates', 'maturity_passed', 'due_day_after_28', 'amortization_supported', 'amortization_differs', 'payment_schedule_monthly_period_end', 'currency_differs', 'term_over_120_months', 'balance_older_than_last_due_date',
    'fees_in_contract_terms', 'fees_not_one_off', 'one_off_fee_already_started']) assert.ok(termText(code), code);
});

test('operação em IPCA diz se dá para calcular e o que falta; o resto da lista não muda', () => {
  const terms = { indexer: 'ipca', spread_pct_year: 6, ipca_convention: 'ipca_monthly_lag_real_12m_v1', ipca_lag_months: 1, ipca_negative_policy: 'allowed', amortization: 'bullet', currency: 'BRL', payment_schedule: 'Mensal; sem carência; pagamento: no fim do período' };
  const facility = (id, over) => ({ id, organization_id: 'o', legal_entity_id: 'e', status: 'active', currency: 'BRL', name: id, contract_id: null, indexer: 'ipca', spread_pct_year: '6.0000', starts_on: '2026-03-15', maturity_on: '2027-03-15', amortization: 'bullet', created_at: '2026-01-01T00:00:00Z', ...over });
  const version = (contract_id, over = {}) => ({ contract_id, organization_id: 'o', version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: { ...terms, ...over } });
  const snapshot = projectDiExposureSnapshot({ organizationId: 'o', entityId: 'e', asOf: '2026-10-31', facilityHistory: [], versions: [version('c1'), version('c2', { ipca_lag_months: undefined })],
    facilities: [facility('pronta', { contract_id: 'c1' }), facility('sem termo', { contract_id: 'c2' }), facility('sem contrato', { starts_on: null }), facility('prefixada', { indexer: 'pre' })],
    balances: ['pronta', 'sem termo', 'prefixada'].map((facility_id) => ({ facility_id, organization_id: 'o', as_of: '2026-10-20', recorded_at: '2026-10-20T09:00:00Z', outstanding_amount: '500000.00' })) });
  const full = { ...snapshot, ipca: ipcaCoverage(snapshot) };
  const rows = Object.fromEntries(withIpca(full).map((row) => [row.name, row]));
  assert.deepEqual(Object.values(rows).map((row) => [row.name, row.classification, row.contract_version]).sort(), [['prefixada', 'outside_di', null], ['pronta', 'calculable_ipca', 1], ['sem contrato', 'incomplete_ipca', null], ['sem termo', 'incomplete_ipca', 1]]);
  assert.deepEqual(['pronta', 'sem termo', 'sem contrato', 'prefixada'].map((name) => exposureSteps(rows[name])), [[], ['terms'], ['contract', 'dates', 'balance'], []]);
  assert.deepEqual(exposureGaps(rows['sem termo']), ['defasagem do IPCA ausente']);
  assert.deepEqual(exposureGaps(rows.prefixada), [], 'ter outro índice não é lacuna');
  for (const row of Object.values(rows)) for (const text of exposureGaps(row)) assert.notEqual(text, 'dado necessário ausente');
  // A agenda montada e os termos usados ficam no servidor.
  assert.equal(JSON.stringify(full.ipca).includes('firstPaymentCompetence'), false);
  assert.deepEqual([ipcaView(full).status, ipcaView(full).amount, ipcaView(full).text], ['partial', null, '1 de 3 operações têm termos, datas e saldo para calcular.']);
  assert.equal(ipcaView({ ...full, ipca: undefined }), null);
  assert.deepEqual(withIpca({ exposures: snapshot.exposures }), snapshot.exposures);
});

test('o cronograma que o formulário do contrato declara é o que os cálculos reconhecem', () => {
  assert.equal(explicitMonthlySchedule(MONTHLY_SCHEDULE), true);
  assert.equal(explicitMonthlySchedule(normalizeContractTerms('credit', { payment_schedule: MONTHLY_SCHEDULE }).values.payment_schedule), true, 'depois de guardado também');
  assert.equal(explicitMonthlySchedule('Mensal, conforme cláusula 4'), false);
});

test('contratada que ainda não começou diz a data, sem lacuna nem passo, e o total explica que ela virá', () => {
  const next = { classification: 'out_of_scope', reasons: ['starts_after_cutoff'], begins_on: '2027-04-15', missing_terms: [], conflicts: [] };
  assert.deepEqual([exposureView(next).label, exposureView(next).text], ['Ainda não começou', 'A operação começa em 15/04/2027. Entra na conta quando o valor for liberado e o saldo, registrado.']);
  assert.deepEqual([exposureGaps(next), exposureSteps(next)], [[], []]);
  assert.equal(exposureView({ ...next, classification: 'outside_di', reasons: ['indexer_not_di'] }).label, 'Ainda não começou');
  assert.ok(exposureRank({ classification: 'candidate_incomplete' }) < exposureRank(next) && exposureRank(next) < exposureRank({ classification: 'outside_di' }));
  const complete = { consolidated_di_exposure: { status: 'complete', by_currency: { BRL: '10.00' } } }, none = { consolidated_di_exposure: { status: 'no_di_exposure_registered' } };
  assert.match(consolidatedView(complete, [next]).text, /na data de corte\. 1 operação contratada ainda não começou e entra quando o saldo for registrado\.$/);
  assert.match(consolidatedView(none, [next, next]).text, /2 operações contratadas ainda não começaram e entram quando o saldo for registrado\.$/);
  // A prefixada que vai começar não entra no total em CDI, nem agora nem depois.
  assert.doesNotMatch(consolidatedView(complete, [{ ...next, classification: 'outside_di' }]).text, /ainda não começou/);
});

test('o formulário de termos diz o que falta para a conta do índice, com a mesma régua do Twin', () => {
  const keys = (gaps) => gaps && [gaps.index, gaps.missing.map((x) => x.key), gaps.unread.map((x) => x.key)];
  assert.equal(indexTermGaps({ indexer: 'pre' }), null, 'sem índice com conta não há o que cobrar');
  assert.equal(indexTermGaps(undefined), null);
  assert.equal(indexTermGaps({ indexer: 'toString' }), null);
  assert.deepEqual(keys(indexTermGaps({ indexer: 'cdi' })), ['CDI', ['spread_pct_year', 'di_percentage', 'di_convention', 'di_calendar', 'amortization', 'payment_schedule'], []]);
  // O que uma proposta aceita em % do CDI deixa pronto: só falta a periodicidade, que é da pessoa.
  const accepted = { indexer: 'cdi', di_calendar: 'nenhum', amortization: 'price', di_convention: 'di_252_effective_multiplicative', di_percentage: 112.5, spread_pct_year: 0 };
  assert.deepEqual(keys(indexTermGaps(accepted)), ['CDI', ['payment_schedule'], []], 'spread zero é valor, não falta');
  assert.deepEqual(keys(indexTermGaps({ ...accepted, payment_schedule: MONTHLY_SCHEDULE })), ['CDI', [], []]);
  assert.deepEqual(keys(indexTermGaps({ ...accepted, amortization: 'customizada', payment_schedule: 'Trimestral' })), ['CDI', [], ['amortization', 'payment_schedule']], 'há valor: não é falta, mas a conta não o lê');
  assert.deepEqual(keys(indexTermGaps({ indexer: 'ipca', spread_pct_year: 6, ipca_convention: 'ipca_monthly_lag_real_12m_v1', ipca_lag_months: 0, ipca_negative_policy: 'allowed', amortization: 'sac' })), ['IPCA', ['payment_schedule'], []], 'defasagem zero é valor');
});

test('o que o formulário dá por completo é calculável no Twin, em CDI e em IPCA', () => {
  const common = { spread_pct_year: 2, amortization: 'sac', payment_schedule: MONTHLY_SCHEDULE, currency: 'BRL' };
  const all = { cdi: { ...common, indexer: 'cdi', di_percentage: 100, di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum' },
    ipca: { ...common, indexer: 'ipca', ipca_convention: 'ipca_monthly_lag_real_12m_v1', ipca_lag_months: 1, ipca_negative_policy: 'allowed' } };
  const read = (terms) => {
    const snapshot = projectDiExposureSnapshot({ organizationId: 'o', entityId: 'e', asOf: '2026-10-31', facilityHistory: [], versions: [{ contract_id: 'c', organization_id: 'o', version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms }],
      facilities: [{ id: 'f', organization_id: 'o', legal_entity_id: 'e', status: 'active', currency: 'BRL', name: 'f', contract_id: 'c', indexer: terms.indexer, spread_pct_year: '2.0000', starts_on: '2026-03-15', maturity_on: '2027-03-15', amortization: 'sac', created_at: '2026-01-01T00:00:00Z' }],
      balances: [{ facility_id: 'f', organization_id: 'o', as_of: '2026-10-20', recorded_at: '2026-10-20T09:00:00Z', outstanding_amount: '500000.00' }] });
    const [row] = withIpca({ ...snapshot, ipca: ipcaCoverage(snapshot) });
    return exposureView(row).label === 'Calculável';
  };
  for (const terms of Object.values(all)) {
    assert.deepEqual([indexTermGaps(terms).missing, indexTermGaps(terms).unread, read(terms)], [[], [], true], terms.indexer);
    for (const key of indexTermGaps({ indexer: terms.indexer }).missing.map((x) => x.key)) assert.equal(read({ ...terms, [key]: undefined }), false, `${terms.indexer} sem ${key}`);
  }
});
