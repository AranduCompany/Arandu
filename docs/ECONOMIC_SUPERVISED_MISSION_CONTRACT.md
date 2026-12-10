# Contrato de missão supervisionada (ARA-43) — especificação

Status: **M0 — especificação**. Nada deste contrato existe em código, banco ou rota. Nenhuma capacidade de missão é declarada disponível. Este documento vem **antes** de qualquer persistência, conforme a diretriz §46 e a missão do Economic Digital Twin.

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

Esta especificação é M0. Para subir de maturidade, a ordem é: implementação com testes (M1), CI verde no HEAD exato (M2), hospedagem (M3) e validação de release (M4). Não há elevação por causa de blocker externo. Pilot e Production não recebem missões antes de validação de release.

## 7. Limitações declaradas

- Nenhuma persistência, rota ou interface de missão existe.
- Não há cálculo de covenant nem de fluxo de caixa; a proposta do primeiro caso só usa o que a leitura integrada calcula.
- A aprovação humana é uma exigência do contrato, mas o mecanismo de autenticação e registro de aprovação ainda não foi desenhado em código.
