// Roteiro guiado do cenário econômico (ARA-59). Só orienta e dá um atalho de gravação explícito: os números continuam
// vindo do motor determinístico (leitura de impacto) e da investigação atestada. Cenário é hipótese declarada, não evento.
import { el, formatDate, textSpan } from '../core.js';
import { button, linkButton, mutedText, toast } from '../ui.js';
import { scenarioJourney, scenarioInvestigationTitle } from '../../../lib/finance/economic-scenario-journey.mjs';
import { reevaluationText } from '../../../lib/finance/economic-mission-reevaluation.mjs';
import { missionHref } from '../../../lib/finance/economic-mission-copy.mjs';

const STATE_TEXT = { done: 'Concluído', current: 'Agora', blocked: 'Bloqueado', pending: 'Pendente' };
const INVESTIGATIONS = 'economic-investigations';
const sameShock = (a, b) => Number(String(a ?? '').replace(',', '.')) === Number(String(b ?? '').replace(',', '.'));

export function scenarioJourneyPanel(ctx, { entityLabel, canWrite }) {
  const state = { entity: null, shock: null, asOf: null, reading: null, body: null, investigation: null, mission: null, replay: null };
  const progress = el('span', { class: 'scenario-progress' });
  const blocked = el('p', { class: 'callout callout-warning compact', hidden: true });
  const list = el('ol', { class: 'scenario-journey', 'aria-label': 'Etapas do cenário' });
  const notice = el('p', { class: 'callout callout-info compact', role: 'note' });
  const actions = el('div', { class: 'form-actions' });
  const status = el('p', { class: 'muted small', role: 'status', 'aria-live': 'polite' });
  let facts = 0;

  function paint() {
    const journey = scenarioJourney({ entity: state.entity, shock: state.shock, reading: state.reading, investigation: state.investigation, mission: state.mission,
      replay: state.replay, reevaluation: state.mission?.reevaluation ?? null });
    notice.textContent = journey.notice;
    const now = journey.stages.find((stage) => stage.state === 'current' || stage.state === 'blocked');
    progress.textContent = `${journey.stages.filter((stage) => stage.state === 'done').length} de ${journey.stages.length} etapas${now ? ` · ${now.state === 'blocked' ? 'Parado em' : 'Agora'}: ${now.label}` : ''}`;
    // O que impede o cálculo aparece sem precisar abrir o roteiro.
    blocked.hidden = now?.state !== 'blocked';
    blocked.textContent = blocked.hidden ? '' : now.detail;
    list.replaceChildren(...journey.stages.map((stage, index) => el('li', { class: `scenario-step scenario-step-${stage.state}`, ...(stage.state === 'current' ? { 'aria-current': 'step' } : {}) }, [
      el('span', { class: 'scenario-step-index', text: String(index + 1) }),
      el('div', { class: 'scenario-step-body' }, [
        el('span', { class: 'scenario-step-head' }, [el('strong', { text: stage.label }), el('span', { class: 'scenario-step-state', text: STATE_TEXT[stage.state] })]),
        mutedText(stage.detail)
      ])
    ])));
    const next = [];
    const calculated = state.reading?.calculation?.status === 'calculated';
    if (calculated && !state.investigation && canWrite()) next.push(button('Registrar como investigação', { variant: 'primary', onClick: register }));
    if (state.investigation) next.push(linkButton('Comparar cenários e preparar a missão', `/finance/economic-center.html?investigacao=${encodeURIComponent(state.investigation.id)}&entidade=${encodeURIComponent(state.entity)}`, { variant: 'secondary' }));
    const missionLink = state.mission ? missionHref({ id: state.mission.id, legal_entity_id: state.entity }) : null;
    if (missionLink) next.push(linkButton('Abrir a missão', missionLink, { variant: 'ghost' }));
    actions.replaceChildren(...next);
  }

  // Fatos persistidos: investigação de cenário com este choque e o corte da leitura, e a missão que nasceu dela.
  async function loadFacts() {
    const mine = ++facts;
    state.investigation = null; state.mission = null;
    if (!state.entity || state.reading?.calculation?.status !== 'calculated') return paint();
    try {
      const org = ctx.organization.id;
      const listed = await ctx.api(`${INVESTIGATIONS}?organization_id=${org}&legal_entity_id=${state.entity}`);
      for (const row of (listed.investigations || []).filter((r) => r.objective_kind === 'debt_service' && r.as_of === state.asOf).slice(0, 5)) {
        const detail = await ctx.api(`${INVESTIGATIONS}?organization_id=${org}&investigation_id=${row.id}`);
        if (mine !== facts) return;
        const steps = detail.steps || [];
        if (!steps.some((s) => s.tool === 'calculate_cdi_impact' && s.status === 'ok' && sameShock(s.args?.shock_pp, state.shock))) continue;
        state.investigation = { id: row.id, compared: steps.some((s) => s.tool === 'compare_cdi_scenarios' && s.status === 'ok') };
        const missions = await ctx.api(`economic-missions?organization_id=${org}&legal_entity_id=${state.entity}`);
        if (mine !== facts) return;
        const found = (missions.rows || []).find((m) => m.origin?.investigation?.id === row.id);
        state.mission = found ? { id: found.id, state: found.state } : null;
        // Missão concluída: a agenda de reavaliação vem do detalhe (contrato mission-reevaluation-v1); falha não bloqueia.
        if (found?.state === 'completed') {
          const detail = await ctx.api(`economic-missions?organization_id=${org}&mission_id=${found.id}`).catch(() => null);
          if (mine !== facts) return;
          state.mission.reevaluation = reevaluationText(detail?.reevaluation) ?? null;
        }
        break;
      }
    } catch { /* a orientação nunca bloqueia a leitura: sem fatos persistidos, o roteiro mostra só o que a leitura prova */ }
    if (mine === facts) paint();
  }

  async function register() {
    if (!state.body || !state.entity) return;
    status.textContent = 'Registrando a investigação…';
    try {
      const requestKey = crypto.randomUUID();
      const premises = { window_business_days: state.body.window_business_days, holidays: state.body.holidays, premises: state.body.premises ?? {} };
      const created = await ctx.send(`${INVESTIGATIONS}/create`, { organization_id: ctx.organization.id, legal_entity_id: state.entity, objective_kind: 'debt_service',
        title: scenarioInvestigationTitle({ shock: state.shock, entity: entityLabel(state.entity), replay: state.replay }), as_of: state.asOf, premises, request_key: requestKey });
      const inv = created.investigation;
      await ctx.send(`${INVESTIGATIONS}/steps`, { organization_id: ctx.organization.id, investigation_id: inv.id, version: inv.version, tool: 'calculate_cdi_impact', args: { shock_pp: String(state.shock).replace(',', '.') } });
      status.textContent = '';
      toast(created.reused ? 'Esta investigação de cenário já existia; foi reaproveitada.' : 'Investigação de cenário registrada. O cálculo foi refeito pelo servidor.', 'success');
      await loadFacts();
    } catch (error) {
      status.textContent = '';
      toast(error?.message || 'Não foi possível registrar a investigação.', 'error');
    }
  }

  paint();
  // O roteiro inteiro fica a um clique; à vista ficam a etapa atual, o aviso de natureza e a próxima ação.
  const node = el('section', { class: 'scenario-guide', 'aria-label': 'Roteiro do cenário' }, [
    el('details', { class: 'eco-details' }, [el('summary', {}, [textSpan('Roteiro do cenário'), progress]), mutedText('Do corte oficial à decisão humana, em ordem. Cada etapa mostra o que já está comprovado.'), list]),
    blocked, notice, actions, status]);
  return {
    node,
    onEntity(entity) { Object.assign(state, { entity, reading: null, body: null, investigation: null, mission: null, replay: null }); facts++; paint(); },
    onShock(shock) { state.shock = shock; paint(); },
    // `replay`: episódio do replay histórico quando o choque calculado é o dele; senão null (cenário declarado).
    onReading(result, { entity, asOf, body, replay = null }) { Object.assign(state, { reading: result, entity, asOf, body, shock: body.shock_pp, replay: replay ? { key: replay.key, title: replay.title } : null }); loadFacts(); paint(); },
    asOfLabel: () => (state.asOf ? formatDate(state.asOf) : '')
  };
}
