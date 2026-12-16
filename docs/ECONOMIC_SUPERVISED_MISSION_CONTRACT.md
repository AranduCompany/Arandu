# Contrato de missão supervisionada (ARA-43)

Status: **M2 — CI validado no head da PR #460 (run `49145399681`)** (migration `docs/supabase-financial-economic-missions.sql`, RPCs `fin_economic_mission_*`, rota `/api/finance/economic-missions`, painel na tela de impacto). Migration **não aplicada** em Demo nem Production; nenhuma capacidade hospedada é declarada. A seção 8 descreve a fronteira de confiança e a seção 9, o mapeamento entre esta especificação e o que opera.

Referências: `docs/ARANDU_AUTONOMOUS_ECONOMIC_INTELLIGENCE.md` (ciclo evento → exposição → impacto → cenário → missão → verificação), `docs/ECONOMIC_TWIN_DI_ADR.md`, `docs/ECONOMIC_INTEGRATED_READING.md` (leitura que a missão consumirá), `docs/FINANCIAL_PRODUCT_BOUNDARIES.md`.

## 1. Escopo

Uma missão é um trabalho **interno e reversível** que o Arandu prepara, mas que só avança com aprovação humana explícita. Ela pode:

- reunir fontes e recalcular a leitura econômica;
- propor uma ação interna (ex.: revisão de dívida);
- criar uma tarefa interna, após aprovação;
- verificar o efeito interno da tarefa.

Ela **não** pode, em nenhuma versão deste contrato:

- movimentar recursos financeiros, pagar, transferir ou liquidar;
- assinar, enviar contrato ou comunicação a terceiros ou a instituições externas;
- tomar decisão material automaticamente, nem recomendar individualmente uma instituição ou instrumento;
- alterar dados de origem (contratos, saldos, premissas) fora do registro de proveniência.

Esses bloqueios não dependem de feature flag: são invariantes do contrato.

## 2. Campos obrigatórios da missão

| Campo | Conteúdo | Regra |
|---|---|---|
| `mission_id` | identificador da missão | UUID gerado no servidor |
| `delegator` | usuário que delegou (identidade do JWT) e papel | nunca aceita do corpo da requisição; sempre vinculada ao token |
| `organization_id` / `entity_id` | escopo de organização e entidade | RLS e autorização de entidade em toda leitura e escrita |
| `source_analysis` | referência à leitura econômica usada (snapshot, premissas, versão da fonte, instante de captura) | sem look-ahead: fonte capturada após o corte não estabelece conhecimento do corte |
| `approved_version` | versão da proposta que o humano aprovou (hash do conteúdo) | aprovação se aplica só a essa versão |
| `scope` | exposições, contratos e período cobertos | explícito; fora do escopo é recusado |
| `allowed_action` | ação interna permitida (lista fechada por tipo) | ações externas, financeiras ou de assinatura são recusadas por construção |
| `idempotency_key` | chave fornecida pelo cliente ou derivada do evento + versão | repetição com a mesma chave devolve o mesmo resultado, sem efeito duplicado |
| `expires_at` | validade da aprovação e da missão | após expirar, nenhuma ação é executada sem nova aprovação |
| `revocation` | estado e quem revogou, com instante | revogação prevalece sobre aprovação ainda válida no tempo |
| `revalidation` | verificação de que a fonte, a versão e o escopo continuam válidos imediatamente antes da execução | se mudaram, a missão volta para revisão |
| `state` | ver seção 3 | transições fechadas |
| `completion_evidence` | o que comprova a conclusão (registro criado, id da tarefa, leitura de verificação) | sem evidência, não há conclusão |
| `reconciliation` | registro do que foi efetivamente feito após falha parcial | obrigatório quando a execução não termina de forma limpa |

## 3. Estados e transições

```
proposta ──► aguardando_aprovação ──► aprovada ──► executando ──► executada ──► verificada
    │                 │                  │             │                          │
    │                 ├──► rejeitada     │             ├──► falha_parcial ──► reconciliada
    │                 │                  │             │
    └──────────────────────────────────► revogada / expirada (de qualquer estado não terminal)
```

- `aprovada` só vale para a `approved_version` e até `expires_at`.
- `executando` exige revalidação imediatamente antes; se a revalidação falhar, a missão volta a `aguardando_aprovação`.
- `falha_parcial` não é reexecutada às cegas: passa por `reconciliada` (ler o que existe, comparar com a intenção, registrar) antes de qualquer nova tentativa.
- `verificada` exige leitura posterior do efeito interno, não apenas o retorno da execução.

## 4. Primeiro caso: mudança de CDI

Gatilho: observação nova da série oficial de DI (ARA-24) que altera a leitura do CDI acumulado.

1. **Evento**: nova observação ingerida; registro com instante de captura.
2. **Exposição**: leitura integrada (`projectEconomicImpactReading`) recalculada sobre o snapshot do twin, com premissas explícitas.
3. **Impacto**: variação do serviço da dívida por exposição elegível; contratos incompletos ficam fora, listados com motivo.
4. **Proposta**: revisão interna de dívida (texto e números rastreáveis à leitura). Nenhuma ação externa.
5. **Aprovação**: humano do escopo aprova a versão exibida. Aprovação de versão anterior é recusada.
6. **Tarefa interna**: criada apenas após aprovação válida, com `idempotency_key`.
7. **Verificação**: leitura posterior confirma que a tarefa existe e que a leitura usada continua a mesma (ou registra a divergência).

## 5. Testes exigidos antes de qualquer implementação

Positivos: ciclo completo do primeiro caso com dados sintéticos.

Negativos e adversariais (todos devem falhar fechado):

- usuário de outra organização ou de entidade não autorizada;
- entrada inválida ou tipo de ação fora da lista fechada;
- fonte indisponível, resposta truncada ou fonte posterior ao corte;
- aprovação obsoleta (versão diferente), aprovação expirada e aprovação revogada;
- revogação concorrente com execução;
- repetição da mesma `idempotency_key` (zero efeito duplicado);
- falha parcial e reconciliação;
- texto de fonte ou de usuário tentando instruir a missão (prompt injection) sem efeito sobre o escopo.

Os testes de RLS e isolamento multi-tenant seguem o padrão existente; nenhum papel privilegiado novo é introduzido.

## 6. Critério de maturidade

Estado atual: M2 no head da PR #460. O CI do push do squash falhou no run `49153919114`. O CI da main passou posteriormente no run `49288915068`, SHA `56c50d56`. M3 exige validação hospedada e M4 exige validação de release. Não há elevação por causa de blocker externo. Pilot e Production não recebem missões antes de validação de release.

## 7. Limitações declaradas

- Só existe a ação `create_internal_review_task` (tarefa interna em `fin_tasks`). Nenhum efeito externo, movimentação ou renegociação.
- Não há cálculo de covenant nem de fluxo de caixa; a proposta só usa o que a leitura integrada calcula.
- **Disparo automático só propõe.** Além do pedido manual, o motor da seção 10 cria propostas a partir de eventos materiais do monitor DI (#461). Ele nunca aprova nem executa. A origem gravada diz qual dos dois caminhos criou a missão (`origin_kind`, `origin.provenance.trigger`).
- O motor só cobre o CDI (evento `di_material`). Outras séries e outros tipos de missão não têm disparo automático.
- A leitura recalculada só se reproduz no mesmo `as_of`.
- A atestação exige a chave de serviço no servidor. Sem ela, a API recusa propor e executar (503); não há modo degradado.

## 8. Fronteira de confiança: origem atestada pelo servidor

O banco não aceita leitura, plano nem fingerprint vindos do cliente.

- Depois de recalcular a leitura, o servidor grava em `fin_economic_mission_attestations` uma atestação de uso único que vence em 2 minutos. Ela fica vinculada ao usuário da sessão verificada, à organização, à entidade, ao `as_of` e ao fingerprint. Na proposta, guarda também o plano e as premissas declaradas; na execução, guarda a missão, a versão e o hash do plano aprovado.
- Só `service_role` grava e lê essa tabela e executa `fin_economic_mission_attest_*`. Um usuário autenticado não tem `select`, `insert` nem `execute` nessas funções.
- `fin_economic_mission_propose(p_attestation)` e `fin_economic_mission_claim(p_mission, p_attestation, …)` rodam com o JWT do usuário. Papel, escopo de entidade, segregação, estado, versão e hash continuam sendo conferidos ali.
- A atestação é recusada (`mission attestation invalid`), sem nenhuma mudança, quando:
  - é de outro usuário, de outra missão, organização ou entidade;
  - é de outra versão ou de outro plano aprovado;
  - já foi consumida ou está vencida.
- A missão registra a evidência usada (`proposal_attestation`, `execution_attestation`, `origin.attestation`), e a evidência final da tarefa também a inclui.
- Na origem, cada coisa fica separada: o dado observado (série SGS 12 e contratos), as premissas humanas (choque, janela, feriados, premissas de contrato, limiar e sua fonte), o cálculo do servidor, a inferência (plano determinístico) e a decisão (humana, pendente).
- Prazo no momento do efeito: a lease não prolonga a aprovação. Se a aprovação vence entre `claim` e `perform` e ainda não há efeito, a missão vai para `expired` (`approval_expired_before_effect`) sem criar nada. Um efeito que já ocorreu é reconciliado pela `effect_key` e verificado, sem criar outro.
- Revogação concorrente: revogar uma missão já reivindicada é recusado (`mission in execution`); revogar antes da reivindicação encerra a missão, e a execução seguinte é recusada.

Prova com PostgreSQL e PostgREST reais em `scripts/test-economic-missions-api.mjs`. O teste roda no job `database` do CI, com o binário oficial do PostgREST fixado por hash. Prova em SQL em `tests/database/financial-economic-missions.sql`, seções 14 e 15.

## 9. Mapeamento para o implementado

| Especificação | Estado em `fin_economic_missions` |
|---|---|
| proposta / aguardando_aprovação | `proposed` (a proposta já nasce aguardando decisão) |
| aprovada | `approved` (vale para `approved_plan_hash` e até `approval_expires_at`) |
| executando | `executing` (lease + `fence`) |
| executada | `verifying` (tarefa criada, ainda não lida) |
| verificada | `completed` (exige `task_id` e `evidence`) |
| rejeitada | `rejected` |
| revogada / expirada | `cancelled` com `approval_revoked`; `expired` |
| falha_parcial → reconciliada | lease vencido em `executing`/`verifying` é retomado; o efeito é reconciliado pela `effect_key` antes de qualquer nova tentativa, sem duplicar. Efeito divergente vira `failed` (`effect_not_verified`) |

Desvio consciente: quando a revalidação falha (leitura mudou, plano mudou após aprovação), a missão vai para `blocked` e uma nova proposta é exigida, em vez de voltar a aguardar aprovação. Assim, a aprovação nunca é reaproveitada para outro contexto econômico. Missão `blocked`, `rejected`, `cancelled`, `expired`, `failed` e `completed` é terminal.

Cobertura dos testes da seção 5: `tests/database/financial-economic-missions.sql`, `tests/database/economic-mission-concurrency.mjs` (inclui revogação concorrente com execução), `tests/unit/procurement/economic-mission-*.test.mjs`, `tests/e2e/finance-economic-missions.spec.js`. Texto de fonte ou de usuário não altera escopo: a ação vem de catálogo fechado validado no banco e o plano aprovado é o do hash.

## 10. Motor de missões: evento material vira proposta (Frente A)

Fluxo: captura oficial SGS 12 → monitor DI (`di_material`) → `fin_economic_mission_intake_next` → missão `proposed` com `origin_kind='policy'` → decisão humana → execução interna → verificação. Migration: `docs/supabase-financial-economic-mission-engine.sql`. Rollback: `docs/rollback/supabase-financial-economic-mission-engine.rollback.sql`, que volta a `financial-di-monitor-1`. Ordem da cadeia: `financial-di-captures-1` → `financial-economic-missions-1` → `financial-di-monitor-1` → `financial-economic-mission-engine-1`.

**Identidade operacional.** O job `economic_missions` do cron `sgs` roda depois do monitor, com lease e fencing de `fin_job_begin`. A função exige `auth.uid()` nulo e a lease válida do job, e só `service_role` a executa. A missão não tem `proposed_by`. Ela registra:
- `proposed_by_job` e `intake_run`;
- `policy_event_id` e `policy_authorized_by`, o administrador que assinou a política;
- `source_event_id`.

Não existe usuário humano inventado. A chave de serviço só aciona a fila: todas as validações rodam no banco.

**Autorização de propostas, separada do monitoramento.** Monitorar não autoriza propor. Sem autorização, o evento material é registrado como `skipped_not_authorized` e nenhuma missão nasce.
- `fin_economic_mission_authorize_proposals(org, entidade, ativa, esperado)` grava um evento `mission_proposal_authorization` com o JWT de um administrador do grupo (escopo `debt_service_review:di`, `grants=propose_only`). Desligada por padrão; versionada pelo `esperado` (versão obsoleta: conflito); revogável. A rota é `POST economic-missions/autopropose`; o estado, `GET economic-missions?authorization=proposals`.
- Políticas de monitoramento antigas não concedem nada. Só valem eventos cuja captura é posterior à autorização: não há retroatividade.
- A missão guarda `proposal_authorization_id` e `proposal_authorized_by`; a origem registra a autorização. Autor que deixa de ser administrador do grupo invalida a autorização.
- Revogar fecha como `blocked` (`proposal_authorization_revoked`) as missões automáticas abertas (`proposed`/`approved`) e impede novas. Uma autorização renovada não revalida missões antigas: na reivindicação, a autorização vigente precisa ser a mesma da proposta.

**Proposta não é autorização.**
- A decisão continua em `fin_economic_mission_decide`, com JWT humano e papel `admin` ou `finance_manager`. O sistema (sem `auth.uid()`) não aprova.
- A política autoriza propor; não autoriza aprovar nem executar.
- Quem assinou a política pode aprovar uma missão automática. Ele aprovou um limite, não aquela proposta. A segregação proponente ≠ aprovador continua valendo para missões manuais.

**Integridade do evento.** O evento não é copiado às cegas. O banco confere antes de propor:
- O evento é do monitor, com `status=material`.
- A captura existe, e o hash, o instante e a captura anterior batem.
- O limite gravado é o da política.
- Cada exposição pertence à organização e à entidade, com o contrato e a versão contratual registrada até a captura.
- Pelo menos uma exposição alcança o limite.
- A entidade está ativa, com comprador `BUYER`.
- A política é a vigente e está habilitada, e quem a assinou ainda é administrador de grupo.

Qualquer falha gera `rejected_evidence` ou `skipped_policy_*` no registro `fin_economic_mission_intake`, sem missão. O plano é montado no banco, de forma determinística, e guarda a captura, a captura anterior e o evento de origem. A leitura original continua no evento; a missão é uma nova leitura derivada dele.

**Robustez da fila.** Cada evento é processado num bloco isolado. Erro inesperado grava `failed` com o SQLSTATE e `next_attempt_at` com espera exponencial (até 60 minutos); na quinta tentativa, `dead`, sem nova retentativa. A fila segue para os demais eventos, e o job termina como falha parcial (`intake_partial_failure`), com contagem de cada desfecho.

**Identidade e deduplicação.**
- `dedup_key` é o sha256 de organização, entidade, tipo, captura, política, exposições ordenadas e ação.
- Repetição técnica: o índice único do monitor impede um segundo evento para a mesma captura. Um reprocessamento, por exemplo depois de perder o registro de admissão, resulta em `duplicate` e aponta a mesma missão.
- Nova captura (revisão da fonte ou observação nova) gera novo evento:
  - missão aberta `proposed`/`approved`: é encerrada como `blocked` (`superseded_by_new_event`) e o motor propõe outra. O plano e a aprovação antigos ficam intactos e nunca são reaproveitados.
  - missão em `executing`/`verifying`: o evento fica `deferred` e volta à fila em 5 minutos.

**Ciclo de vida antes do efeito.** Na primeira reivindicação de uma missão automática, `p_attestation` deve ser nulo. O banco revalida e, se algo mudou, bloqueia sem efeito. Avaliações sem materialidade não invalidam o plano:
- política trocada ou pausada: `policy_changed_after_proposal`;
- autor sem papel de administrador: `policy_revoked`;
- autorização de propostas revogada ou renovada: `proposal_authorization_revoked`;
- novo evento material depois da origem, ou facility, saldo, histórico ou versão contratual da entidade registrado depois da captura: `economic_context_changed`.

Aprovação vencida, plano alterado e expiração no efeito seguem as seções 3 e 8.

**Prioridade (`mission-priority-v1`).** A faixa vem do múltiplo do limite da política:
- alta: 10 vezes ou mais;
- média: de 3 a 10 vezes;
- base: abaixo de 3 vezes.

Os fatores gravados são impacto, limite, múltiplo, percentual sobre o saldo elegível, horizonte, exposições materiais, lacunas de cobertura e confiança. Não há nota composta nem peso escondido. A fila ordena por faixa, depois magnitude, depois antiguidade. Missões manuais não têm faixa e aparecem depois. Limitação: a prioridade mede só magnitude relativa ao limite; não mede urgência de vencimento nem covenant.

**Central de decisões.** Na tela de impacto, o cartão "Decisões pendentes" lista as propostas em todas as entidades visíveis, sob RLS (`GET economic-missions?queue=decisions`). Cada missão mostra:
- origem (automática ou manual), evento e política, e quem autorizou a política;
- prioridade e seus fatores;
- as sete etapas, sempre distintas: evento detectado, risco estimado, recomendação, missão proposta, ação aprovada por pessoa, efeito executado, resultado verificado.

**Fora do escopo.** O motor não faz transferência, pagamento, contratação, envio de proposta a instituição, renegociação, mudança contratual, mudança de permissão nem autoaprovação. Ele não executa código, ferramenta ou comando arbitrário.

**Provas.**
- `tests/database/financial-economic-mission-engine.sql`: material → uma missão; abaixo do limite → nenhuma; recuperação; sistema, visualizador e outro tenant não aprovam; atestação recusada em missão automática; revisão não altera plano aprovado; adiamento; contexto alterado; política revogada e desativada; cinco formas de evidência incompatível; isolamento; monitoramento sem autorização de propostas; autorização sem retroatividade; revogação e renovação; avaliação irrelevante sem supersessão; evento problemático com retentativa delimitada.
- `tests/database/economic-mission-engine-concurrency.mjs`: lease exclusiva, seis processadores concorrentes, interrupção sem resíduo.
- `scripts/test-economic-missions-api.mjs`, passos "motor:": PostgREST real, da captura à tarefa verificada.
- `tests/unit/procurement/economic-mission-intake.test.mjs` e `economic-mission-engine-copy.test.mjs`.
- `tests/e2e/finance-economic-missions.spec.js`: central de decisões.

Instalação limpa, upgrade e rollback com regressão ficam em `scripts/test-database.sh` (passo 27, três bancos).

Estado: M2 no head da PR #462 (run `49169235281`, quatro gates e Demo integration). As PRs #460, #461 e #462 estão integradas. O schema hospedado da Demo está em `financial-demo-pool-integrity-1`. A jornada material e o rollout hospedados permanecem pendentes.

## 11. Missão de divergência de pagamento (ARA-52) e rollback

Segunda categoria, `payment_divergence_review`: origem em etapa reproduzida `get_payment_divergences`, plano `payment-divergence-mission-v1`, único efeito = tarefa interna de revisão. Migration `docs/supabase-financial-divergence-missions.sql` (marcador `financial-divergence-missions-1`); rollback `docs/rollback/supabase-financial-divergence-missions.rollback.sql`, que volta ao marcador `financial-economic-investigation-origins-1`. A diferença é aritmética, não irregularidade: não afirma fraude, cobrança indevida nem economia, e o resultado econômico da categoria não tem metodologia de medição.

**Rollback e histórico.** O rollback recusa (`divergence missions exist; preserve history before rollback`) se existir qualquer missão da categoria, em qualquer estado. Ele nunca apaga histórico. Com missões existentes:

1. Não force o rollback nem apague linhas para passá-lo.
2. Preserve antes: exporte, com o procedimento de backup do ambiente, `fin_economic_missions` da categoria, seus `fin_events` (`entity_type='economic_mission'`), as tarefas ligadas (`task_id`) e as atestações de leitura. Registre onde ficou e quem custodia.
3. Prefira não reverter: o código anterior ignora a categoria, mas o CHECK de `kind` só aceita as duas categorias enquanto a migration está aplicada. Reverter só com decisão explícita do proprietário.
4. Se a reversão for decidida e o histórico preservado, a remoção das linhas da categoria é decisão humana separada, nunca automática, e fora deste rollback.
