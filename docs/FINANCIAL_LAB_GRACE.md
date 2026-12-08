# Carência de principal com juros pagos

O motor aceita `grace: { type: 'principal_interest_paid', months: g }` para PRICE e SAC prefixados. `termMonths` é o prazo **total**, incluindo os `g` períodos de carência; `1 ≤ g < termMonths`. Em cada período de carência o principal permanece inalterado e paga-se principal × taxa mensal efetiva, arredondado em centavos meio para cima. Depois, o motor existente amortiza o principal nos períodos restantes. Juros, amortização e pagamentos ficam separados; tarifas continuam à vista, fora das parcelas. Valor presente usa os períodos completos, incluindo a carência.

Os valores internos usam centavos e ponto fixo BigInt com 30 casas; taxas seguem os limites de representação do motor. O cronograma posterior mantém seus limites de resíduo e recusas. O total inclui juros pagos na carência, sem capitalização ou dupla contagem. As datas são períodos mensais abstratos: calendário, dias úteis e ajustes contratuais não são calculados. Não é CET, previsão ou quitação oficial.

Carência total, juros diferidos sem capitalização, pagamento único e taxas variáveis ou indexadas com carência são recusados. Não se infere CDI futuro. Sem `grace`, o comportamento anterior é preservado. A interface existente ainda não disponibiliza esta opção; consumidores devem informar explicitamente a modalidade e o prazo e apresentar as hipóteses. Cenários não são persistidos por este módulo.

A tolerância do total é de até um centavo por período mais um centavo, incluindo a carência: cada juro pago na carência difere do valor matemático em no máximo meio centavo; a suboperação conserva sua verificação própria. `residue` compara a última parcela amortizante à primeira parcela amortizante no PRICE, ou a última amortização à primeira no SAC; não compara com pagamentos de juros da carência.

Na comparação, a carência inserida pela empresa é uma hipótese comum, não altera a proposta e não interpreta o tratamento contratual dos juros. A proposta sem hipótese explícita continua sujeita à recusa anterior. O cronograma e o valor presente usam a mesma hipótese.

A liquidação integral estimada usa saldo após um período pago (ou início da operação), mais custo explicitamente informado. O confronto com parcelas futuras é nominal, sem desconto: não considera juros entre datas, tributos, multas omitidas nem valor oficial bancário. Pagamento único capitalizado é recusado.
