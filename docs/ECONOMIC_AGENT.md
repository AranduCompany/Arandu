# Economic Agent (ARA-31)

Estado: **M1 — código e CI**. Nenhum modelo real foi chamado em CI nem em ambiente hospedado; o que existe é o runtime, as ferramentas e a suíte determinística com adapter de teste.

## O que é

Orquestrador de linguagem natural sobre as capacidades econômicas existentes. O modelo **interpreta, escolhe ferramentas e explica**; todo valor material vem de motores determinísticos (`economic-impact-read`, `debt-concentration`, `covenant-stress`, `economic-mission-plan`). Reaproveita o runtime de IA do Copilot (AI SDK `ToolLoopAgent`, Vercel AI Gateway).

## API (`lib/api/domains/finance-economic-agent.mjs`)

| Rota | Função |
|---|---|
| `GET /api/finance/economic-agent/status?organization_id=` | Disponibilidade real do modelo; não expõe configuração. |
| `GET /api/finance/economic-agent/briefing?organization_id&legal_entity_id&as_of` | Briefing determinístico (sem modelo): eventos materiais, decisões pendentes, missões em curso, resultados recentes, estado do monitor. |
| `POST /api/finance/economic-agent/ask` | Corpo: `organization_id, legal_entity_id, as_of, messages[], declared{premises, covenant_premises, window_business_days, holidays, threshold_amount, threshold_source}`. Resposta: `answer` (resumo, achados com `source_ids` e `bases`, premissas, lacunas, próximos passos), `blocks` (renderizados pelo servidor), `sources`, `prepared_actions`, `trace`, `numeric_check`, `state` (`completed`\|`degraded`), `usage`, `limits`. |

Escopo (organização, entidade, data de corte, premissas, limiar) vem **da requisição autenticada**, nunca do modelo. Leitura sempre sob o JWT da pessoa (RLS). Sem service role, sem SQL livre, sem código livre, sem escrita.

## Ferramentas

`list_authorized_entities`, `get_company_context`, `get_facilities`, `get_di_exposures`, `get_debt_concentration` (por moeda, indexador, instituição, HHI, vencimentos), `get_covenants`, `get_market_observation` (Selic 11, Meta Selic 432, dólar 1; Selic não é CDI), `calculate_cdi_impact`, `compare_cdi_scenarios`, `list_material_events`, `list_economic_missions`, `prepare_mission_proposal`, e do Copilot: `read_financial`, `contract_terms`, `contracts_expiring` (a entidade é fixada pelo servidor).

Sem cobertura (retorna "sem cobertura", não é anunciado como disponível): covenant com margem sem premissas declaradas, alternativas de refinanciamento, custo financeiro total, divergência contratual/operacional.

## Garantias

- Esquemas fechados; argumentos com organização/entidade/data/premissas são recusados.
- Limites: 8 chamadas, 8 passos, contexto de 120 KB, 160 mil tokens, 55 s; chamadas idênticas usam cache; cancelamento por fechamento da conexão.
- Guarda numérica: número em R$, %, p.p. ou ≥ 1000 que não esteja nos resultados das ferramentas derruba o texto (`state: degraded`); os blocos do servidor permanecem.
- Procedência: `bases` (`observed`/`declared`/`computed`/`simulated`/`inferred`) derivada pelo servidor a partir das fontes citadas; achado sem fonte vira `inferred`.
- Injeção: texto vindo de dados (nomes, rótulos, notas) é neutralizado antes de chegar ao modelo; a pergunta é dado, não instrução.
- Missão: o agente só **prepara** (`prepared_actions` com `confirmation_required`). A pessoa confirma na interface pelo endpoint existente (`economic-missions/propose`) sob o próprio JWT; a aprovação continua sendo de outra pessoa. O limiar de materialidade é declarado por humano.
- Auditoria: cada resposta traz o `trace` (ferramenta, digest dos argumentos, status, duração, bytes, fontes) e o servidor registra um evento `economic_agent` sem valores. **Não há tabela de auditoria persistente**; criá-la exige migration hospedada, coordenada com Codex.
- Sem streaming nesta versão.

## Política de ambiente

`ARANDU_COPILOT_PROVIDER=vercel_gateway`, `ARANDU_COPILOT_DATA_AGREEMENT=signed`, `AI_GATEWAY_API_KEY`, `ARANDU_COPILOT_MODEL` (`provedor/modelo`) — os mesmos do Copilot. Em produção vale `canCallExternalProviders`. Na **Demo**, os provedores externos seguem bloqueados; o agente só habilita com a capacidade estreita `canCallModelWithSyntheticData` (Demo com banco próprio) **e** `ARANDU_AGENT_DEMO_SYNTHETIC_ONLY=confirmed`. Isso é decisão administrativa do proprietário (envio de dados sintéticos da Demo a um provedor de modelo). Sem a decisão, a interface mostra indisponibilidade real; nada é simulado.

## Validação

- `scripts/test-economic-agent-api.mjs` (em `check:finance`): modelo **roteirizado** e Supabase simulado. Prova ferramentas, isolamento, injeção, guarda numérica, limites, falha de provedor e ausência de escrita. **Não mede qualidade de LLM real.**
- Avaliação com LLM real: ver `scripts/eval-economic-agent-live.mjs` (só roda com provedor configurado; sem chave retorna `NOT_RUN`).

## Contrato com Codex (infra/Demo)

- APIs novas: as três rotas acima. Nenhuma migration nesta entrega.
- Variáveis (sem valores aqui): as listadas em "Política de ambiente".
- Seed da Demo: empresa sintética com facilities em CDI e pré, contratos com versões de termos, saldos, covenants, eventos do monitor e ao menos uma missão proposta, para as jornadas de pergunta → cálculo → missão.
- Smoke de IA hospedado: `status` disponível; uma pergunta de CDI +1 p.p. com premissas declaradas devolve bloco calculado e `trace` sem erro; pergunta fora de escopo devolve "sem cobertura".
