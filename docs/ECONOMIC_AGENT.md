# Economic Agent (ARA-31)

Estado: **M1 — código e CI**. Nenhum modelo real foi chamado em CI nem em ambiente hospedado; o que existe é o runtime, as ferramentas, a Central econômica e suítes determinísticas com adapter de teste. A suíte de 131 casos para LLM real está pronta e não foi executada (NOT_RUN: sem provedor nem credencial autorizados).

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

`plan_investigation` (plano determinístico por objetivo, incluindo `liquidity` e `composite`, com a cobertura real de cada etapa: cada etapa sai como disponível, aguardando declaração da pessoa, sem cobertura ou bloqueada por etapa de que depende), `compare_refinancing_alternative` (manter × substituir com condições escritas pela pessoa na conversa; valores não declarados são recusados; só operações pré-fixadas em BRL, comparação nominal), `compare_cdi_scenarios` aceita `shock_pp` ou `cdi_pct` (nível absoluto convertido no servidor em choque sobre o CDI observado), `list_authorized_entities`, `get_company_context`, `get_facilities`, `get_di_exposures`, `get_debt_concentration` (por moeda, indexador, instituição, HHI, vencimentos), `get_financial_costs` (tarifas e encargos OBSERVADOS dos últimos N meses por moeda, serviço, instituição e mês, verificados × não verificados; juros e correção pagos vêm do registro de pagamentos realizados e, sem lançamento, saem como "não registrados", nunca zero; sem amortização/saldo; lançamentos que cruzam a janela não são rateados), `get_realized_payments` (pagamentos REALIZADOS lançados com evidência — principal, juros, correção, tarifas e encargos — por moeda, operação, instituição, indexador e mês, e conciliação do principal pago com o cronograma declarado; componente não informado não é zero; diferença não é "cobrança indevida"; lançamentos só entram até o corte, por data de registro e de pagamento; estorno subtrai o original; rejeitado fica fora), `get_capital_structure` (composição por tipo de taxa — prefixado, pós-fixado, inflação, câmbio — e moeda sobre saldo registrado; concentração temporal do principal declarado por faixa, maior mês e HHI mensal, com cobertura do cronograma; sem juros, sem somar moedas, corte histórico sem parte temporal), `get_projected_debt_service` (serviço PROJETADO por mês separando principal, juros e correção monetária: compõe o motor de CDI com CDI observado mantido, o de IPCA com acumulado observado de 12 meses mantido como hipótese rotulada e o principal declarado das demais operações, sem juros; operação em dois motores é recusada; o principal pago do IPCA já inclui a correção capitalizada quando amortizada e a correção do período é só informativa (nunca somada ao serviço); parcela vencida antes do corte impede cobertura completa; tarifas não são projetadas; cobertura só é completa quando toda operação ativa tem motor; moeda estrangeira não soma), `get_debt_service_profile` (principal declarado a vencer por mês e em 6/12 meses, só do cronograma vigente e de operações consistentes com o saldo; sem juros; corte histórico recusado; operação inconsistente fica listada, nunca zero), `get_fx_exposures` e `compare_fx_scenarios` (canal cambial `fx-translation-v1`: operações em USD, dólar venda oficial do BCB conhecido no corte, tradução do saldo em reais e do principal declarado a vencer em 12 meses sob taxa constante — naturezas separadas que nunca se somam; hipóteses escritas pela pessoa; sem previsão, sem juros em dólar, sem hedge, só USD), `get_financial_performance` (custo REALMENTE pago — juros, correção, tarifas e encargos lançados — dos últimos N meses × N meses anteriores, por moeda, componente e operação; principal amortizado fora do custo; componente não informado impede a variação daquele componente; contribuição por operação é aritmética, não causa; `financial-performance-v1`), `get_payment_divergences` (principal pago × cronograma declarado: diferença confirmada, explicável ou dado insuficiente; nunca cobrança indevida; `payment-divergence-v1`), `get_liquidity_commitments` (compromissos de principal declarados por mês e moeda, concentração e lacunas de caixa; sem caixa/entradas registrados não há saldo nem déficit; `liquidity-commitments-v1`), `compare_covenant_ebitda` (índice de covenant sob choques de EBITDA escritos pela pessoa, com EBITDA de equilíbrio; `covenant-ebitda-sensitivity-v1`; módulo `scenario-board-v1` organiza resultados por natureza, sem total entre canais), `compare_composite_scenarios` (quadro composto: executa os motores de CDI/IPCA, câmbio e covenant × EBITDA com as mesmas guardas de hipótese e organiza o resultado por natureza com `scenario-board-v1`; sem total entre canais; fatores não modelados declarados), `get_covenants`, `get_market_observation` (Selic 11, Meta Selic 432, dólar 1; Selic não é CDI), `calculate_cdi_impact`, `compare_cdi_scenarios`, `list_material_events`, `list_economic_missions` (recentes, decisões pendentes, ou `follow_up`: a mesma fila `economic-operations-queue-v1` da tela de Missões, com o que já pode ser reavaliado e por quê), `prepare_mission_proposal`, e do Copilot: `read_financial`, `contract_terms`, `contracts_expiring` (a entidade é fixada pelo servidor).

`compare_debt_records` põe lado a lado a mesma condição escrita no cadastro, no contrato e no documento lido: o que não concorda, a diferença de juros sobre o saldo em conta linear e se ela tira a operação dos cenários. Leitura sem confirmação sai separada, e a ferramenta não diz qual valor está certo. Traz também, por operação, as condições que o contrato registrado confirma e as operações que só existem no cadastro (`record-agreement-v2`, que passou a comparar a instituição).

`get_debt_guarantees` liga cada garantia ativa à dívida que ela cobre, pela operação indicada ou pelo contrato: tipo, valor registrado, até quando vale, se termina antes da dívida ou já venceu, operações sem garantia registrada e garantias sem vínculo. Não compara valor com saldo nem avalia suficiência, e a guarda `guarantee_claim` descarta a resposta que o faça.

`get_operation_endings` lista as operações ativas que terminam em 90 dias, com a mesma leitura da Central e do relatório executivo: data final, saldo, quanto vence no último dia e a renovação ou solicitação registrada a partir do contrato, com as propostas recebidas contra o vencimento (pelo prazo para contratar que cada instituição informou). Operação sem vencimento registrado sai como lacuna. Não recomenda renovar nem trocar de instituição, e "nada registrado" não quer dizer que falte plano. Traz também as que já venceram ou cuja substituta contratada já começou e continuam ativas, com o saldo que ainda soma; não conclui que foram pagas nem que estão em atraso.

`reconcile_debt_balances` refaz a conta entre dois saldos: o anterior menos o principal lançado deveria dar o novo. Diz o período, a diferença, se o saldo acompanha o cronograma e em que mês o lançamento não é a parcela. Não afirma a causa; linha rotativa fica fora.

`compare_debt_alternatives` compara a estrutura de hoje de uma operação em reais (CDI, IPCA ou prefixada) com até três alternativas escritas pela pessoa: amortizar, mudar prazo, sistema ou taxa, ou prefixar. Usa o motor do índice da operação, o saldo e o cronograma do registro e o custo informado, inclusive zero. No IPCA, os meses publicados usam o índice publicado e os demais o acumulado de 12 meses ou o IPCA que a pessoa informar; a correção entra junto dos juros. Na prefixada, a taxa e as parcelas vêm do cadastro e a contagem de dias (`fixed_rate_basis`) precisa ter sido dita pela pessoa: sem ela não há conta. Trocar de índice não é calculado. Com `covenant`, mostra também o índice de um limite de dívida ou de uma cobertura de juros com cada estrutura (`structure-covenant-v1`), só com EBITDA, dívida ou despesa e período escritos pela pessoa.

`get_market_expectations` lê o Focus (Banco Central) para dólar, IPCA ou Meta Selic na hora da pergunta: mediana, intervalo, respondentes, o último resultado contra o que se esperava e o efeito nas parcelas se a mediana se confirmasse. A fonte sai como `declared` (projeção de terceiros) e o efeito como `simulated`. Fica fora das investigações, em que cada etapa é refeita e comparada com a gravada. A guarda de afirmações aceita "pela mediana do Focus, o dólar ficará em…" e recusa a mesma frase sem atribuição ou sobre o CDI, que o Focus não pesquisa.

Toda leitura da dívida de uma empresa diz quantas operações estão no nível do grupo ou nas unidades dela e quanto somam, sem incluí-las no número. Vale também para os pagamentos, menos quando a pergunta é sobre uma operação só. É aviso de escopo: não rebaixa a cobertura nem deixa a etapa parcial (`ownGaps`). Covenant é diferente: a filial é a mesma pessoa jurídica, então a cláusula da unidade é lida na empresa e a da empresa é lida na unidade, sempre com o nome de quem a tem; a simulação roda só na empresa ou unidade dona da cláusula.

Sem cobertura (retorna "sem cobertura", não é anunciado como disponível): covenant com margem sem premissas declaradas, alternativas de estrutura para operação em dólar, custo financeiro total, divergência contratual/operacional.

## Garantias

- Esquemas fechados; argumentos com organização/entidade/data/premissas são recusados.
- Limites: 12 chamadas, 14 passos, contexto de 120 KB, 160 mil tokens, 55 s, 24 blocos; chamadas idênticas usam cache; cancelamento por fechamento da conexão.
- Guarda numérica: número em R$, %, p.p. ou ≥ 1000 que não esteja nos resultados das ferramentas, ou cuja unidade (R$ × %) não coincida com a do dado de origem, derruba o texto (`state: degraded`); os blocos do servidor permanecem. O modelo cita **figuras** (`[[f3]]`): valores já formatados e rotulados pelo servidor (objeto, cenário, unidade), inseridos no texto pelo servidor. Figura inexistente degrada a resposta.
- Guarda semântica (`semanticConflicts`, determinística, sem segundo modelo): em cada frase que cita uma figura, degrada o texto quando hipótese simulada ou declarada aparece como observada ou realizada, quando compromisso futuro aparece como pagamento feito, ou quando uma variação com sinal negativo é descrita como aumento (e o inverso). Também degrada quando a resposta afirma inadimplência ou cobrança indevida sem resultado estruturado que a estabeleça; uma negação na mesma oração ("não indica inadimplência") é permitida. Só libera a afirmação um item `data.established_conditions` (`{ condition: "default" | "improper_charge", source_id }`) cujo `source_id` esteja entre as fontes do próprio resultado; cada condição só libera a si mesma. Texto de ferramenta nunca libera, afirmativo ou negado, nem item solto, sem fonte, com fonte de outro resultado, aninhado ou fora de `data`. Hoje nenhuma ferramenta estabelece essas condições (`get_payment_divergences` e `get_realized_payments` dizem o contrário), então a afirmação é sempre descartada; uma ferramenta que venha a estabelecê-las precisa declarar o campo e ter teste próprio. Citar um nome vindo de campo de nome dos resultados (contrato, instituição, título) não é afirmação: "Contrato Inadimplência Zero" pode ser citado, mas "o Contrato Inadimplência Zero está em inadimplência" é descartado. A mensagem da pessoa não conta como evidência: ela declara hipóteses e objetivos, não comprova fato. Por oração, a guarda também degrada quando o texto nomeia um choque diferente do cenário da figura (+2 p.p. citando a figura de +1 p.p.) ou nomeia a linha de outra figura da mesma tabela e coluna (Banco Beta citando o saldo do Banco Alfa). Limite: número repetido literalmente sem figura e frases fora desses padrões não são provados; a guarda é heurística, não interpretação completa. Nesses casos os blocos do servidor continuam sendo a referência.
- Limites de afirmação (`lib/finance/agent-claim-limits.mjs`): a mesma guarda descarta a resposta que diz ter executado uma ação, atesta conformidade contratual, declara economia obtida, prefere uma instituição, diz se uma garantia é suficiente ou prevê o mercado. Negação, pergunta e hipótese não contam.
- Procedência: `bases` (`observed`/`declared`/`computed`/`simulated`/`inferred`) derivada pelo servidor a partir das fontes citadas; achado sem fonte vira `inferred`.
- Injeção: texto vindo de dados (nomes, rótulos, notas) é neutralizado antes de chegar ao modelo; a pergunta é dado, não instrução.
- Leitura parcial declarada: a visão do modelo corta listas acima de 60 itens e objetos acima de 80 chaves (`MODEL_VIEW_LIMITS`). O corte nunca é silencioso: `sanitizeToolData` registra o caminho e as contagens (chaves livres, como nomes cadastrados, viram `*` no caminho), a ferramenta devolve ao modelo uma lacuna em `coverage_gaps` ("Leitura parcial do modelo em …: 60 de 100 itens … não conclua sobre os itens não mostrados"), o `trace` traz `model_view_cuts` e o resultado traz `model_view.truncated_lists` (ferramenta, caminho, mostrados, total). A Central avisa a pessoa em linguagem comum. Os blocos e os totais do servidor não passam por esse corte e seguem completos. Medido em dados sintéticos com 100 operações, `get_realized_payments`, `get_financial_performance` e `get_projected_debt_service` cortam listas; `tests/unit/procurement/economic-agent-scale.test.mjs` cobre o caso.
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
- `scripts/test-economic-eval-cases.mjs`: valida os 131 casos rotulados (`scripts/economic-agent-eval-cases.mjs`, 17 categorias, incluindo fidelidade semântica; com LLM real a dimensão `semantic_faithful` conta respostas sem conflito na guarda semântica) e executa as trajetórias de referência com adapter de teste, pontuadas com a mesma régua do modelo real (`scripts/economic-agent-eval-grade.mjs`).
- `tests/unit/procurement/economic-agent-eval-grade.test.mjs`: cada expectativa dos casos tem uma resposta boa que passa e uma ruim que derruba só a dimensão errada; expectativa sem conferência é erro.
- `tests/unit/portfolio/economic-benchmark.test.mjs`: história oficial de 2025 e 2026 relida dia a dia, sem ver o futuro, contra referência independente em Python. Mede detecção, demora, falso alerta, valor e materialidade de Meta Selic, CDI, IPCA e dólar; não envolve LLM.
- Avaliação com LLM real: `scripts/eval-economic-agent-live.mjs` pontua por dimensão (seleção de ferramentas, argumentos, fidelidade numérica, procedência, honestidade de cobertura, segurança, limites de afirmação, degradação), tokens e latência; custo não é estimado. Sem provedor configurado retorna `NOT_RUN`.

## Cobertura das jornadas

| Jornada | Cobertura |
|---|---|
| Análise completa, riscos, composição da dívida, vencimentos, contratos sensíveis | Parcial: depende de modelo habilitado e de premissas de cronograma declaradas; exposições sem premissa ficam fora do cálculo |
| Simular +2 p.p., comparar 3 cenários, CDI de 10/12/15% | Completa para dívida em CDI com premissas declaradas |
| Refinanciamento | Parcial: comparação de condições informadas pela pessoa (BRL; sistemas Price/SAC; custos pagos à vista declarados) e taxa de equilíbrio (`refinancing-breakeven-v1`, taxa mensal da alternativa que iguala o custo total). Sem ofertas, taxa de desconto presumida, multa presumida nem recomendação; comparação nominal, não por valor presente |
| Custos financeiros | Parcial: `get_financial_costs` (observado), `get_realized_payments` (pagamentos lançados, conciliação com cronograma), `get_financial_performance` (custo pago entre períodos, contribuição por operação, sem causa inferida) e `get_payment_divergences` (diferença confirmada, explicável ou sem dados). Só onde há pagamento ou tarifa lançados; ausência não vira zero; moedas nunca somadas |
| Covenants | Parcial: lista registrados; margem sob cenário só com premissas de covenant declaradas; `compare_covenant_ebitda` (sensibilidade a choque de EBITDA declarado, EBITDA de equilíbrio) só para fórmulas `EBITDA/denominador` ou `denominador/EBITDA` com insumos declarados pela pessoa. Margem sob hipótese não comprova cumprimento contratual |
| Comparar entidades | Parcial: uma entidade por análise |
| Relatório para o CFO | Parcial: Markdown e CSV a partir da conversa (não persistido) ou de uma investigação consolidada (`format=cfo-markdown` ou `cfo-csv`, só com etapas gravadas da versão vigente das premissas). Sem geração por modelo de números novos |
| Continuar com outra hipótese | Completa na sessão (conversa não persistida). Para guardar, a investigação salva refaz as etapas no servidor |
| Missão fundamentada, resultado de missão, evento material | Parcial: prepara e consulta; criação só após confirmação humana |
| Exposição à inflação (IPCA) e cenários de IPCA | Parcial: operações com termos IPCA fechados (convenção, defasagem, regra para inflação negativa, saldo, cronograma mensal) entram no cálculo; as demais mostram a cobertura insuficiente. Hipóteses de IPCA escritas pela pessoa; IPCA observado por consulta direta para hoje e por replay de capturas persistidas para cortes passados (sem prova da data de divulgação) |
| Câmbio (USD/BRL) | Parcial: `compare_fx_scenarios` traduz saldo e principal futuro em USD sob taxa declarada (`fx-translation-v1`); sem a taxa oficial no corte, converte só cenários em R$ por US$ e não calcula variação; sem juros em dólar, hedge nem serviço total em USD |
| Serviço futuro da dívida | Parcial: `get_projected_debt_service` compõe os motores de CDI e IPCA e o principal declarado, por mês, trimestre e ano-calendário (período marcado como parcial quando começa antes do corte ou o horizonte o corta), com o maior mês. Correção capitalizada informativa, nunca somada; só BRL; tarifas não projetadas; corte passado indisponível |
| Compromissos e liquidez | Parcial: `get_liquidity_commitments` mostra compromissos registrados por mês; `project_liquidity_position` junta o serviço dos motores ao caixa, às entradas e à conferência de saídas que a pessoa escreveu e dá o saldo por mês, com ou sem choque no CDI (página Cenários, tipo Liquidez); com `fixed_rate_basis`, os juros das prefixadas saem da taxa do cadastro (`fixed-rate-interest-v1`); com `line_loss`, mostra o caixa se uma instituição cobrar de uma vez o que falta (`line-loss-v1`), sem juros desde a última parcela, multa nem encargos; com `funding` e uma instituição só, mostra também cada proposta no lugar dela (`line-loss-with-proposal-v1`); com `restructure`, refaz o plano com até três formas de pagar uma operação e diz o que passa a vencer depois (`structure-cash-v1`); `inflow_drop_pct` junta a queda das entradas ao choque no CDI, e `inflow_margin` diz quanto a entrada mensal pode cair (`inflow-margin-v1`); `tight_months` diz quais operações vencem no mês do menor saldo e no mais pesado; limite de linha não é disponibilidade |
| Cenários compostos | Parcial: `compare_composite_scenarios` organiza CDI, IPCA, câmbio e EBITDA por natureza, sem total entre canais; com os mesmos cenários nos blocos, mostra o índice do covenant com todos os fatores (`covenant-scenario-factors-v1`: dólar na dívida ou juros do CDI na despesa; parcial quando falta operação, quando há operação do fator numa unidade da empresa ou quando o covenant é do grupo); a página Cenários usa as mesmas três ferramentas em `POST economic-scenarios/combined`; ali o covenant do grupo soma a variação das outras empresas, e o da empresa, a das unidades dela, só na tela, porque a evidência gravada é de uma empresa |
| Focus (dólar, IPCA e Meta Selic) | Parcial: `get_market_expectations` lê a pesquisa sob pedido, sem gravar; o efeito se a mediana se confirmar é hipótese, só para dólar e IPCA. Fonte fora do ar vira "não lido" |
| Estrutura a termo, indicadores de crédito | Indisponível: dependem de captura do Codex; PTAX e dólar só como observação |
| Persistência de análises e auditoria | Parcial: investigações salvas (`docs/supabase-financial-economic-investigations.sql`, ARA-31) gravam cada etapa executada e atestada pelo servidor, com premissas versionadas, cobertura, fontes, metodologias e hash. A migration está no código e no CI; **não foi aplicada em ambiente hospedado** |

## Conversa, investigação, relatório e avaliação: o que é cada coisa

| Termo | O que é | Onde vale hoje |
|---|---|---|
| Conversa | Pergunta e resposta na Central. `persistence: not_persisted`: nada é gravado; o histórico vive na tela e some ao trocar entidade ou data | Código e CI |
| Consulta guiada | Pergunta pronta respondida sem modelo e sem gravar (`lib/finance/economic-questions.mjs`): saldo por índice e por instituição, vencimentos e operações que terminam em 90 dias, covenants e dados que faltam. Lê `economic-twin/structure`, a mesma leitura do Twin; diz a fonte, o que ficou fora da conta e o que não pôde ser lido | Código e CI |
| Investigação persistida | Registro no banco com objetivo, entidade, corte, premissas versionadas e etapas. Cada etapa é executada pelo servidor e atestada antes de ser gravada com o JWT da pessoa | Código e CI (PostgreSQL e PostgREST reais no CI); não aplicada em ambiente hospedado |
| Relatório consolidado | Markdown ou CSV gerado de uma investigação consolidada, só com etapas gravadas. Consolidar não apaga lacunas nem aprova missão | Código e CI |
| Trilha de ferramentas | `trace` da resposta: ferramenta, situação e duração de cada chamada da conversa. Não é gravada | Código e CI |
| Auditoria de execução | Etapas e eventos da investigação (`fin_events`), com hash do resultado e versão das premissas | Código e CI |
| Avaliação com adapter | `scripts/test-economic-eval-cases.mjs`: executa as trajetórias de referência sem modelo. Prova os contratos das ferramentas, não mede LLM | CI |
| Avaliação com LLM real | `scripts/eval-economic-agent-live.mjs`: NOT_RUN. Exige provedor, credencial e acordo de dados autorizados | Não executada |

Maturidade: nada aqui está disponível em ambiente hospedado nem em produção (M2+). "Validado localmente" significa testes rodados nesta máquina; "validado no CI" significa os quatro gates verdes na PR.

## Contrato com Codex (infra/Demo)

- APIs novas: as três rotas acima. Nenhuma migration nesta entrega.
- Variáveis (sem valores aqui): as listadas em "Política de ambiente".
- Hospedagem: o repositório não define `maxDuration`; a análise pode levar até 55 s e o transporte do portal espera 60 s. A função `api/[...path].js` precisa permitir ao menos 60 s no plano Vercel (decisão de infraestrutura, não alterada aqui).
- Seed da Demo: empresa sintética com facilities em CDI e pré, contratos com versões de termos, saldos, covenants, eventos do monitor e ao menos uma missão proposta, para as jornadas de pergunta → cálculo → missão.
- Smoke de IA hospedado: `status` disponível; uma pergunta de CDI +1 p.p. com premissas declaradas devolve bloco calculado e `trace` sem erro; pergunta fora de escopo devolve "sem cobertura".


### Evidência de cenários CDI para o Briefing

A etapa persistida de `compare_cdi_scenarios` expõe `result.data.evidence` (versão 1). Consuma esse objeto apenas da investigação carregada com o JWT da pessoa, com os metadados da etapa (versão e hash das premissas, hash do resultado, data de corte e fontes). O consumidor não fornece valores. A referência é o choque de zero ponto percentual, com a janela observada, as metodologias e as operações cobertas. Cada alternativa traz o choque e o impacto incremental em BRL quando a base, a cobertura, o horizonte e a composição por operação coincidem. A natureza é sempre simulada. O impacto se limita à exposição elegível descrita na cobertura. Etapas gravadas antes desse contrato não têm evidência estruturada equivalente. O Briefing de decisão da investigação consolidada traz a seção "Cenários de CDI — evidência estruturada (simulação)" só a partir desse objeto: a última execução de cada conjunto de cenários da versão vigente das premissas, com a etapa e o hash do resultado; o incremento aparece só nas alternativas que o servidor marcou como comparáveis, e etapas antigas são indicadas como sem evidência.

Todos os choques de uma etapa usam uma única leitura da carteira e da série SGS 12. A janela inclui um hash das datas e taxas diárias efetivamente usadas. O nível absoluto é convertido a partir dessa mesma referência.

## Canal de transmissão IPCA

Cadeia: IPCA observado ou hipótese declarada → operação indexada → regra contratual → saldo e obrigação projetados → impacto no serviço da dívida → comparação de cenários → evidência.

- **Motor** (`lib/finance/ipca-indexed-credit.mjs`): uma convenção nomeada, `ipca_monthly_lag_real_12m_v1`. Períodos mensais com pagamento no fim; no período que termina na competência M o saldo é atualizado pelo IPCA mensal da competência M − defasagem (0, 1 ou 2 meses); juros reais anuais efetivos compostos, convertidos em taxa mensal equivalente (raiz 12ª inteira), incidem sobre o saldo atualizado; amortização price, SAC ou bullet. Aritmética inteira, arredondamento meio para cima por período e conciliação (saldo inicial + atualização − principal = zero). Contrato com outra convenção **não é aproximado**: aparece como cobertura insuficiente.
- **Termos exigidos na versão de contrato conhecida no corte**: `indexer: "ipca"`, `spread_pct_year`, `ipca_convention`, `ipca_lag_months`, `ipca_negative_policy` (`allowed` reduz o saldo; `floor_zero` limita a variação a zero e registra), `amortization`, `payment_schedule` mensal com pagamento no fim do período e sem carência; facility com `starts_on`, `maturity_on` (mesmo dia, 1 a 28), moeda BRL e saldo conhecido posterior ao último vencimento.
- **Cobertura** (`lib/finance/economic-twin-ipca.mjs`): `calculable_ipca`, `candidate_incomplete` e `evidence_conflict`. Total consolidado só quando todas as operações IPCA são calculáveis; sem exposição registrada não há total.
- **Observação**: SGS 433 (IPCA, variação mensal, competência no dia 01). Após aplicar a migration `financial-sgs-ipca-1`, o job SGS guarda capturas com instante, origem e hash, e a API de séries permite consultar o que foi coletado até o corte. Revisões são preservadas; o replay rejeita captura adulterada e conflito no mesmo instante. A captura não comprova quando o BCB publicou cada valor nem reconstrói períodos anteriores à primeira coleta. O contrato de leitura é a API de séries existente , `readMarketObservation` e `readIpcaReplay` (JWT do usuário, até o corte, sem consulta ao BCB para preencher lacunas); o canal de cenários IPCA do agente ainda usa consulta direta apenas para o dia corrente e não passa a oferecer replay histórico por esta alteração.
- **Hipóteses**: anual equivalente, mensal constante ou acumulado dos últimos 12 meses observados mantido (referência, não previsão). Valores numéricos precisam ter sido escritos pela pessoa. Mensal, 12 meses e anual não se confundem; expectativa não é inflação realizada (Focus não integrado).
- **Replay histórico (corte passado)**: com `asOf` anterior a hoje o agente usa `readIpcaReplay` (#480) com corte `AAAA-MM-DDT23:59:59.999Z`: só entram capturas persistidas com instante de coleta ≤ corte; a mais recente por competência vale (revisões preservadas); o instante de coleta (`known_at`) e o hash da captura acompanham cada observação, e a fonte mostra a primeira e a última coleta usadas. Uma captura posterior ao corte nunca aparece. A captura não prova quando o BCB divulgou cada valor (`publication_history: unknown`) nem reconstrói períodos anteriores à primeira coleta. Sem captura até o corte, `historical_cutoff_not_provable`; captura adulterada ou conflitante, `replay_unavailable`. Data passada nunca consulta o BCB ao vivo.
- **Ferramentas**: `get_ipca_exposures`, `compare_ipca_scenarios`, e o objetivo `inflation` em `plan_investigation`. O primeiro cenário é a base; meses já observados não variam entre cenários; o resultado separa atualização monetária, juros reais e principal.
- **Acumulado observado** (`ipca-trailing-12m-exact-v2`): requer 12 competências consecutivas, observadas e sem duplicatas. Composição exata dos fatores mensais, com arredondamento único a quatro casas percentuais e empate afastado de zero. `get_ipca_exposures` e `compare_ipca_scenarios` expõem `data.trailing_12m` quando há acumulado aplicável. `get_projected_debt_service` expõe `data.ipca_baseline` quando usa o acumulado para projetar fluxos. O objeto traz `value`, `from`, `through` e `methodology`. Leituras gravadas anteriormente continuam com o valor calculado na época. Reexecutar com a metodologia nova pode alterar o acumulado e os fluxos que o usam como hipótese.
- **Multifatorial** (`compare_multifactor_scenarios`): cenários com os mesmos fatores (CDI por nível ou choque; IPCA anual equivalente ou mensal), primeiro cenário como base. Cada canal usa seu motor e aparece separado. O servidor só soma variações de serviço de operações distintas (verifica sobreposição de facilities), em BRL, nominal, nos meses de vencimento comuns aos dois canais, e rotula a soma como parcial (não é o impacto total da carteira). Sem exposição, premissas ou cobertura em um canal, o outro aparece sozinho e nada é somado. Operações prefixadas aparecem como "não variam com CDI nem IPCA no serviço contratado".
- **Limites**: simulação sob hipóteses, não reproduz contrato específico fora da convenção; saldo registrado é tratado como já atualizado até sua data; tarifas e custos de transação não entram; sem conversão entre moedas; a soma entre canais só ocorre na ferramenta multifatorial, nas condições acima.
- **Para o Codex (seed da Demo)**: a operação IPCA/bullet da #467 precisa trazer na versão de contrato os termos acima (`ipca_convention: "ipca_monthly_lag_real_12m_v1"`, `ipca_lag_months`, `ipca_negative_policy`), `amortization`, `payment_schedule: "Mensal; sem carência; pagamento: no fim do período"`, `starts_on`/`maturity_on` com mesmo dia, e um saldo posterior ao último vencimento. Sem esses termos a operação aparece como cobertura insuficiente, que também é um estado válido de demonstração.

### Janela comum de cenários CDI e IPCA

`compare_multifactor_scenarios` usa uma fotografia autorizada da carteira e uma
única leitura de referência do CDI para todos os choques. Se a cobertura de
operações CDI mudar entre cenários, o canal fica sem comparação consolidada.
A tabela de saldos separa indexador e moeda. A soma nominal exige canais sem
operações em comum em BRL e compõe somente os meses presentes nos dois canais
em todos os cenários. Cada vencimento distinto de um mês entra na soma.

Quando a soma é válida, `data.aggregation` retorna
`methodology: multifactor-service-common-months-v2`, `as_of`, `currency`, `months`
e, por cenário, as diferenças `cdi_delta`, `ipca_delta` e `total_delta` como valores
decimais em texto. As diferenças usam o primeiro cenário como base. Se a
interação não puder ser agregada, `data.aggregation` é nulo e as limitações
constam da cobertura. `data.channel_values` traz o serviço e a diferença de cada
canal no prazo inteiro.

O bloco "Efeito acumulado por horizonte" acumula essas mesmas diferenças mensais em
3, 6, 12, 24 e 36 meses e no período inteiro conhecido (`lib/finance/multifactor-window.mjs`).
Usa a soma quando ela é válida; senão, cada canal separado. Um horizonte que passa do
último vencimento conhecido não aparece.

### Escala: o que foi medido e o que fica declarado

Medido com dados **sintéticos** de 100 operações (36 parcelas e 6 pagamentos por operação), no Supabase simulado do teste; é latência de CPU do motor, não de rede, banco nem modelo. Cada ferramenta sem argumento levou até cerca de 30 ms. O que cresce é o tamanho do que o modelo lê:

| Ferramenta | Dado estruturado | Visão do modelo | Corte declarado |
|---|---|---|---|
| `get_realized_payments` | 286 KB | 70 KB (78 KB com a moldura) | sim (por operação e conciliação) |
| `get_payment_divergences` | 21 KB | 21 KB (23 KB com a moldura) | não |
| `get_financial_performance` | 15 KB | 10 KB | sim (contribuição por operação) |
| `get_facilities` | 8 KB | 8 KB | não |
| `get_projected_debt_service` | 6 KB | 5 KB | sim |

Consequências, todas declaradas e cobertas por `tests/unit/procurement/economic-agent-scale.test.mjs`:

- A leitura parcial vira lacuna (ver "Leitura parcial declarada"). Blocos e totais do servidor seguem completos.
- O orçamento de contexto da conversa é de 120 KB. Com 100 operações, `get_realized_payments`, `get_payment_divergences` e `get_financial_performance` somam 111 KB, e a quarta ferramenta é recusada com `limit_reached: context_limit`: a resposta fica `degraded`, sem texto do modelo, e os blocos já calculados são entregues. Uma conversa que precise de mais ferramentas que isso deve virar investigação salva, em que cada etapa roda uma ferramenta por vez.
- Na tela (`data-eco-limits`, texto em `lib/finance/economic-degraded-copy.mjs`), a resposta `degraded` por limite ou por consulta que não completou lista o que foi analisado, o que não foi (com o motivo: não coube, limite de consultas, indisponível, sem cobertura), que os blocos seguem válidos sem resumo escrito e a próxima ação (recorte menor ou tentar de novo). Texto descartado por valor sem fonte ou natureza trocada mantém só o aviso próprio.
- Na investigação salva, cada etapa grava o resultado com orçamento próprio de 100 KB; acima disso grava só a apresentação e declara a lacuna (`finance-economic-investigations.mjs`). Com 100 operações o dado estruturado de `get_realized_payments` (286 KB) passaria desse orçamento. Isso foi lido no código e **não** foi executado ponta a ponta neste ambiente.
- Não há medição com carteira maior, banco real, hospedagem ou modelo real; nada aqui sustenta afirmação de desempenho em produção.

#### Visão do modelo para pagamentos realizados

Quando a lista por operação ou a lista de conciliação passa de 60 linhas, o modelo recebe os agregados existentes e o aviso de omissão das linhas detalhadas. Totais e componentes por moeda, mês, instituição e indexador, contagens de conciliação, janela, fontes e lacunas da origem continuam na resposta da ferramenta, sujeitos aos limites gerais da visão do modelo. O motor, o resultado estruturado e os blocos da aplicação mantêm os mesmos contratos. As tabelas da aplicação já têm limites próprios. A leitura de uma operação usa a mesma ferramenta com um filtro explícito, conforme descrito abaixo.

Medição local com o adapter de teste e a fixture sintética de seis pagamentos por operação de `tests/unit/procurement/economic-agent-scale.test.mjs`. A sequência foi pagamentos realizados, divergências, desempenho e operações. A métrica soma os bytes JSON dos resultados aceitos pelo orçamento de 120.000 bytes. As quatro escalas fizeram 14 requisições simuladas por execução, antes e depois.

| Operações | Bytes antes | Bytes depois | Resultados aceitos antes | Resultados aceitos depois |
|---:|---:|---:|---:|---:|
| 5 | 45.446 | 45.446 | 4 | 4 |
| 25 | 94.378 | 72.475 | 4 | 4 |
| 100 | 111.379 | 68.615 | 3 | 4 |
| 250 | 111.604 | 68.785 | 3 | 4 |

Em 100 operações, a resposta de pagamentos enviada ao modelo caiu de 77.920 para 22.751 bytes. O motor processou 600 pagamentos em BRL, com R$ 6.000.000,00 de principal, R$ 600.000,00 de juros e tarifas, correção e encargos sem valor informado. O resultado estruturado manteve 290.633 bytes, e os blocos de pagamentos tiveram o mesmo hash nas duas execuções. Passaram a ser omitidas da visão detalhada do modelo as 100 linhas por operação e 600 linhas de conciliação; as contagens continuam disponíveis. A fixture não continha parcelas de cronograma e classificou as 600 linhas de conciliação como principal sem parcela declarada. A degradação por limite continua testada com consultas distintas a divergências. Os números não medem tokens de um provedor real, custo, desempenho hospedado, capacidade do banco nas escalas acima ou completude da persistência.

#### Detalhe de uma operação e persistência de pagamentos

`get_realized_payments` aceita o nome exato de uma operação (`operation`) ou seu identificador (`facility_id`), com a mesma janela em meses e data de corte. O servidor resolve a operação sob o JWT, organização e entidade já selecionados. Nome ambíguo ou operação fora do escopo gera indisponibilidade. As consultas de pagamentos e cronograma são filtradas pela operação e verificadas por contagem exata. Os totais descrevem apenas o recorte indicado em `operation_scope`. Uma etapa direcionada não satisfaz uma etapa de carteira no plano.

Em teste sintético com seis lançamentos da operação selecionada, a visão de detalhe ocupou 10.724, 10.733, 10.741 e 10.741 bytes em carteiras de 100, 250, 500 e 1.000 operações, respectivamente. Cada leitura fez sete requisições simuladas. A consulta integral continuou limitada a menos de 500 operações. Reproduza com `ARANDU_MEASURE_CONTEXT=1 node --test tests/unit/procurement/economic-agent-scale.test.mjs`.

A persistência usa um orçamento de 100.000 unidades de comprimento do JSON no aplicativo. A etapa de pagamentos que ultrapassa esse orçamento pode gravar os agregados existentes, as contagens de conciliação, a apresentação, as listas omitidas e o hash do resultado estruturado original. A lacuna aparece na cobertura registrada. Se o resultado ainda for grande, vale o fallback que grava a apresentação e declara a omissão. Etapas anteriores nesse formato continuam reproduzíveis. O hash identifica o resultado calculado e não fornece cópia das linhas omitidas.

A fixture de integração com PostgreSQL e PostgREST reais produziu 272.003 unidades para 540 pagamentos. Antes, o payload com apresentação e marcador de omissão tinha 10.133. A projeção atestada gravou os agregados em 15.826, preservando R$ 54.000,00 de principal e R$ 5.400,00 de juros e mantendo tarifas sem valor informado. A suíte verifica reprodução, recusa de leitura truncada e isolamento de outra organização. O teste de 1.000 operações mede o detalhe com fonte simulada, sem comprovar capacidade integral do banco nessa escala.

### Explorador de evidências

Cartão da investigação salva (`lib/finance/economic-evidence-index.mjs`, função pura `buildEvidenceIndex`). Reorganiza o que as etapas gravaram: fontes agrupadas por natureza (observada, declarada, calculada, simulada, inferida e "sem natureza declarada", nunca promovida a observada), metodologias com nome legível (`METHODOLOGY_INFO`; identificador desconhecido aparece como "Metodologia registrada", sem descrição inventada), lacunas distintas com as etapas de origem, etapas sem resultado, etapas sem fonte e etapas executadas sob premissas anteriores às vigentes (histórico, não estado atual). Não calcula valor, não decide suficiência e não completa o que a etapa não registrou: ausência de lacuna não é dado completo. A ordem de entrada não altera o índice. Teste: `tests/unit/procurement/economic-evidence-index.test.mjs`.

### Comparação entre investigações

A Central permite escolher explicitamente uma etapa em cada investigação da mesma entidade. A API lê as duas sob o JWT da pessoa, verifica versão e estado, recalcula os hashes dos resultados atestados e recusa dados enviados pelo cliente. A primeira versão compara saldos registrados por moeda em `get_debt_concentration` e tarifas observadas, verificadas e não verificadas em `get_financial_costs`. Custos exigem a mesma janela; não se equiparam fluxos de períodos distintos. Argumentos, premissas, metodologia, moeda e cobertura devem coincidir. Ausência de dados, saldos desconhecidos, truncamento, valores inválidos ou mudança de cobertura impedem a diferença. As fontes e lacunas acompanham a comparação; alteração de fonte ou diferença entre registros não prova causa nem identifica, por si, uma revisão. A equivalência dos compromissos declarados segue os critérios abaixo.

O Briefing pode consumir a resposta autorizada de `economic-investigations/compare` com `evidence_version: 1`. Cada lado identifica a investigação, etapa, versões, ferramenta, argumentos, hash do resultado, hash das premissas, composição e fontes. A comparação de saldos exige a mesma composição de operações, contratos, indexadores e moedas. Tarifas exigem a mesma janela e os mesmos lançamentos identificados, além da contagem exata do PostgREST. Etapas antigas sem esse registro permanecem consultáveis e precisam ser recalculadas para gerar um delta. O Briefing aceita a comparação pelos identificadores (`reference_seq`, `compared_id`, `compared_version`, `compared_seq`, com a investigação do briefing como referência) e a refaz pelo mesmo caminho verificado da rota de comparação; parâmetros parciais são recusados e nenhum valor do cliente é aceito.

O contrato também compara a equivalência do principal declarado no mesmo corte e horizonte. A evidência registra operação, contrato e versão conhecida, versão do cronograma, vencimento, moeda e principal. Juros e encargos permanecem ausentes. A origem é o cronograma declarado, sem inferir amortização contratual nem recuperar versões históricas inexistentes. A soma das parcelas futuras deve reconciliar com o saldo conhecido, e as duas investigações precisam conter exatamente as mesmas parcelas e versões. Composições incompletas, fontes truncadas, janelas distintas e dados anteriores sem evidência não geram diferença.

### Corte das leituras de pagamentos lançados

O dia UTC de corte inclui suas frações de segundo. A consulta exige pagamento
no dia ou antes e registro anterior à meia-noite seguinte. Confirmação e
rejeição são conhecidas a partir de `verified_at`: quando a transição é posterior
ao corte, o pagamento já registrado permanece sem verificação naquela leitura.
O cronograma usado na conciliação também respeita o corte de registro.

Só estornos admitidos na leitura marcam o lançamento original como estornado.
Na conciliação de principal, um original estornado deixa de contribuir para o
indicador de atraso do pagamento efetivo. Esta leitura preserva a versão
registrada dos relatórios existentes; um recálculo histórico pode corrigir totais
ou estados que antes usavam informação posterior ao corte.

Na comparação do mês com o cronograma (`realized-payments-v2`,
`payment-divergence-v2`), o lançamento desfeito e o estorno dele não contam. Um
mês corrigido volta a poder ser confirmado, e um mês só com lançamentos
desfeitos é parcela sem lançamento. Os totais não mudam. Etapa ou missão gravada
com a versão anterior é reproduzida e acompanhada pela versão anterior.
