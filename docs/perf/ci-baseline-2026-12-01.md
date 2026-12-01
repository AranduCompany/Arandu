# Linha de base do CI — 01/12/2026 (antes da imagem oficial do Playwright)

Fonte: API do GitHub Actions, execuções `Arandu CI` de pull request mais recentes (12 execuções).
Medida: `run_s` = de `run_started_at` a `updated_at` da execução; `install_apt_s` = duração do passo
"Install browser system dependencies" de cada job de navegador (chromium, firefox, webkit, safari).

| run_id | sha | tentativa | conclusão | run_s | cancelados | falhas | install_apt_s (navegadores) |
|---|---|---|---|---|---|---|---|
| 46730767132 | 5346198 | 1 | failure | 81 | 0 | 5 | — |
| 46729657235 | 0d54bc7 | 1 | cancelled | 390 | 10 | 4 | 25, 98, 20, 257 |
| 46728531158 | 56e408f | 1 | cancelled | 717 | 3 | 4 | 21, 47, 43, 155 |
| 46726347414 | a43ee39 | 1 | success | 1056 | 0 | 0 | 51, 151, 31, 491 |
| 46719486383 | b85149b | 2 | cancelled | 477 | 7 | 4 | 281, 343, 35, 74 |
| 46718814465 | 3cb77bd | 1 | success | 973 | 0 | 0 | 54, 17, 25, 39 |
| 46717401733 | 62c9f8e | 1 | cancelled | 480 | 9 | 5 | 306, 59, 307, 316 |
| 46715318018 | f049a00 | 1 | cancelled | 679 | 7 | 5 | 42, 21, 32, 263 |
| 46713173612 | d7e4517 | 1 | cancelled | 684 | 6 | 5 | 519, 31, 340, 48 |
| 46712619148 | 80a17dd | 1 | failure | 1461 | 0 | 5 | 48, 22, 45, 18 |
| 46712341148 | c5f83c3 | 1 | cancelled | 310 | 9 | 5 | 40, 50, 182, 161 |
| 46730708004 | 48bbb0a | 2 | (em andamento) | — | — | — | 40, 23, 27 |

## Leitura

- O passo apt varia de 17 s a 519 s. Em 9 das 11 execuções concluídas, algum job de navegador passou de 100 s só nele.
- Execuções de pull request são canceladas pelo próximo push (concurrency `cancel-in-progress`): 6 a 10 jobs cancelados por execução com push concorrente.
- Execuções bem-sucedidas: 16 a 18 minutos de parede. Falhas e cancelamentos consomem o mesmo tempo sem entregar resultado.
- Causa recorrente de falha: timeout de espelho apt (`us-west-2.ec2.archive.ubuntu.com`) no passo de dependências, não testes.
