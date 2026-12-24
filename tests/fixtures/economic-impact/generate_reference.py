#!/usr/bin/env python3
"""Referência financeira independente para o impacto DI no serviço da dívida (ARA-27).

Gera reference-cases.json com resultados calculados em aritmética decimal de 80 dígitos,
sem reutilizar nenhum código do motor JavaScript. Casos sintéticos: nenhum dado real.

Convenções (declaradas no JSON e espelhadas pelo motor):
  * DI anual -> diário: (1 + A)^(1/252) - 1, arredondado a 8 casas (meio para cima).
  * Período: dias de calendário de d_k (inclusive) a d_{k+1} (exclusive); conta dias úteis
    (seg a sex) fora do calendário declarado.
  * Fator do período: produto de (1 + CDI_diário x percentual/100) e de (1 + spread diário)
    em cada dia útil; taxa efetiva do período = fator - 1 (exata, sem arredondar).
  * PRICE com taxas por período: parcela constante P / A0, A_k = (1 + A_{k+1}) / (1 + r_{k+1}).
  * SAC: amortização P/n; bullet: pagamento único do saldo composto no vencimento.

Execução: python3 tests/fixtures/economic-impact/generate_reference.py
"""
import json
import pathlib
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP, getcontext

getcontext().prec = 80
D = Decimal
CENT = D("0.01")
DAILY = D("0.00000001")
HERE = pathlib.Path(__file__).resolve().parent


def q(value, unit):
    return value.quantize(unit, rounding=ROUND_HALF_UP)


def annual_to_daily(annual_fraction):
    """Raiz 252 exata, arredondada a 8 casas (meio para cima), como o motor declara."""
    return q((D(1) + annual_fraction) ** (D(1) / D(252)) - D(1), DAILY)


def add_months(start, months):
    year = start.year + (start.month - 1 + months) // 12
    month = (start.month - 1 + months) % 12 + 1
    return date(year, month, start.day)


def business_days(start, end, holidays):
    count = 0
    cursor = start
    while cursor < end:
        if cursor.weekday() < 5 and cursor.isoformat() not in holidays:
            count += 1
        cursor += timedelta(days=1)
    return count


def reference(case):
    principal = D(case["principal"])
    n = case["term_months"]
    start = date.fromisoformat(case["start_date"])
    holidays = set(case.get("holidays", []))
    percentage = D(case["percentage"]) / D(100)
    spread_daily = annual_to_daily(D(case["spread_pct_year"]) / D(100))

    def period_rates(annual_di_pct):
        di_daily = annual_to_daily(D(annual_di_pct) / D(100))
        rates, days_list = [], []
        for k in range(n):
            d0, d1 = add_months(start, k), add_months(start, k + 1)
            days = business_days(d0, d1, holidays)
            factor = D(1)
            for _ in range(days):
                factor *= D(1) + di_daily * percentage
            spread_factor = (D(1) + spread_daily) ** days
            rates.append(factor * spread_factor - D(1))
            days_list.append(days)
        return rates, days_list

    def schedule(rates):
        system = case["system"]
        balance = [principal]
        installments, interests = [], []
        if system == "price":
            annuity = [D(0)] * (n + 1)
            for k in range(n - 1, -1, -1):
                annuity[k] = (D(1) + annuity[k + 1]) / (D(1) + rates[k])
            payment = principal / annuity[0]
            for k in range(n):
                interests.append(balance[k] * rates[k])
                balance.append(payment * annuity[k + 1])
                installments.append(payment)
        elif system == "sac":
            amort = principal / n
            for k in range(n):
                interests.append(balance[k] * rates[k])
                balance.append(balance[k] - amort)
                installments.append(amort + interests[k])
        elif system == "bullet":
            growth = D(1)
            for k in range(n):
                growth *= D(1) + rates[k]
                interests.append(D(0))
                balance.append(principal * growth)
                installments.append(D(0))
            interests[-1] = balance[n] - principal
            installments[-1] = balance[n]
        else:
            raise ValueError(system)
        return installments, interests

    out = {}
    for label, di in (("baseline", case["baseline_annual_di_pct"]), ("alternative", case["alternative_annual_di_pct"])):
        rates, days = period_rates(di)
        installments, interests = schedule(rates)
        out[label] = {
            "installments": [str(q(x, CENT)) for x in installments],
            "interest": [str(q(x, CENT)) for x in interests],
            "installments_total": str(q(sum(installments, D(0)), CENT)),
            "interest_total": str(q(sum(interests, D(0)), CENT)),
            "business_days": days,
            "period_rates": [str(q(r, D("0.00000001"))) for r in rates],
        }
    out["delta_installments_total"] = str(q(D(out["alternative"]["installments_total"]) - D(out["baseline"]["installments_total"]), CENT))
    out["delta_interest_total"] = str(q(D(out["alternative"]["interest_total"]) - D(out["baseline"]["interest_total"]), CENT))
    return out


def base_case(**over):
    case = {
        "principal": "2500000.00",
        "term_months": 12,
        "start_date": "2026-12-01",
        "system": "price",
        "holidays": [],
        "percentage": "100",
        "spread_pct_year": "2.0000",
        "baseline_annual_di_pct": "13.4246",
        "alternative_annual_di_pct": "13.4246",
        "category": "cdi_constante",
        "description": "",
    }
    case.update(over)
    return case


cases = []
# Matriz principal: sistema x horizonte x choque (CDI constante = choque zero).
shocks = {"constante": "0.0000", "positivo_1pp": "1.0000", "positivo_3pp": "3.0000", "negativo_2pp": "-2.0000"}
for system in ("price", "sac", "bullet"):
    for term in (6, 12, 36):
        for shock_label, shock in shocks.items():
            base = "13.4246"
            alt = str(round(float(base) + float(shock), 4))
            cases.append(base_case(
                system=system, term_months=term,
                alternative_annual_di_pct=alt,
                category="choque" if shock_label != "constante" else "cdi_constante",
                description=f"{system} {term}m, {shock_label}",
            ))
# Casos especiais: saldo parcial, calendário com feriados, spread zero, datas distintas, extremos.
cases += [
    base_case(principal="1234567.89", category="saldo_parcial", description="saldo parcial com centavos", alternative_annual_di_pct="14.4246"),
    base_case(principal="987654.32", term_months=24, category="saldo_parcial", description="saldo parcial, 24 meses", alternative_annual_di_pct="11.4246", system="sac"),
    base_case(holidays=["2027-01-01", "2027-02-16", "2027-03-01"], category="calendario", description="feriados dentro do período", alternative_annual_di_pct="14.4246"),
    base_case(spread_pct_year="0.0000", category="spread", description="spread zero", alternative_annual_di_pct="14.4246"),
    base_case(start_date="2026-12-28", category="calendario", description="início no dia 28", system="sac", alternative_annual_di_pct="14.4246"),
    base_case(percentage="110", category="convencao", description="DI a 110% do CDI", alternative_annual_di_pct="14.4246"),
    base_case(principal="500000000000.00", category="extremo", description="R$ 5 bi, dentro do limite", alternative_annual_di_pct="14.4246"),
    base_case(principal="0.01", system="sac", term_months=12, category="extremo", description="principal de um centavo, SAC", expect_refusal=True),
    base_case(principal="2000000000000.00", category="extremo", description="acima do limite de representação", expect_refusal=True),
    base_case(baseline_annual_di_pct="0.0000", alternative_annual_di_pct="0.0000", category="cdi_zero", description="CDI zero nos dois cenários"),
]

for case in cases:
    if case.get("expect_refusal"):
        case["expected"] = {"refused": True}
    else:
        case["expected"] = reference(case)

payload = {
    "description": "Referência independente (decimal 80 dígitos) para impacto DI no serviço da dívida. Sintético, sem dados reais.",
    "conventions": {
        "daily_rate": "(1+A)^(1/252)-1 arredondado a 8 casas, meio para cima",
        "business_days": "seg-sex menos feriados declarados; período d_k inclusive a d_k+1 exclusive",
        "period_rate": "produto de (1+CDI_diario*percentual/100) e de (1+spread_diario) por dia util, menos 1, exato",
        "price": "parcela P/A0 com A_k=(1+A_k+1)/(1+r_k+1)",
        "sac": "amortizacao P/n, juros sobre saldo do inicio do periodo",
        "bullet": "pagamento unico do saldo composto no vencimento"
    },
    "cases": cases,
}
if __name__ == "__main__":
    (HERE / "reference-cases.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{len(cases)} casos gravados em {HERE / 'reference-cases.json'}")
