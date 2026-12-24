#!/usr/bin/env python3
"""Referência independente do benchmark de acontecimentos econômicos (ARA-31).

Lê a história oficial de 2025 e 2026 (sgs-2025-2026.json) e calcula, em aritmética decimal e sem nenhum código do Arandu:
  * quais mudanças aconteceram e em que dia (Meta Selic, CDI, IPCA e dólar);
  * de quanto foi cada mudança;
  * quanto ela pesa numa carteira sintética declarada abaixo;
  * de que lado do limite de materialidade cada dia fica.

Convenções que o motor também declara: taxa anual do CDI = (1 + diária)^252 - 1, com 4 casas; dólar comparado com a última cotação
de 30 dias antes; IPCA acumulado de 12 meses com 4 casas; meio para cima; cada período do contrato em IPCA arredondado ao centavo.

Execução: python3 tests/fixtures/economic-events/generate_reference.py
"""
import json
import pathlib
import sys
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP, getcontext

HERE = pathlib.Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE.parent / "economic-impact"))
from generate_reference import base_case, reference  # noqa: E402  referência do serviço da dívida em CDI, já independente

getcontext().prec = 60
D = Decimal
CENT, RATE4 = D("0.01"), D("0.0001")
q = lambda value, unit: value.quantize(unit, rounding=ROUND_HALF_UP) + 0  # + 0: não existe zero negativo
data = json.loads((HERE / "sgs-2025-2026.json").read_text(encoding="utf-8"))
day = date.fromisoformat

# Carteira sintética. Nenhum dado de empresa real.
USD_IN_HORIZON, USD_BEYOND = D("350000.00"), D("150000.00")
USD_LIMIT = D("60000.00")
IPCA_BALANCE, IPCA_SPREAD, IPCA_TERM = D("3000000.00"), D("6.5"), 18
CDI_BALANCE, CDI_SPREAD, CDI_TERM = "2500000.00", "2.0000", 12
SYSTEMS = ("price", "sac", "bullet")
IPCA_RELEASE_DAY = 12  # convenção do benchmark: a competência é conhecida no dia 12 do mês seguinte


def next_month(text, count=1):
    year, month = int(text[:4]), int(text[5:7]) - 1 + count
    return f"{year + month // 12:04d}-{month % 12 + 1:02d}"


# --- mudanças de taxa -------------------------------------------------------------------------------------------------------
def rate_changes(steps, show):
    return [{"on": now[0], "before": str(show(was[1])), "after": str(show(now[1])), "change": str(q(show(now[1]) - show(was[1]), CENT))}
            for was, now in zip(steps, steps[1:])]


annual = lambda daily: q(((D(1) + D(daily) / 100) ** 252 - 1) * 100, RATE4)
selic = rate_changes(data["selic_steps"], D)
cdi = rate_changes(data["cdi_steps"], annual)

# --- dólar: cada dia com cotação ------------------------------------------------------------------------------------------------
quotes = list(zip(data["days"], [D(v) for v in data["fx"]]))
fx = []
for i, (on, value) in enumerate(quotes):
    limit = (day(on) - timedelta(days=30)).isoformat()
    past = [(d, v) for d, v in quotes[:i] if d <= limit]
    if not past or (day(limit) - day(past[-1][0])).days > 7:
        continue
    was_on, was = past[-1]
    stock, flow = q((USD_IN_HORIZON + USD_BEYOND) * (value - was), CENT), q(USD_IN_HORIZON * (value - was), CENT)
    fx.append({"on": on, "before_on": was_on, "change_pct": str(q((value - was) / was * 100, CENT)), "stock": str(stock), "flow": str(flow), "above_limit": abs(flow) >= USD_LIMIT})

# --- IPCA: acumulado e serviço do contrato --------------------------------------------------------------------------------------
monthly = {c: D(v) for c, v in data["ipca"]}


def trailing(competence):
    factor = D(1)
    for back in range(12):
        factor *= 1 + monthly[next_month(competence, -back)] / 100
    return q((factor - 1) * 100, RATE4)


def ipca_service(system, first, known_through, annual_pct):
    """Correção pela competência do mês anterior, juros reais sobre o saldo corrigido, centavo a centavo."""
    real = (1 + IPCA_SPREAD / 100) ** (D(1) / 12)
    projected = (1 + annual_pct / 100) ** (D(1) / 12)
    balance, total = IPCA_BALANCE, D(0)
    for k in range(IPCA_TERM):
        competence = next_month(first, k - 1)
        factor = 1 + monthly[competence] / 100 if competence <= known_through else projected
        balance = q(balance * factor, CENT)
        interest, left = q(balance * (real - 1), CENT), IPCA_TERM - k
        if left == 1:
            principal = balance
        elif system == "bullet":
            principal = D(0)
        elif system == "sac":
            principal = q(balance / left, CENT)
        else:
            principal = q(balance * (real - 1) * real ** left / (real ** left - 1), CENT) - interest
        total += interest + principal
        balance -= principal
    return total


ipca = []
for index, competence in enumerate(c for c in monthly if c >= "2025-01"):
    before, after = trailing(next_month(competence, -1)), trailing(competence)
    system, first = SYSTEMS[index % 3], next_month(competence, 2)
    delta = ipca_service(system, first, competence, after) - ipca_service(system, first, competence, before)
    ipca.append({"competence": competence, "known_on": f"{next_month(competence)}-{IPCA_RELEASE_DAY:02d}", "change": str(q(monthly[competence] - monthly[next_month(competence, -1)], CENT)),
                 "trailing_before": str(before), "trailing_after": str(after), "system": system, "flow": str(delta)})

# --- CDI: serviço da dívida em cada mudança -------------------------------------------------------------------------------------
for index, change in enumerate(cdi):
    start = f"{next_month(change['on'])}-01"
    case = base_case(principal=CDI_BALANCE, term_months=CDI_TERM, system=SYSTEMS[index % 3], start_date=start, spread_pct_year=CDI_SPREAD,
                     baseline_annual_di_pct=change["before"], alternative_annual_di_pct=change["after"])
    change.update(system=case["system"], schedule_start=start, flow=reference(case)["delta_installments_total"])

(HERE / "reference-2025-2026.json").write_text(json.dumps({
    "description": "Referência independente (decimal, 60 dígitos) sobre a história oficial de 2025 e 2026 e uma carteira sintética.",
    "portfolio": {"usd_in_horizon": str(USD_IN_HORIZON), "usd_beyond": str(USD_BEYOND), "usd_limit": str(USD_LIMIT),
                  "ipca": {"balance": str(IPCA_BALANCE), "spread_pct_year": str(IPCA_SPREAD), "term_months": IPCA_TERM, "lag_months": 1},
                  "cdi": {"balance": CDI_BALANCE, "spread_pct_year": CDI_SPREAD, "term_months": CDI_TERM}},
    "selic": selic, "cdi": cdi, "ipca": ipca, "fx": fx}, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
print(f"{len(selic)} mudanças da Meta Selic, {len(cdi)} do CDI, {len(ipca)} do IPCA e {len(fx)} dias de dólar")
