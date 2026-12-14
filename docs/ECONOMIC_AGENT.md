# Economic Agent (ARA-31)

Estado: **M1 — código e CI**. Nenhum modelo real foi chamado em CI nem em ambiente hospedado; o que existe é o runtime, as ferramentas, a Central econômica e suítes determinísticas com adapter de teste. A suíte de 49 casos para LLM real está pronta e não foi executada.

## O que é

Orquestrador de linguagem natural sobre as capacidades econômicas existentes. O modelo **interpreta, escolhe ferramentas e explica**; todo valor material vem de motores determinísticos (`economic-impact-read`, `debt-concentration`, `covenant-stress`, `economic-mission-plan`). Reaproveita o runtime de IA do Copilot (AI SDK `ToolLoopAgent`, Vercel AI Gateway).

## API (`lib/api/domains/finance-economic-agent.mjs`)

| Rota | Função |
|---|---|
| `GET /api/finance/economic-agent/status?organization_id=` | Disponibilidade real do modelo; não expõe configuração. |
| `GET /api/finance/economic-agent/briefing?organization_id&legal_entity_id&as_of` | Briefing determinístico (sem modelo): eventos materiais, decisões pendentes, missões em curso, resultados recentes, estado do monitor. |
| `POST /api/finance/economic-agent/ask` | Com `Accept: application/x-ndjson` devolve eventos `progress` (`tool_start`, `tool_end`, `stage: verifying`) e, só depois da validação, um evento `result` (ou `error`); sem o cabeçalho devolve JSON único. Corpo: `organization_id, legal_entity_id, as_of, messages[], declared{premises, covenant_premises, window_business_days, holidays, threshold_amount, threshold_source}`. Resposta: `answer` (resumo, achados com `source_ids` e `bases`, premissas, lacunas, próximos passos), `blocks` (renderizados pelo servidor), `sources`, `prepared_actions`, `trace`, `numeric_check`, `state` (`completed`\|`degraded`), `usage`, `limits`. |

Escopo (organização, entidade, data de corte, premissas, limiar) vem **da requisição autenticada**, nunca do modelo. Leitura sempre sob o JWT da pessoa (RLS). Sem service role, sem SQL livre, sem código livre, sem escrita.

## Ferramentas

`plan_investigation` (plano determinístico por objetivo, com a cobertura real de cada etapa), `compare_refinancing_alternative` (manter × substituir com condições escritas pela pessoa na conversa; valores não declarados são recusados; só operações pré-fixadas em BRL, comparação nominal), `compare_cdi_scenarios` aceita `shock_pp` ou `cdi_pct` (nível absoluto convertido no servidor em choque sobre o CDI observado), `list_authorized_entities`, `get_company_context`, `get_facilities`, `get_di_exposures`, `get_debt_concentration` (por moeda, indexador, instituição, HHI, vencimentos), `get_covenants`, `get_market_observation` (Selic 11, Meta Selic 432, dólar 1; Selic não é CDI), `calculate_cdi_impact`, `compare_cdi_scenarios`, `list_material_events`, `list_economic_missions`, `prepare_mission_proposal`, e do Copilot: `read_financial`, `contract_terms`, `contracts_expiring` (a entidade é fixada pelo servidor).

Sem cobertura (retorna "sem cobertura", não é anunciado como disponível): covenant com margem sem premissas declaradas, alternativas de refinanciamento, custo financeiro total, divergência contratual/operacional.

## Garantias

- Esquemas fechados; argumentos com organização/entidade/data/premissas são recusados.
- Limites: 12 chamadas, 14 passos, contexto de 120 KB, 160 mil tokens, 55 s, 24 blocos; chamadas idênticas usam cache; cancelamento por fechamento da conexão.
- Guarda numérica: número em R$, %, p.p. ou ≥ 1000 que não esteja nos resultados das ferramentas, ou cuja unidade (R$ × %) não coincida com a do dado de origem, derruba o texto (`state: degraded`); os blocos do servidor permanecem. A direção (aumento × redução) e o objeto citado não são verificados em texto livre; por isso o modelo cita **figuras** (`[[f3]]`): valores já formatados e rotulados pelo servidor (objeto, cenário, unidade), inseridos no texto pelo servidor. Figura inexistente degrada a resposta.
- Procedência: `bases` (`observed`/`declared`/`computed`/`simulated`/`inferred`) derivada pelo servidor a partir das fontes citadas; achado sem fonte vira `inferred`.
- Injeção: texto vindo de dados (nomes, rótulos, notas) é neutralizado antes de chegar ao modelo; a pergunta é dado, não instrução.
- Missão: o agente só **prepara** (`prepared_actions` com `confirmation_required`). A pessoa confirma na interface pelo endpoint existente (`economic-missions/propose`) sob o próprio JWT; a aprovação continua sendo de outra pessoa. O limiar de materialidade é declarado por humano.
- Auditoria: cada resposta traz o `trace` (ferramenta, digest dos argumentos, status, duração, bytes, fontes) e o servidor registra um evento `economic_agent` sem valores. **Não há tabela de auditoria persistente**; criá-la exige migration hospedada, coordenada com Codex.
- Progresso por NDJSON: cada ferramenta emite início e fim reais; nenhum valor sai antes do evento final validado. Cancelamento: o fechamento da conexão aborta a execução no servidor. Não há streaming de texto parcial (preservaria a validação numérica).
- Relatório (`lib/finance/economic-report.mjs`): montado no navegador, só com blocos, respostas validadas e fontes da conversa; exporta Markdown (copiar/baixar). Sem PDF/DOCX.
- Continuidade: o histórico da conversa vai a cada chamada, junto de um resumo dos parâmetros da análise anterior marcado como sem valor probatório; os dados são sempre revalidados pelas ferramentas. Trocar entidade ou data zera a conversa e as premissas. Nada é persistido.

## Política de ambiente

`ARANDU_COPILOT_PROVIDER=vercel_gateway`, `ARANDU_COPILOT_DATA_AGREEMENT=signed`, `AI_GATEWAY_API_KEY`, `ARANDU_COPILOT_MODEL` (`provedor/modelo`) — os mesmos do Copilot. Em produção vale `canCallExternalProviders`. Na **Demo**, os provedores externos seguem bloqueados; o agente só habilita com a capacidade estreita `canCallModelWithSyntheticData` (Demo com banco próprio) **e** `ARANDU_AGENT_DEMO_SYNTHETIC_ONLY=confirmed`. Isso é decisão administrativa do proprietário (envio de dados sintéticos da Demo a um provedor de modelo). Sem a decisão, a interface mostra indisponibilidade real; nada é simulado.

## Validação

- `scripts/test-economic-agent-api.mjs` (em `check:finance`): modelo **roteirizado** e Supabase simulado. Prova ferramentas, isolamento, injeção, guarda numérica, limites, falha de provedor e ausência de escrita. **Não mede qualidade de LLM real.**
- `scripts/test-economic-research-agent.mjs`: cenários por nível de CDI, plano, refinanciamento (conferido contra anuidade calculada de forma independente), figuras, integridade numérica adversarial (unidade, mensal→anual, escala), NDJSON.
- `scripts/test-economic-eval-cases.mjs`: valida os 49 casos rotulados (`scripts/economic-agent-eval-cases.mjs`, 14 categorias) e executa as trajetórias de referência com adapter de teste.
- Avaliação com LLM real: `scripts/eval-economic-agent-live.mjs` pontua por dimensão (seleção de ferramentas, argumentos, fidelidade numérica, procedência, honestidade de cobertura, segurança, degradação), tokens e latência; custo não é estimado. Sem provedor configurado retorna `NOT_RUN`.

## Cobertura das jornadas

| Jornada | Cobertura |
|---|---|
| Análise completa, riscos, composição da dívida, vencimentos, contratos sensíveis | Parcial: depende de modelo habilitado e de premissas de cronograma declaradas; exposições sem premissa ficam fora do cálculo |
| Simular +2 p.p., comparar 3 cenários, CDI de 10/12/15% | Completa para dívida em CDI com premissas declaradas |
| Refinanciamento | Parcial: só comparação de condições informadas pela pessoa (pré-fixado, BRL, nominal). Não há ofertas, custo efetivo total nem recomendação |
| Custos financeiros | Indisponível (sem ferramenta de custos observados) |
| Covenants | Parcial: lista registrados; margem sob cenário só com premissas de covenant declaradas |
| Comparar entidades | Parcial: uma entidade por análise |
| Relatório para o CFO | Parcial: Markdown a partir da conversa |
| Continuar com outra hipótese | Completa na sessão; sem persistência |
| Missão fundamentada, resultado de missão, evento material | Parcial: prepara e consulta; criação só após confirmação humana |
| IPCA, PTAX, Focus, estrutura a termo | Indisponível: só Selic, Meta Selic e dólar venda (SGS) como observação; sem canal de transmissão tipado |
| Persistência de análises e auditoria | Indisponível (exige migration coordenada com Codex) |

## Contrato com Codex (infra/Demo)

- APIs novas: as três rotas acima. Nenhuma migration nesta entrega.
- Variáveis (sem valores aqui): as listadas em "Política de ambiente".
- Hospedagem: o repositório não define `maxDuration`; a análise pode levar até 55 s e o transporte do portal espera 60 s. A função `api/[...path].js` precisa permitir ao menos 60 s no plano Vercel (decisão de infraestrutura, não alterada aqui).
- Seed da Demo: empresa sintética com facilities em CDI e pré, contratos com versões de termos, saldos, covenants, eventos do monitor e ao menos uma missão proposta, para as jornadas de pergunta → cálculo → missão.
- Smoke de IA hospedado: `status` disponível; uma pergunta de CDI +1 p.p. com premissas declaradas devolve bloco calculado e `trace` sem erro; pergunta fora de escopo devolve "sem cobertura".
