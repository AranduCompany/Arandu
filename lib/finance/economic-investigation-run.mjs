// Execução coordenada das etapas de uma investigação (ARA-31). Decide SÓ quais etapas do plano o navegador pode
// pedir ao servidor sem valores da pessoa. O servidor continua decidindo escopo, versão, cobertura e resultado.
//
// Elegível: plano da versão vigente das premissas; etapa pronta e disponível no plano; não precisa de valores;
// ainda sem execução nesta versão (sem resultado, sem dado ou erro não são repetidos automaticamente);
// dependências do plano já com resultado.
export function eligibleToRun(next) {
  if (!next?.planned || next.plan_stale) return [];
  return (next.steps || []).filter((s) => s.ready && (s.status === null || s.status === undefined || s.status === 'available')
    && !s.needs_input && (s.outcome ?? 'pending') === 'pending' && !(s.waiting_on || []).length);
}

/** Resumo do progresso: o que foi executado, o que falhou e o que ficou de fora, sem prometer o que não rodou. */
export function runProgressText({ done = 0, failed = 0, currentLabel = null, finished = false, stop = false, failedLabel = null } = {}) {
  const parts = [`${done} etapa${done === 1 ? '' : 's'} registrada${done === 1 ? '' : 's'}`];
  if (failed) parts.push(`${failed} não concluída${failed === 1 ? '' : 's'}`);
  if (!finished) return `Executando${currentLabel ? `: ${currentLabel}` : ''}… ${parts.join('; ')} até agora.`;
  // Falha no meio: a resposta pode ter se perdido depois da gravação. Nada é repetido sozinho; o estado vem do servidor.
  if (failed) return `Execução parada na primeira falha${failedLabel ? ` (${failedLabel})` : ''}: ${parts.join('; ')}. O estado foi recarregado do servidor e nenhuma etapa foi repetida automaticamente; confira a lista antes de executar de novo.`;
  // Interromper não desfaz o que o servidor já recebeu: só impede novas execuções.
  return `${stop ? 'Execução interrompida (a etapa já enviada, se houver, segue registrada)' : 'Execução encerrada'}: ${parts.join('; ')}. Etapas que precisam de valores seus, sem cobertura ou aguardando dependência ficaram para você.`;
}
