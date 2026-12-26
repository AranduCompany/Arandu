import test from 'node:test';
import assert from 'node:assert/strict';
import { MONITOR_WINDOW_DAYS, monitorCalendarGap, monitorCalendarText, monitorHolidays } from '../../../lib/finance/di-monitor-calendar.mjs';
import { expectedBusinessWindow } from '../../../lib/finance/economic-impact-read.mjs';
import { nationalBankHolidaysBetween } from '../../../lib/finance/brazil-bank-holidays.mjs';
import { buildResolutionQueue } from '../../../lib/finance/resolution-queue.mjs';

const gap = (today, calendar = 'nenhum') => monitorCalendarGap({ calendar, today });

test('feriado que falta: já na janela, para de avaliar; à frente, avisa antes; fim de semana não conta', () => {
  assert.deepEqual(gap('2026-12-28'), { state: 'now', missing: ['2026-12-25'] });
  assert.deepEqual(gap('2026-12-24', '2026-11-20'), { state: 'soon', missing: ['2026-12-25', '2027-01-01'] });
  assert.equal(gap('2026-11-16', '2026-10-12,2026-11-02,2026-11-20'), null, '15/11/2026 é domingo e o Natal está a mais de 30 dias');
});

test('calendário sugerido cobre a janela de hoje até o fim do ano que vem, sem falta em nenhum dia útil', () => {
  const calendar = monitorHolidays('2026-12-25').join(',');
  assert.ok(calendar.length <= 2000, 'cabe no limite do servidor');
  for (let day = Date.parse('2026-12-25'); day <= Date.parse('2027-11-30'); day += 86400000) assert.equal(gap(new Date(day).toISOString().slice(0, 10), calendar), null);
  assert.deepEqual(gap('2028-02-10', calendar), { state: 'soon', missing: ['2028-02-28', '2028-02-29'] }, 'o carnaval de 2028, primeiro feriado fora do calendário em dia de semana, é avisado antes de chegar');
});

test('a regra é a do motor: a janela pedida com o feriado faltando inclui um dia sem taxa', () => {
  const missing = gap('2026-12-28').missing[0];
  const days = (holidays) => expectedBusinessWindow({ asOf: '2026-12-28', windowBusinessDays: MONITOR_WINDOW_DAYS, holidays }).days;
  assert.ok(days('nenhum').includes(missing));
  assert.ok(!days(nationalBankHolidaysBetween('2026-10-01', '2026-12-31').join(',')).includes(missing));
});

test('texto diz os feriados e a consequência, e a fila da Central leva ao monitor', () => {
  assert.equal(monitorCalendarText(null), null);
  assert.match(monitorCalendarText(gap('2026-12-28')), /^O calendário do monitor não tem o feriado bancário 25\/12\/2026\. Com isso, nenhuma mudança do CDI está sendo avaliada\./);
  assert.match(monitorCalendarText(gap('2026-12-24', '2026-11-20')), /25\/12\/2026 e 01\/01\/2027\. A partir do primeiro, nenhuma mudança/);
  const E = '00000000-0000-4000-8000-0000000000e1';
  const item = (monitor, viewer) => buildResolutionQueue({ entity: E, viewer, briefing: { monitor, facts: [], material_events: [], pending_decisions: [], in_flight: [], recent_results: [] } }).items.find((row) => row.key === 'monitor');
  assert.equal(item({ enabled: true, calendar_gap: null, note: null }), undefined);
  const found = item({ enabled: true, calendar_gap: 'now', note: monitorCalendarText(gap('2026-12-28')) });
  assert.deepEqual([found.title, found.next, found.href], ['Monitor do CDI sem avaliar', 'Atualizar feriados', `/finance/economic-impact.html?entidade=${E}#monitoramento`]);
  assert.match(found.what, /25\/12\/2026/);
  // Só o administrador atualiza: para os demais o botão não promete a ação.
  const next = (role) => item({ enabled: true, calendar_gap: 'now', note: 'x' }, { role }).next;
  assert.deepEqual([next('admin'), next('analyst')], ['Atualizar feriados', 'Ver monitor']);
});
