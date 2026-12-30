# Leitura econômica integrada (ARA-44 + ARA-27 + ARA-24)

Status: API somente leitura, metodologia `economic-impact-read-v1`. Dados de demonstração devem ser
sintéticos. Não é valor contratual, não é realizado e não aprova ações.

## Rota

`POST /api/finance/economic-twin/di-impact?organization_id=&legal_entity_id=&as_of=AAAA-MM-DD`

Corpo JSON (todos opcionais, exceto as premissas por exposição quando se quer impacto):

| Campo | Significado |
| --- | --- |
| `shock_pp` | Choque paralelo sobre o CDI observado, em pontos percentuais (até 4 casas). Padrão `0`. |
| `window_business_days` | Dias úteis da referência, de 5 a 252. Padrão 21. |
| `holidays` | Calendário da janela: datas `AAAA-MM-DD` separadas por vírgula, ou `nenhum`. |
| `covenant_premises` | Opcional (ARA-27). Objeto por id de obrigação (covenant financeiro registrado) com `formula` (`debt_service_coverage` ou `interest_coverage`), `numerator_amount` e `numerator_source`, `other_amount` e `other_source` (parte do denominador fora das exposições DI, declarada mesmo quando `0.00`) e `window_months` (1 a 24, padrão 12). |
| `premises` | Objeto por `facility_id` com `startDate`, `termMonths`, `system` (`price`, `sac`, `bullet`), `holidays`, `source`, e opcionalmente `feesAmount`, `graceMonths` (somente 0), `settlement` (somente `period_end`). |

A leitura não grava dados. Para cortes passados, usa somente capturas SGS 12 conhecidas
até o fim do dia UTC. Hoje consulta também o BCB. Se a fonte falhar, o replay ainda pode
usar as capturas persistidas. O campo `source_status` distingue `consulted`, `stored` e
`unavailable`. A janela exige cobertura integral. `captures` informa horário, origem e
hash das capturas persistidas. Uma revisão posterior não altera a leitura de um corte anterior.

O cron autenticado `GET /api/jobs/sgs` está agendado para 22h30 UTC. Coleta os últimos
367 dias das séries 1, 11, 12 e 432, com lease de 90 segundos por série e verificação do
token na escrita. O histórico de execuções fica em `fin_job_runs` (jobs `sgs_<id>`).
Falha parcial retorna 502 e preserva as séries gravadas. Uma nova consulta recebe o instante
real da nova coleta, mesmo para dados antigos. Repetir a mesma gravação é idempotente.
A implantação depende da migration de capturas e das credenciais de cron e servidor existentes.

Em `GET /api/finance/economic-twin/market-series`, o parâmetro opcional `as_of` seleciona
o histórico das séries 1, 11 e 432 sem consulta externa. Sem ele, consulta também a fonte
atual. A idade da observação determina se está defasada.

## Expectativas de mercado (Focus, ARA-50)

`GET /api/finance/economic-twin/expectations?organization_id=&legal_entity_id=&event=fx|ipca|selic|cdi[&as_of=]`

Fonte: API Olinda de Expectativas de Mercado do Banco Central (licença ODbL), lida sob pedido e sem gravação.
- Dólar: média mensal, até 24 meses à frente. IPCA: 12 meses à frente, série suavizada, e a competência já publicada. Selic: por reunião.
- `baseCalculo` 0, a do relatório Focus (projeções informadas nos 30 dias anteriores).
- A pesquisa sai no primeiro dia útil da semana, com dados até a sexta anterior. No corte, só entra a que já tinha sido divulgada.
- `result` compara o publicado com a última pesquisa anterior a ele. `if_confirmed` é hipótese (`expectation-impact-v1`): no dólar, cada
  parcela dos próximos 12 meses à mediana do mês dela; no IPCA, a mediana de 12 meses no lugar do acumulado publicado.
- O Focus não pesquisa o CDI: a rota mostra a Selic esperada como referência, sem converter e sem efeito.
- Fonte fora do ar, resposta fora do pedido ou pesquisa com mais de 21 dias: `unread`, `missing` ou `stale`, sem valor.
- Na tela: nos Acontecimentos, no primeiro elo da transmissão e no mapa do Twin, ao abrir "O que o mercado espera" no dólar, no IPCA,
  na Selic ou no CDI. No grupo, o efeito é de uma entidade por vez, escolhida pela pessoa; não há soma entre elas.

## Mapa do Twin: garantias e situação dos vínculos (ARA-44)

`GET /api/finance/economic-twin/structure` traz `guarantees`: garantias ativas ligadas à operação indicada ou, sem ela, às
operações do contrato (`basis`). `attention` compara só datas: `expired`, `ends_before_debt`, `no_end` ou `dated`. O valor
não é somado ao saldo nem vira cobertura. `unlinked` conta as que não têm operação nem contrato.
Na fila da Central só entra o que pede alguém: garantia vencida que segue ativa, ou que termina em até 90 dias (a janela do
aviso prévio de contrato) com a dívida ainda em aberto. O resto fica no mapa e no Calendário.

A tela junta `record-agreement` (cadastro × contrato × documento) e diz a situação de cada vínculo (`lib/finance/link-evidence.mjs`):

| Situação | Quando |
| --- | --- |
| Comprovado | cadastro e contrato registrado trazem o mesmo dado, ou o vínculo vem do contrato (covenant, garantia com origem contrato) |
| Declarado | só no cadastro: sem contrato vinculado, ou o contrato não informa o dado |
| Divergente | os dois existem e não concordam; o Arandu mostra os valores e não escolhe |
| Incompleto | falta o dado, os termos do contrato, ou o contrato cobre várias operações |
| Não conferido | a comparação não foi lida |
| Não suportado | o vínculo existe, mas não há cenário parcela a parcela para o indexador (hoje só CDI e IPCA) |

Dívida em outra moeda aparece ligada a ela, no valor da própria moeda. O cenário de câmbio cobre só o dólar; as outras são
ditas como não suportadas.

O que é simulado não entra no mapa: fica em Cenários, que o mapa abre já no fator e em uma empresa que o tem
(`lib/finance/debt-links.mjs`). Com data de corte passada, garantias e comparação não são prováveis e
a tela diz isso.

## Entrada e definição

- Organização (BUYER), entidade jurídica e data de corte (`as_of`, até hoje).
- Cenário-base: CDI observado na janela, anualizado a 252 dias úteis. Premissa: taxa constante no horizonte.
- Cenário alternativo: base + `shock_pp`. Selic nunca é convertida em CDI.
- Versão da metodologia: `economic-impact-read-v1`, com `economic-di-service-impact-v2` e
  `economic-twin-di-exposure-v3` declarados na resposta.

## Saída

- `calculation.status`: `calculated`, `baseline_unavailable`, `no_eligible_exposure` ou `alternative_out_of_range`.
- `exposures`: `eligible`, `incomplete` (com motivo, ex.: `schedule_premises_missing`, `premises_refused`,
  `contract_terms_incomplete`, `indexer_unconfirmed`, `balance_unavailable`) e `excluded` (ex.: `evidence_conflict`,
  `currency_outside_scope`, `indexer_not_di`, `status_*`).
- `totals` (BRL): saldo comprovado, serviço da dívida nos dois cenários, deltas de parcela, juros e principal, horizonte.
- `maturities`: por vencimento, agregado entre exposições: parcela e juros nos dois cenários e delta de parcela.
- `covenant_stress` (só com `covenant_premises`; senão `null`): por covenant, índice e folga (`headroom`) no cenário
  observado e no alternativo, `crosses_threshold_under_alternative` e a fórmula com numerador, componente DI, outro
  componente e janela. Motivos de não avaliação: `formula_premises_missing`, `formula_unsupported`, `numerator_invalid`,
  `numerator_source_missing`, `other_amount_not_declared`, `unit_not_ratio`, `threshold_not_supported`,
  `covenant_outside_entity`, `covenant_registered_after_cutoff`, `di_coverage_incomplete`, `impact_reading_unavailable`,
  `denominator_not_positive`, `covenant_not_found`.
- `coverage`: saldo elegível sobre o saldo DI registrado, em pontos-base, com contagens.
- `baseline` e `alternative`: taxas, janela, série, data de coleta.
- `provenance` e `limitations`.

## Regras que não podem ser quebradas

- Dia útil esperado sem observação recusa o baseline. Feriado não declarado não é presumido.
- Captura coletada depois do corte não entra no corte. Corte passado sem captura de época fica indisponível.
- Ausência de exposição não é zero: sem exposição elegível não há total.
- Saldo é o registrado conhecido ao corte, não o valor original contratado.
- Fluxo de caixa e conversão cambial não são calculados.
- Covenant (metodologia `covenant-stress-di-v1`): só índices (`unit = ratio`) registrados na entidade antes do corte.
  O numerador é declarado com fonte e não reage ao choque; só o denominador muda. Cobertura DI incompleta recusa a
  avaliação. O resultado é estimativa: não determina conformidade, que continua na revisão humana do período.

## Testes

- `scripts/test-economic-impact-api.mjs`: rota, autorização, entradas inválidas, fonte indisponível, corte passado,
  moeda, premissas, truncamento e ausência de escrita.
- `tests/unit/procurement/economic-impact-read.test.mjs`: baseline, janela, calendário, choques, duplicidade,
  cobertura e proveniência.
- `tests/unit/procurement/covenant-stress.test.mjs` e `covenant-stress-api.test.mjs`: índices conferidos à mão,
  premissas ausentes, escopo de entidade e de corte, cobertura incompleta, truncamento e ausência de escrita.
- `tests/unit/procurement/economic-impact-reference.test.mjs`: benchmark de 46 casos contra referência independente
  (`docs/ECONOMIC_IMPACT_BENCHMARK.md`).

## Captura DI registrada por data de corte

`GET /api/finance/economic-twin/di-captures?organization_id=<uuid>&as_of=AAAA-MM-DD`
exige sessão de membro de organização BUYER. O corte inclui o dia inteiro em UTC.
A rota devolve a captura mais recente anterior à meia-noite do dia seguinte.
Ela retorna `ok`, `series_id: 12`, `as_of`, `status`, `reason` e `capture`.
Com `status: available`, `capture` contém
`series_id`, `requested_from`, `requested_through`, `collected_at`,
`origin_url`, `rows` e `content_hash`. Cada linha SGS usa
`{ "data": "DD/MM/AAAA", "valor": "0.050000" }`; o valor está em percentual diário.
Sem captura conhecida, a resposta traz `status: unavailable`,
`reason: no_capture_known_at_cutoff` e `capture: null`.

O seed do ambiente descartável escreve em `public.fin_di_captures` com a
credencial de servidor e deduplica por `content_hash`. Registre uma origem
explicitamente sintética para fixtures da Vitta e exiba essa proveniência na Demo.
A leitura devolve a captura armazenada e não consulta o SGS ao vivo.

## Tela (ECO-02 v0)

Página `/finance/economic-impact.html`, item "Impacto econômico" em Portfólio financeiro. Consome só a rota acima, por `ctx.send` (POST). Não grava nada.

- Recorte: entidade, data de corte (até hoje), choque em p.p., janela de dias úteis e feriados declarados. Feriado não declarado não é presumido.
- Cada `calculation.status` e cada motivo de exposição ou de linha de base têm texto próprio (`lib/finance/economic-impact-copy.mjs`). Estado ausente nunca vira zero.
- Premissas por exposição incompleta (`schedule_premises_missing`): formulário com início, prazo, sistema, feriados e fonte. A tela deixa explícito que são premissas declaradas pela empresa, não valor contratual. O envio recalcula com `premises`.
- Folga de covenant só aparece quando a leitura recebe `covenant_premises`; a tela não as declara. No lugar, o resultado de Juros leva o choque ao cenário combinado, com a cláusula e a fórmula que o texto registrado diz (`lib/finance/covenant-shock-step.mjs`); se a cláusula lê dívida, explica que o CDI não muda o índice.
- De Covenants, do painel de um covenant, do mapa do Twin e da fila da Central, “Simular” abre o cenário combinado já na cláusula (`?cenario=combined&clausula=`, `lib/finance/covenant-scenario-link.mjs`). Só cláusula por EBITDA com fórmula reconhecida tem o caminho. O endereço leva empresa e cláusula; EBITDA e denominador digitados no painel ficam na aba do navegador e valem uma vez.
- Nas etapas da investigação e no cenário de EBITDA, covenant e operação a quitar são escolhidos entre os registrados (`lib/finance/economic-param-choices.mjs`): cada conta oferece só a cláusula e a operação que ela lê. Se a leitura falha, o campo volta a ser de texto e o servidor confere o nome.
- Não está no sandbox legado `/demo` (`sandboxExcluded`).

### Origem das premissas por exposição

Quando não houver `premises` para a facility, a leitura tenta formar o cronograma a partir da versão contratual conhecida no corte e dos campos `starts_on`/`maturity_on` da facility reconstruídos no corte. A resposta inclui `premises_origin` (`contract` ou `declared`) e `premises_source` quando há premissa; o objeto declarado pelo chamador tem precedência integral. Não se presume prazo, calendário ou tarifa ausente. A derivação exige amortização suportada, datas mensais no mesmo dia (1 a 28), carência zero
e pagamento no fim do período. O resumo aceita, por exemplo, `Mensal; sem carência; pagamento: no fim do período`.
Tarifa não entra em parcela, juros nem principal e não muda com o CDI: ela não impede a conta, e a leitura diz que está fora
(`contract_fees_outside_installments`). `premises.fees` só informa a soma das tarifas únicas quando ela é conhecida: antes do início, ou
quando todas são zero. Tarifa ausente, recorrente ou de operação já iniciada fica `null`, porque não há como saber se já foi paga.

Para operações iniciadas, o saldo precisa ter data igual ou posterior ao aniversário mensal mais recente
e ser conhecido no corte. O cálculo reamortiza esse saldo no prazo restante (até 120 prestações), a partir
do corte, conservando os vencimentos. O primeiro período usa apenas os dias úteis restantes. Juros já
incorridos ficam fora da projeção. Não se reconstrói o principal inicial nem se presume liquidação de parcelas.
A proveniência inclui `projection_start`, `remaining_schedule`, a versão contratual e as datas do saldo.
Operações vencidas, saldos antigos e cronogramas ambíguos não geram premissa automática.

## Monitoramento contínuo do CDI por entidade

Em **Impacto econômico da dívida**, escolha a entidade e abra **Configurar monitoramento**.
O administrador informa o limite positivo por operação e o calendário da janela observada
(datas ISO separadas por vírgulas ou `nenhum`). A política começa pausada. Cada autorização
ou pausa exige a versão atual. A configuração vale para coletas posteriores e o processamento
exige que o autorizador mantenha acesso administrativo ao grupo. Após perda desse acesso,
outro administrador precisa autorizar novamente.

O cron SGS avalia a série 12 com a mesma reserva de execução da coleta. Para cada par
consecutivo de capturas, confere os hashes, compara as últimas 21 observações úteis de
cada janela e distingue novas datas de revisões. A primeira captura pode servir como
referência mesmo antes da autorização. Janela incompleta, conflito, observação mais recente
com mais de cinco dias de atraso ou intervalo superior a cinco dias entre as datas finais
impedem a emissão material. A comparação usa a taxa anualizada com quatro casas.

O Twin aplica as duas taxas à mesma carteira no instante da segunda coleta, com saldo,
versão, cronograma e convenção DI/252 conhecidos no corte. Há evento se a variação
absoluta das parcelas projetadas de pelo menos uma operação em BRL atingir o limite em
centavos. Valores de sinais opostos não se compensam. Cobertura parcial e lacunas ficam
registradas. Acima de 500 operações por entidade a avaliação registra o limite excedido.
O processamento devolve pendência após 30 segundos entre avaliações e retoma os itens
ainda válidos na próxima coleta bem-sucedida. A partir de economic-mission-engine,
uma exceção de cálculo ou de projeção SQL de um snapshot registra tentativa
`assessment_retry` com impacto indisponível, sem evento material, e não impede
a avaliação das demais entidades. O cron registra falha parcial. Até cinco
tentativas por política e captura, com janela exponencial de 2, 4, 8 e 16 minutos;
a execução efetiva depende da próxima rodada do cron. A quinta falha produz
recibo terminal `assessment_failed`, preservando o histórico. A ordem de
capturas de cada entidade é mantida, e outras entidades avançam durante a espera.
Falhas de infraestrutura, autorização ou lease continuam interrompendo a execução
sem confirmar um efeito não verificado.

`GET /api/finance/economic-twin/di-monitor` recebe `organization_id` e `legal_entity_id`
na consulta e retorna a política, a avaliação mais recente e até 20 eventos materiais.
O POST usa o mesmo escopo com `enabled`, `version` (nula inicialmente), `threshold_cents`
e `calendar`. A pausa exige apenas a versão e `enabled=false`. O histórico em `fin_events`
conserva evidência para análise humana. Nenhuma missão é criada e nenhum impacto projetado
é contabilizado como realizado.

## Compromissos de liquidez e saldo sob premissas

`get_liquidity_commitments` apresenta o principal do cronograma vigente por mês
e moeda. Um compromisso sem componente informado tem total desconhecido.
A ausência de lançamentos não comprova ausência de obrigações.

O motor `liquidityCommitments` aceita uma hipótese de saldo em
`declaredCash` com valor, moeda, fonte e data igual ao corte. Cada mês da mesma
moeda exige uma entrada em `declaredInflows`, inclusive quando ela for zero,
e uma confirmação de cobertura de saídas em
`declaredOutflowCoverage: [{ currency, month, source }]`. A confirmação
declara que a agenda fornecida cobre o mês. Qualquer obrigação presente ainda
precisa de principal, juros e correção explícitos. O saldo
`liquidity-declared-cash-v2` devolve fontes por mês e permanece indisponível
quando há lacunas, entradas conflitantes ou registros inválidos. Trata-se de
saldo sob premissas declaradas. `get_liquidity_commitments` segue restrita à leitura
dos compromissos registrados e não recebe premissas de saldo.

`project_liquidity_position` (`lib/finance/liquidity-position.mjs`, `liquidity-position-v1`) monta essa agenda
para a pessoa: principal e juros dos motores de CDI e IPCA, principal do cronograma nas demais operações e o
valor mensal de juros que ela declarar para estas. A entrada mensal vale a partir do mês seguinte ao corte,
porque o caixa declarado já contém o que entrou até a data. Operação em reais sem cronograma nem cálculo
impede o saldo; operação em outra moeda fica fora e é nomeada.

Operação prefixada em reais, com taxa ao ano no cadastro e cronograma que fecha com o saldo, tem os juros calculados
(`lib/finance/fixed-rate-interest.mjs`, `fixed-rate-interest-v1`) quando a pessoa diz como o contrato conta os dias
(`fixed_rate_basis`): meses de 30 dias (30/360), dias úteis (252, com os feriados bancários nacionais) ou dias corridos (360 ou
365). O contrato não tem campo para essa convenção, e ela não se presume: sem a escolha, a operação é nomeada em
`coverage.fixed_rate` e o mês fica incompleto. A taxa do cadastro é lida como efetiva ao ano. Os juros correm da data de corte,
como no motor de CDI, sobre o saldo que falta, e são pagos com cada parcela de principal. Com isso a prefixada também entra na
perda de instituição, no estresse (sem sentir o choque no CDI) e na quitação por uma proposta.

`tight_months` (`lib/finance/liquidity-month-dues.mjs`) abre por operação o mês do menor saldo e o mês em que a dívida mais leva
caixa, com as mesmas parcelas do plano. A soma precisa ser igual ao total conhecido do mês; se não for, o mês não é mostrado. Vencer
no mês do menor saldo não prova que a operação causou o aperto.

Operação que começa depois do corte e ainda não tem saldo (`lib/finance/operation-start.mjs`) não é lacuna: nem o crédito nem as
parcelas entram na conta, e ela vem em `coverage.not_started` com a data. Se o contrato dela nasceu de uma proposta escolhida, essa
proposta continua disponível em `funding`, marcada como contratada, para ver o caixa com o crédito na data do contrato. Quando
a operação ganha o primeiro saldo, a proposta sai de `funding`: a dívida seria contada duas vezes. Depois da data de início, a falta
de saldo volta a ser lacuna.

Solicitação aberta a partir de um contrato sabe qual dívida troca (evento `rfq_created_from_contract`): a proposta traz as operações
ativas dele em `replaces`. Enquanto uma delas não é quitada no estudo e ainda tem parcela depois do crédito, o plano avisa que as
duas dívidas estão na conta e oferece a quitação. A escolha e o valor são da pessoa; nada é quitado por conta própria.

As propostas em `funding` saem de `proposal-cashflow-v1` (`lib/finance/proposal-cashflow.mjs`): prefixadas, em CDI ou em IPCA, pelos
motores da carteira, com o índice de hoje mantido até o fim. Em IPCA o índice é o acumulado observado em 12 meses, o mesmo do canal
das operações, e a dívida é corrigida todo mês. A proposta não declara a defasagem nem a regra para inflação negativa: com índice
constante a defasagem não muda a conta, e acumulado negativo é recusado. A tela diz os índices usados. Selic, TR e outros indexadores
seguem sem conta, com o motivo.

`line_loss` (`lib/finance/line-loss.mjs`, `line-loss-v1`) estuda a perda de uma instituição sobre o mesmo plano: a
pessoa escolhe até três, pelo nome registrado, e o mês. No fim dele a instituição cobra o principal que ainda falta em
todas as operações em reais com ela, sem crédito novo no lugar; as parcelas seguintes saem do plano. Cada instituição é
um estudo separado, as perdas não se somam. Juros desde a última parcela, multa e encargos ficam fora e são ditos;
limite contratado e não usado é informação, nunca caixa. O estudo não afirma que a instituição pode cobrar antes do prazo.

Com propostas marcadas em `funding` e uma instituição só em `line_loss`, o plano também mostra cada proposta no lugar dela
(`line-loss-with-proposal-v1`): a cobrança, o crédito, as tarifas informadas e as parcelas da proposta no mesmo caixa. A
proposta da própria instituição perdida não é calculada no lugar dela. Operação quitada pelo crédito até a data da cobrança
sai do que é cobrado; se o crédito entra depois, a conta é recusada, porque a dívida seria paga duas vezes. As propostas
aparecem na ordem escolhida, sem indicação.

`restructure` (`lib/finance/structure-cash.mjs`, `structure-cash-v1`) responde se outra forma de pagar uma operação resolve o
mês apertado. A pessoa monta de uma a três estruturas na aba Alternativas e as leva ao plano: saem as parcelas de hoje da
operação, entram as da alternativa, e a amortização e o custo saem do caixa no mês do corte. As parcelas vêm da mesma
comparação de Alternativas, com o índice do plano, igual para toda a dívida; o CDI ou o IPCA testado naquela aba não entra. A
troca só é feita se a estrutura de hoje, refeita pela comparação, for igual em cada data às parcelas que o plano já tem; sem
isso a conta é recusada. O que a operação ainda paga depois do período aparece ao lado do saldo, porque alongar alivia o
período e pode aumentar o que falta. O estudo não se combina com `funding` nem com `line_loss`: é uma pergunta por vez.

Em Alternativas, `covenant` (`lib/finance/structure-covenant.mjs`, `structure-covenant-v1`) mostra o índice de uma cláusula com cada
estrutura. A cláusula vem do registro; EBITDA, dívida ou despesa, e o período, são os que a pessoa informa. Na dívida bruta só a
amortização muda o índice. Na dívida líquida, amortizar com o caixa não muda nada e o custo da mudança aumenta a dívida. Na
cobertura de juros, a despesa informada troca os juros da operação no período pelos de cada estrutura; pagamento único e
prefixada com parcelas espaçadas contam os juros corridos, mesmo sem pagamento no período. Operação em IPCA não tem conta de
cobertura, e dívida de curto prazo não é lida. Quando a dívida bruta passa do limite, a tela diz quanto ela precisa cair.

O estresse (`lib/finance/liquidity-stress.mjs`) junta `cdi_shock_pp` e `inflow_drop_pct`, a queda da entrada mensal que a
pessoa escreve, igual em todos os meses. Os dois valem ao mesmo tempo no plano, na perda de instituição, em cada proposta e
na proposta no lugar da instituição; proposta em CDI também sente o choque. Se o choque não pode ser aplicado, a queda das
entradas também fica fora, para o resultado não levar o nome dos dois. Recebimento ou gasto de um mês e valor de quitação
não mudam.

A folga das entradas (`inflow-margin-v1`) é o estresse lido ao contrário: quanto a entrada mensal pode cair, igual em todos
os meses, antes de o caixa ficar abaixo do mínimo declarado, ou de zero sem mínimo. Sai do saldo já calculado, sem hipótese
nova. O mês que limita é o de menor (saldo − mínimo) ÷ entradas recebidas até ele, que pode não ser o do menor saldo. A folga
arredonda para baixo; quando falta entrada, o valor que falta arredonda para cima. Não é previsão de receita.

Operação que impede o saldo aparece com o motivo dela (`coverage.not_covered_detail`). Sem cronograma, a tarefa é registrar;
cronograma que não confere com o saldo, saldo sem data ou parcela vencida sem baixa pedem correção, com o mesmo texto da
escada de vencimentos (`scheduleGapText`).

## Propostas contra o limite de um covenant

Na comparação de uma solicitação de crédito, `covenant-proposals-v1` (`lib/finance/covenant-proposals.mjs`) põe cada proposta contra
uma cláusula registrada de dívida sobre EBITDA. O limite vem do registro; EBITDA e dívida atual são os que a pessoa informa, porque a
definição contábil é a do contrato, e a última medição aparece ao lado. A queda do EBITDA é opcional e vale também para o índice de hoje.

- **Dívida bruta:** sobe com o valor da proposta e desce com o saldo da operação que ela quita.
- **Dívida líquida:** a conta mostra o extremo em que todo o valor novo sai do caixa. Dinheiro mantido em caixa não a altera, e pagar
  dívida com caixa também não a reduz.
- A comparação com o limite é feita em centavos, antes de arredondar o índice.
- Proposta em outra moeda, ou sem moeda informada, fica sem conta, aqui e na concentração por instituição.
- A operação quitada vem marcada quando a solicitação nasceu de um contrato e a carteira tem uma única operação dele com saldo. A
  pessoa pode trocar, e a tela diz de onde veio a marcação.
- Cláusula que não é dívida sobre EBITDA nem cobertura de juros é citada como fora da conta. Nada é gravado e nada conclui conformidade.

Para cobertura de juros (EBITDA sobre despesa financeira), a conta é a de `coverage-proposals-v1` (`lib/finance/coverage-proposals.mjs`):

- a pessoa informa EBITDA, despesa financeira e o período dos dois (trimestre, semestre ou 12 meses). O período não é presumido;
- cada proposta soma os juros dos seus primeiros meses, na mesma quantidade, pelas parcelas de `proposal-cashflow-v1`. No pagamento
  único entram os juros que correram, mesmo sem pagamento no período;
- proposta em CDI usa um CDI anual constante. O campo vem com o último lido do Banco Central, quando há, e pode ser trocado; sem CDI,
  só essas propostas ficam sem conta;
- proposta em IPCA fica sem conta aqui: se a correção da dívida é despesa financeira, quem diz é o contrato do covenant;
- os juros da operação quitada saem da despesa quando a pessoa os informa. Tarifas, tributos e rendimento do caixa ficam fora.

Quem aprova vê o mesmo na seção "Efeito na dívida" do pedido: a dívida com a instituição antes e depois da proposta e, sob demanda, a
conta do covenant. As duas usam uma resposta só sobre a operação quitada.

## Composição e cobertura em dois momentos

A aba "O que mudou" do Digital Twin e a consulta `get_twin_changes` do agente mostram também a participação por indexador,
instituição, prazo final e, no grupo, entidade, antes e agora (`twin-composition-changes-v1`). Os dois lados passam pelo motor
da aba Estrutura, com o cadastro como estava em cada momento: `fin_facility_history` guarda instituição, vencimento e versão
do cronograma.

Na Central, "O que mudou" usa a mesma comparação nos últimos 7 dias e diz a natureza de cada linha: mercado, dívida, dados, análise,
decisão ou resultado. Operação que entrou conta uma vez, mesmo com saldo novo. Se a comparação não puder ser lida, a tela diz que faltou.

A fila "Para resolver" sai por urgência, prazo ou valor (`lib/finance/resolution-order.mjs`), à escolha da pessoa. Por valor, cada bloco tem
uma natureza, uma moeda e um horizonte: efeito calculado nas parcelas, valor pedido para aprovação, fatos da carteira e saldo das operações
envolvidas. Blocos não se comparam e não há nota geral. Item sem valor ou sem prazo fica num bloco próprio, dito como falta.

Operação que termina em 90 dias aparece na fila e no relatório executivo com o que ainda se deve, o que vence no último dia e em que pé
está a substituição (`lib/finance/operation-endings.mjs`): solicitação criada a partir do contrato, renovação iniciada ou nada registrado. Se
a renovação do contrato já está na fila, o texto entra na linha dela. O valor do último dia só sai de cronograma que fecha com o saldo, ou do
saldo inteiro quando a operação é declarada em parcela única. A tela não supõe que falte plano: quitar com o próprio caixa não fica registrado aqui.

Os prazos da substituição são lidos contra o vencimento da dívida (`lib/finance/refinancing-timeline.mjs`). Enquanto a solicitação espera
resposta, a tela diz quantos dias há entre o prazo dado às instituições e o vencimento. Prazo que vai até o vencimento ou passa dele não conta
como substituição em andamento: a Central, o relatório e o agente pedem atenção. Com propostas recebidas, a solicitação mostra quais
instituições estimam uma contratação que só terminaria depois do vencimento, contada de hoje, e quais não informaram esse prazo. O aviso não
impede a escolha, não muda a comparação e não estima quanto aprovar ou contratar deveria levar.

Operação ativa que já passou do vencimento final, ou cuja substituta contratada já começou, continua somando na dívida até alguém confirmar
(`lib/finance/operation-leftovers.mjs`). A substituta vem dos registros: solicitação criada a partir do contrato, decisão, contrato e operação.
A Central, a Carteira, o relatório e o agente dizem o que o registro mostra e pedem a quitação, o saldo que ficou ou a correção do prazo;
nada é encerrado sozinho nem chamado de atraso. Saldo registrado do início da substituta em diante encerra o aviso da troca. Com várias
operações no mesmo contrato, o texto diz que é preciso conferir qual saiu. Se a leitura falhar, a tela diz que não verificou.

Depois da quitação, a operação sai do saldo, do calendário e dos cenários, e o registro diz o que ainda falta. O pagamento da quitação só é
cobrado quando o último saldo é zero, foi registrado há menos de um ano e o principal lançado não chega ao saldo anterior (`missingPayoff`):
a data e o principal sugeridos saem desses dois saldos, e juros e encargos ficam em branco. Contrato de crédito vigente com operação encerrada
e nenhuma ativa ou prevista pede o encerramento no lugar da renovação ou de uma operação nova (`lib/finance/settled-contracts.mjs`); operação
cancelada não conta como dívida quitada. Encerrar a operação abre o painel dela com esses passos. A pessoa registra o pagamento e encerra o
contrato; nada é lançado nem encerrado sozinho.

Registro no nível do grupo é o que não tem uma empresa específica. Cláusulas, garantias e contratos do grupo entram nos prazos do calendário
de cada empresa, marcados (`entityOrGroup`); solicitações, tarefas e aprovações seguem o filtro. Dívida do grupo não entra na conta de nenhuma:
Central, Twin, calendário, Instituições, Carteira, plano de caixa e relatório executivo dizem quanto ficou fora, por moeda, com o caminho
para a visão do grupo (`lib/finance/group-level-debt.mjs`). No agente e nas investigações, `get_company_context`, `get_facilities`,
`get_debt_concentration` e `project_liquidity_position` devolvem a mesma frase como lacuna. Ela fala do escopo, não do cálculo da empresa:
não deixa uma etapa parcial nem incomparável (`ownGaps`).

As unidades (filiais) de uma empresa seguem a mesma regra: a dívida, os pagamentos e as tarifas de uma unidade são lidos nela, e as telas
da empresa dizem o que ficou fora, com o nome da unidade (`unit_level`). A Carteira soma a empresa e as unidades, e o aviso leva a ela. No
calendário, os prazos das unidades entram com o nome delas; as parcelas não, porque os totais são só da empresa.
Covenants seguem a regra dos prazos: a cláusula de uma unidade aparece em toda leitura da empresa, com o nome da unidade,
porque medição não se soma. A simulação é diferente: usa a dívida de quem tem a cláusula. Por isso Cenários e o agente só calculam as da
empresa e do grupo, e apontam as das unidades com o caminho para o cenário na unidade (`unit_clauses`).

Em **Qualidade dos dados**, na visão do grupo, essas operações aparecem listadas com o caminho para escolher a empresa. Não contam como
pendência: uma dívida pode ser mesmo do grupo. Ao mudar a empresa de uma operação, o formulário avisa que o contrato vinculado não a acompanha e,
se ele também estiver no nível do grupo, deixa passá-lo junto; essa atribuição do contrato é feita uma única vez.

- A participação é sobre o saldo conhecido de cada momento, por moeda. Grupo com saldo desconhecido em um dos lados fica
  "não comparável".
- O prazo final é contado de cada data, então muda também com a passagem do tempo.
- A cobertura diz quais operações passaram a ter cada dado, quais deixaram de ter e quais entraram sem ele. Operação encerrada
  não conta como lacuna resolvida.

As parcelas de principal a vencer têm conta própria (`twin-installment-changes-v1`). `fin_facility_repayments` guarda todas as
versões do cronograma, imutáveis, e `fin_facility_history` diz qual valia em cada momento, então a agenda passada se comprova.

- Os dois lados usam os mesmos prazos, contados da data de corte: a passagem do tempo sozinha não aparece como mudança.
- Cada diferença diz de qual operação vem: entrou, saiu, teve o cronograma revisado ou passou a ter um. Esta última é dado novo,
  não dívida nova.
- Principal previsto que venceu entre os dois momentos é dito à parte, sem afirmar que foi pago.
- Operação sem cronograma fica fora e é contada. Sem nenhum cronograma em um dos lados, não há diferença a mostrar.
- A escada da aba "Vencimentos" continua só para hoje: ela confere cada cronograma com o saldo, e a comparação não.

## Cenário guardado e os registros de hoje

`GET /api/finance/economic-scenarios/saved-changes?organization_id&legal_entity_id` diz, para cada cenário guardado da
entidade, quais operações, contratos, pagamentos e covenants mudaram desde os registros que o cálculo usou. O momento de
partida é o da gravação, ou o fim da data de corte quando ela é anterior (`lib/finance/saved-scenario-changes.mjs`). A
comparação é a mesma do Digital Twin (`twin-changes-v1`), com uma leitura só das fontes para todos os cenários.

Nada é recalculado, e a tela não afirma que o resultado mudou: isso só se sabe reabrindo. Taxas de mercado e propostas
recebidas não entram na conferência, e a tela diz isso. Fonte não lida aparece como não conferida, nunca como "sem mudança".

Uma investigação só com cálculos de cenário, sem plano, é um **cenário guardado**: tem situação própria na trilha e na lista, e
não aparece como falta de plano. Na Central ela só entra na fila quando a conferência acha registro mudado, com a ida para
calcular de novo. Conferência que falhou é dita, sem criar pendência. Ao guardar o cenário refeito, a pessoa pode marcar que ele
continua do anterior: o anterior é consolidado antes (o banco só liga a um registro consolidado) e o novo leva `supersedes_id`.

O mesmo aviso acompanha os planos de caixa guardados na solicitação e no pedido de aprovação (`economic-scenarios/cash-plans`),
com o estresse e a folga das entradas gravados no plano. Se a conferência falha, o plano continua legível e a tela diz isso.
