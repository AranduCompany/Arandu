// Contratação fracionada na comparação da empresa (ARA-20).
// Monta a alocação entre as instituições que aceitaram contratação parcial,
// mostra saldo, concentração e custo total (sem taxa média), e registra pela API.
// O cálculo de tela é só prévia: o backend revalida tudo ao gravar.

import { el, money } from '../../core.js';
import { button, field, mutedText } from '../../ui.js';
import { splitAward, toCents, SPLIT_AWARD_NOTICE, SPLIT_AWARD_TOTAL_NOTICE, MAX_AWARD_LINES } from '../../../../lib/finance/split-award.mjs';

// Instituições que declararam aceite explícito nesta versão, com limites válidos.
export function partialEligible(proposals) {
  return (proposals || []).filter((p) => p.terms?.accepts_partial_award === true
    && ['submitted', 'revised'].includes(p.status)
    && p.terms?.offered_amount !== undefined);
}

function providerName(proposals, id) {
  return proposals.find((p) => String(p.id) === String(id))?.provider_name || 'Instituição';
}

export function splitAwardPanel(ctx, rfq, proposals) {
  const details = el('details', { class: 'comparison-evidence split-award', id: 'split-award-panel' });
  details.classList.add('split-award-panel');
  details.append(el('summary', { text: 'Contratação fracionada: distribuir a demanda entre instituições' }));
  const body = el('div', { class: 'stack' });
  details.append(body);
  const eligible = partialEligible(proposals);
  const demandAmount = toCents(rfq.demand?.amount);

  // Demonstração pública não grava contratação: mostra a explicação e nada mais.
  if (ctx.mode === 'demo') {
    body.append(mutedText('A contratação fracionada grava dados reais e não está disponível na demonstração pública. Use a conta da sua organização para registrar.'));
    return details;
  }

  const recorded = el('div', { class: 'stack-sm', 'aria-live': 'polite' });
  const form = el('div', { class: 'stack' });
  const result = el('div', { class: 'stack', 'aria-live': 'polite' });
  body.append(recorded, form, result);

  // Contratação já registrada para esta RFQ: recuperada da API, nunca do cache da tela.
  const loadRecorded = async () => {
    recorded.replaceChildren(mutedText('Carregando contratação registrada…'));
    try {
      const data = await ctx.api(`split-awards?organization_id=${ctx.orgId}&rfq_id=${encodeURIComponent(rfq.id)}`);
      if (!data.award) { recorded.replaceChildren(); return false; }
      const a = data.award;
      recorded.replaceChildren(el('section', { class: 'callout callout-info compact', role: 'status' }, [
        el('p', { class: 'small', text: `Contratação registrada em ${new Date(a.decided_at).toLocaleDateString('pt-BR')}: ${money(Number(a.demanded_amount))} distribuídos entre ${a.lines.length} ${a.lines.length === 1 ? 'instituição' : 'instituições'}.` }),
        el('ul', { class: 'small' }, a.lines.map((line) => el('li', { text: `${providerName(proposals, line.proposal_id)}: ${money(Number(line.allocated_amount))} (versão ${line.proposal_version})` }))),
        a.rationale ? el('p', { class: 'small muted', text: `Justificativa: ${a.rationale}` }) : null,
        mutedText('Esta RFQ já tem contratação fracionada: não cabe decisão de vencedora única.', 'p')
      ]));
      return true;
    } catch (error) {
      recorded.replaceChildren(el('p', { class: 'callout callout-error compact', role: 'alert', text: error?.message || 'Não foi possível consultar a contratação registrada.' }));
      return true;
    }
  };

  const renderForm = () => {
    form.replaceChildren();
    if (!demandAmount) {
      form.append(el('p', { class: 'callout callout-error compact', role: 'alert', text: 'A solicitação não tem valor demandado. Revise a solicitação antes de distribuir a contratação.' }));
      return;
    }
    if (!eligible.length) {
      form.append(mutedText('Nenhuma instituição aceitou contratação parcial nesta solicitação. Use a decisão de vencedora única, ou peça às instituições que declarem o aceite na própria proposta.'));
      return;
    }
    form.append(mutedText(`${SPLIT_AWARD_NOTICE} Informe o valor de cada instituição; a soma precisa ser igual à demanda de ${money(demandAmount)}.`));
    const inputs = new Map();
    const preview = el('div', { class: 'stack-sm', 'aria-live': 'polite' });
    const update = () => {
      const lines = [...inputs].filter(([, input]) => input.value.trim() !== '').map(([id, input]) => ({ proposal_id: id, amount: input.value }));
      const out = splitAward({ amount: demandAmount }, lines.slice(0, MAX_AWARD_LINES), proposals.map((p) => ({ id: p.id, provider_id: p.provider_id, provider_name: p.provider_name, status: p.status, currency: p.currency, origin: p.origin, terms: p.terms })));
      submit.disabled = !out.complete;
      // replaceChildren transforma null em texto: só entram filhos reais.
      preview.replaceChildren(...[
        el('p', { class: 'small', text: `Alocado: ${money(out.allocated_amount)} · Saldo não alocado: ${money(out.unallocated_amount ?? 0)}` }),
        out.issues.length ? el('ul', { class: 'small callout callout-error compact', role: 'alert' }, out.issues.map((i) => el('li', { text: i.message }))) : null,
        out.concentration.length ? el('table', { class: 'data-table' }, [
          el('thead', {}, el('tr', {}, [el('th', { text: 'Instituição' }), el('th', { class: 'num', text: 'Valor' }), el('th', { class: 'num', text: 'Parte da demanda' })])),
          el('tbody', {}, out.concentration.map((c) => el('tr', {}, [
            el('td', { class: 'cell-primary', text: c.provider_name }),
            el('td', { class: 'num', dataset: { label: 'Valor' }, text: money(c.amount) }),
            el('td', { class: 'num', dataset: { label: 'Parte da demanda' }, text: c.share_of_demand === null ? '—' : `${(c.share_of_demand * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%` })
          ])))
        ]) : null,
        out.consolidated.estimable
          ? el('p', { class: 'small', text: `Custo total estimado das linhas: ${money(out.consolidated.total_cost)}. ${SPLIT_AWARD_TOTAL_NOTICE}` })
          : mutedText(out.consolidated.reason || 'Custo total indisponível.', 'p'),
        out.consolidated.weighted_rate_reason ? mutedText(out.consolidated.weighted_rate_reason, 'p') : null
      ].filter(Boolean));
    };
    for (const p of eligible) {
      const limits = `mínimo ${money(Number(p.terms.min_award_amount ?? 0))}${p.terms.max_award_amount ? ` · máximo ${money(Number(p.terms.max_award_amount))}` : ''} · ofertado ${money(Number(p.terms.offered_amount))}`;
      const input = el('input', { class: 'input', type: 'text', inputmode: 'decimal', placeholder: '0,00', 'aria-label': `Valor para ${p.provider_name}` });
      input.addEventListener('input', update);
      inputs.set(String(p.id), input);
      form.append(field({ label: `${p.provider_name} (${limits})`, control: input, hint: `Versão ${p.version} da proposta.` }));
    }
    const rationale = el('textarea', { class: 'input', rows: '3', maxlength: '4000', placeholder: 'Ex.: divisão para reduzir concentração em uma instituição, conforme política interna.' });
    form.append(field({ label: 'Justificativa da distribuição', control: rationale, hint: 'Registrada junto da decisão, com autoria e data.' }));
    form.append(preview);
    const key = crypto.randomUUID();
    const submit = button('Registrar contratação fracionada', { variant: 'primary', iconName: 'check' });
    submit.disabled = true;
    submit.addEventListener('click', async () => {
      submit.disabled = true;
      result.replaceChildren(mutedText('Registrando…'));
      const lines = [...inputs].filter(([, input]) => input.value.trim() !== '').map(([id, input]) => {
        const p = proposals.find((x) => String(x.id) === id);
        return { proposal_id: id, version: p.version, amount: input.value.trim() };
      });
      try {
        await ctx.send('split-awards', { organization_id: ctx.organization.id, rfq_id: rfq.id, idempotency_key: key, lines, rationale: rationale.value.trim() || null, criteria: {} });
        result.replaceChildren(el('p', { class: 'callout callout-info compact', role: 'status', text: 'Contratação fracionada registrada.' }));
        await loadRecorded();
        form.replaceChildren();
        // Reaproveitar a chave só faria sentido com a mesma tentativa; a contratação já existe.
      } catch (error) {
        // Mensagem da regra de negócio, nunca "erro interno": o usuário precisa saber o que corrigir.
        result.replaceChildren(el('p', { class: 'callout callout-error compact', role: 'alert', text: error?.message || 'Não foi possível registrar. Nada foi gravado.' }));
        submit.disabled = false;
      }
    });
    form.append(el('div', { class: 'row-actions' }, [submit]));
    update();
  };

  loadRecorded().then((hasRecorded) => { if (!hasRecorded) renderForm(); });
  return details;
}
