/** ARA-45: update/recovery only; never grants merge authorization. */
export function decide({pr,repo,comparison,runs,now}) {
  if (!pr || pr.state !== 'open' || pr.draft || pr.base?.ref !== 'main' || pr.head?.repo?.full_name !== repo || pr.head?.ref === 'main' || !Array.isArray(pr.labels) || pr.labels.some(x=>x.name==='sync:hold') || pr.auto_merge) return {kind:'hold',reason:'draft, hold, fork ou auto-merge nativo armado'};
  const sha=pr.head?.sha;
  if (!/^[a-f0-9]{40}$/.test(sha||'') || pr.mergeable!==true || !['behind','clean','blocked','unstable','has_hooks'].includes(pr.mergeable_state)) return {kind:'hold',reason:'conflito ou mergeabilidade não confirmada'};
  if (!Array.isArray(runs)) return {kind:'hold',reason:'inventário CI indisponível'};
  const exact=runs.filter(r=>r.head_sha===sha && r.event==='pull_request' && r.path==='.github/workflows/ci.yml' && Array.isArray(r.pull_requests) && r.pull_requests.some(p=>p.number===pr.number));
  if (runs.some(r=>r.status!=='completed')) return {kind:'hold',reason:'CI ativo ou pendente'};
  if (!comparison || !Number.isSafeInteger(comparison.behind_by) || comparison.behind_by<0) return {kind:'hold',reason:'base não comprovada'};
  if (comparison.behind_by>0 && ['behind','diverged'].includes(comparison.status)) return {kind:'update',sha};
  if (comparison.behind_by!==0 || !['ahead','identical'].includes(comparison.status)) return {kind:'hold',reason:'comparação inconsistente'};
  const latest=exact.sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id-a.id)[0];
  if (['cancelled','startup_failure'].includes(latest?.conclusion) && latest.run_attempt===1 && Number.isSafeInteger(latest.id) && Number.isFinite(Date.parse(latest.updated_at)) && now-Date.parse(latest.updated_at)>=600000) return {kind:'retry',sha,run:latest.id};
  return {kind:'hold',reason:['cancelled','startup_failure'].includes(latest?.conclusion)?'recuperação: cooldown ou limite de uma tentativa':'sem atualização ou retry elegível'};
}
