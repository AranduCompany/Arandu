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

`plan_investigation` (plano determinístico por objetivo, com a cobertura real de cada etapa), `compare_refinancing_alternative` (manter × substituir com condições escritas pela pessoa na conversa; valores não declarados são recusados; só operações pré-fixadas em BRL, comparação nominal), `compare_cdi_scenarios` aceita `shock_pp` ou `cdi_pct` (nível absoluto convertido no servidor em choque sobre o CDI observado), `list_authorized_entities`, `get_company_context`, `get_facilities`, `get_di_exposures`, `get_debt_concentration` (por moeda, indexador, instituição, HHI, vencimentos), `get_financial_costs` (tarifas e encargos OBSERVADOS dos últimos N meses por moeda, serviço, instituição e mês, verificados × não verificados; juros e correção pagos vêm do registro de pagamentos realizados e, sem lançamento, saem como "não registrados", nunca zero; sem amortização/saldo; lançamentos que cruzam a janela não são rateados), `get_realized_payments` (pagamentos REALIZADOS lançados com evidência — principal, juros, correção, tarifas e encargos — por moeda, operação, instituição, indexador e mês, e conciliação do principal pago com o cronograma declarado; componente não informado não é zero; diferença não é "cobrança indevida"; lançamentos só entram até o corte, por data de registro e de pagamento; estorno subtrai o original; rejeitado fica fora), `get_capital_structure` (composição por tipo de taxa — prefixado, pós-fixado, inflação, câmbio — e moeda sobre saldo registrado; concentração temporal do principal declarado por faixa, maior mês e HHI mensal, com cobertura do cronograma; sem juros, sem somar moedas, corte histórico sem parte temporal), `get_projected_debt_service` (serviço PROJETADO por mês separando principal, juros e correção monetária: compõe o motor de CDI com CDI observado mantido, o de IPCA com acumulado observado de 12 meses mantido como hipótese rotulada e o principal declarado das demais operações, sem juros; operação em dois motores é recusada; o principal pago do IPCA já inclui a correção capitalizada quando amortizada e a correção do período é só informativa (nunca somada ao serviço); parcela vencida antes do corte impede cobertura completa; tarifas não são projetadas; cobertura só é completa quando toda operação ativa tem motor; moeda estrangeira não soma), `get_debt_service_profile` (principal declarado a vencer por mês e em 6/12 meses, só do cronograma vigente e de operações consistentes com o saldo; sem juros; corte histórico recusado; operação inconsistente fica listada, nunca zero), `get_fx_exposures` e `compare_fx_scenarios` (canal cambial `fx-translation-v1`: operações em USD, dólar venda oficial do BCB conhecido no corte, tradução do saldo em reais e do principal declarado a vencer em 12 meses sob taxa constante — naturezas separadas que nunca se somam; hipóteses escritas pela pessoa; sem previsão, sem juros em dólar, sem hedge, só USD), `get_financial_performance` (custo REALMENTE pago — juros, correção, tarifas e encargos lançados — dos últimos N meses × N meses anteriores, por moeda, componente e operação; principal amortizado fora do custo; componente não informado impede a variação daquele componente; contribuição por operação é aritmética, não causa; `financial-performance-v1`), `get_payment_divergences` (principal pago × cronograma declarado: diferença confirmada, explicável ou dado insuficiente; nunca cobrança indevida; `payment-divergence-v1`), `get_liquidity_commitments` (compromissos de principal declarados por mês e moeda, concentração e lacunas de caixa; sem caixa/entradas registrados não há saldo nem déficit; `liquidity-commitments-v1`), `compare_covenant_ebitda` (índice de covenant sob choques de EBITDA escritos pela pessoa, com EBITDA de equilíbrio; `covenant-ebitda-sensitivity-v1`; módulo `scenario-board-v1` organiza resultados por natureza, sem total entre canais), `get_covenants`, `get_market_observation` (Selic 11, Meta Selic 432, dólar 1; Selic não é CDI), `calculate_cdi_impact`, `compare_cdi_scenarios`, `list_material_events`, `list_economic_missions`, `prepare_mission_proposal`, e do Copilot: `read_financial`, `contract_terms`, `contracts_expiring` (a entidade é fixada pelo servidor).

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
- Relatório (`lib/finance/economic-report.mjs`): montado no navegador, só com blocos, respostas validadas e fontes da conversa; exporta Markdown (copiar/baixar) e CSV longo (uma célula por linha: tabelas, séries, indicadores; RFC 4180; fórmulas neutralizadas; só reaproveita o que já foi validado). Sem PDF/DOCX.
- Continuidade: o histórico da conversa vai a cada chamada, junto de um resumo dos parâmetros da análise anterior marcado como sem valor probatório; os dados são sempre revalidados pelas ferramentas. Trocar entidade ou data zera a conversa e as premissas. Nada é persistido.

## Política de ambiente

`ARANDU_COPILOT_PROVIDER=vercel_gateway`, `ARANDU_COPILOT_DATA_AGREEMENT=signed`, `AI_GATEWAY_API_KEY`, `ARANDU_COPILOT_MODEL` (`provedor/modelo`) — os mesmos do Copilot. Em produção vale `canCallExternalProviders`. Na **Demo**, os provedores externos seguem bloqueados; o agente só habilita com a capacidade estreita `canCallModelWithSyntheticData` (Demo com banco próprio) **e** `ARANDU_AGENT_DEMO_SYNTHETIC_ONLY=confirmed`. Isso é decisão administrativa do proprietário (envio de dados sintéticos da Demo a um provedor de modelo). Sem a decisão, a interface mostra indisponibilidade real; nada é simulado.

## Validação

- `scripts/test-economic-agent-api.mjs` (em `check:finance`): modelo **roteirizado** e Supabase simulado. Prova ferramentas, isolamento, injeção, guarda numérica, limites, falha de provedor e ausência de escrita. **Não mede qualidade de LLM real.**
- `scripts/test-economic-research-agent.mjs`: cenários por nível de CDI, plano, refinanciamento (conferido contra anuidade calculada de forma independente), figuras, integridade numérica adversarial (unidade, mensal→anual, escala), NDJSON.
- `scripts/test-economic-ipca.mjs` (motor de IPCA com referência independente em ponto flutuante, valores à mão, defasagem, inflação negativa, observação ausente, revisão, corte, leitura oficial), `tests/unit/procurement/economic-twin-ipca.test.mjs` (cobertura contratual) e `scripts/test-economic-ipca-agent.mjs` (ferramentas, hipóteses declaradas, abuso).
- `scripts/test-economic-eval-cases.mjs`: valida os 85 casos rotulados (`scripts/economic-agent-eval-cases.mjs`, 15 categorias) e executa as trajetórias de referência com adapter de teste.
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
| Exposição à inflação (IPCA) e cenários de IPCA | Parcial: operações com termos IPCA fechados (convenção, defasagem, regra para inflação negativa, saldo, cronograma mensal) entram no cálculo; as demais mostram a cobertura insuficiente. Hipóteses de IPCA escritas pela pessoa; leitura do IPCA observado só para o corte de hoje (sem captura persistida) |
| PTAX/câmbio, Focus, estrutura a termo | Indisponível: PTAX e dólar só como observação; sem canal de transmissão tipado para câmbio; Focus e curva não integrados |
| Persistência de análises e auditoria | Indisponível (exige migration coordenada com Codex) |

## Contrato com Codex (infra/Demo)

- APIs novas: as três rotas acima. Nenhuma migration nesta entrega.
- Variáveis (sem valores aqui): as listadas em "Política de ambiente".
- Hospedagem: o repositório não define `maxDuration`; a análise pode levar até 55 s e o transporte do portal espera 60 s. A função `api/[...path].js` precisa permitir ao menos 60 s no plano Vercel (decisão de infraestrutura, não alterada aqui).
- Seed da Demo: empresa sintética com facilities em CDI e pré, contratos com versões de termos, saldos, covenants, eventos do monitor e ao menos uma missão proposta, para as jornadas de pergunta → cálculo → missão.
- Smoke de IA hospedado: `status` disponível; uma pergunta de CDI +1 p.p. com premissas declaradas devolve bloco calculado e `trace` sem erro; pergunta fora de escopo devolve "sem cobertura".


## Canal de transmissão IPCA

Cadeia: IPCA observado ou hipótese declarada → operação indexada → regra contratual → saldo e obrigação projetados → impacto no serviço da dívida → comparação de cenários → evidência.

- **Motor** (`lib/finance/ipca-indexed-credit.mjs`): uma convenção nomeada, `ipca_monthly_lag_real_12m_v1`. Períodos mensais com pagamento no fim; no período que termina na competência M o saldo é atualizado pelo IPCA mensal da competência M − defasagem (0, 1 ou 2 meses); juros reais anuais efetivos compostos, convertidos em taxa mensal equivalente (raiz 12ª inteira), incidem sobre o saldo atualizado; amortização price, SAC ou bullet. Aritmética inteira, arredondamento meio para cima por período e conciliação (saldo inicial + atualização − principal = zero). Contrato com outra convenção **não é aproximado**: aparece como cobertura insuficiente.
- **Termos exigidos na versão de contrato conhecida no corte**: `indexer: "ipca"`, `spread_pct_year`, `ipca_convention`, `ipca_lag_months`, `ipca_negative_policy` (`allowed` reduz o saldo; `floor_zero` limita a variação a zero e registra), `amortization`, `payment_schedule` mensal com pagamento no fim do período e sem carência; facility com `starts_on`, `maturity_on` (mesmo dia, 1 a 28), moeda BRL e saldo conhecido posterior ao último vencimento.
- **Cobertura** (`lib/finance/economic-twin-ipca.mjs`): `calculable_ipca`, `candidate_incomplete` e `evidence_conflict`. Total consolidado só quando todas as operações IPCA são calculáveis; sem exposição registrada não há total.
- **Observação**: SGS 433 (IPCA, variação mensal; competência no dia 01), conferido na página oficial do SGS. Leitura direta com instante de coleta, só para o corte de hoje. **Não há captura persistida**: `fin_di_captures.series_id` aceita (1, 11, 12, 432); incluir 433 exige migration coordenada com o Codex, e por isso a série fica fora de `SGS_SERIES_IDS` (job, API de observação). Para corte histórico o agente não afirma o que estava publicado: usa só hipótese declarada, rotulada.
- **Hipóteses**: anual equivalente, mensal constante ou acumulado dos últimos 12 meses observados mantido (referência, não previsão). Valores numéricos precisam ter sido escritos pela pessoa. Mensal, 12 meses e anual não se confundem; expectativa não é inflação realizada (Focus não integrado).
- **Ferramentas**: `get_ipca_exposures`, `compare_ipca_scenarios`, e o objetivo `inflation` em `plan_investigation`. O primeiro cenário é a base; meses já observados não variam entre cenários; o resultado separa atualização monetária, juros reais e principal.
- **Multifatorial** (`compare_multifactor_scenarios`): cenários com os mesmos fatores (CDI por nível ou choque; IPCA anual equivalente ou mensal), primeiro cenário como base. Cada canal usa seu motor e aparece separado. O servidor só soma variações de serviço de operações distintas (verifica sobreposição de facilities), em BRL, nominal, nos meses de vencimento comuns aos dois canais, e rotula a soma como parcial (não é o impacto total da carteira). Sem exposição, premissas ou cobertura em um canal, o outro aparece sozinho e nada é somado. Operações prefixadas aparecem como "não variam com CDI nem IPCA no serviço contratado".
- **Limites**: simulação sob hipóteses, não reproduz contrato específico fora da convenção; saldo registrado é tratado como já atualizado até sua data; tarifas e custos de transação não entram; sem conversão entre moedas; a soma entre canais só ocorre na ferramenta multifatorial, nas condições acima.
- **Para o Codex (seed da Demo)**: a operação IPCA/bullet da #467 precisa trazer na versão de contrato os termos acima (`ipca_convention: "ipca_monthly_lag_real_12m_v1"`, `ipca_lag_months`, `ipca_negative_policy`), `amortization`, `payment_schedule: "Mensal; sem carência; pagamento: no fim do período"`, `starts_on`/`maturity_on` com mesmo dia, e um saldo posterior ao último vencimento. Sem esses termos a operação aparece como cobertura insuficiente, que também é um estado válido de demonstração.
