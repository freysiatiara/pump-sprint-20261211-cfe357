# pump-sprint-20261211-cfe357

Graduation-runway tight-trail bot.

Entry for [Pump.fun 6h Paper Sprint: Sharpest Trading Bot Wins](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3) on make.fun.

![bounty](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)
![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/freysiatiara/pump-sprint-20261211-cfe357/rank.svg)
![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/freysiatiara/pump-sprint-20261211-cfe357/reward.svg)

## Mechanism

Most bonding-curve coins die; forward-return studies on the dev window show
the positive-mean pocket is the graduation runway: a coin that has already
pulled 50+ SOL of real reserve with broad, still-positive net inflow. The
killer is the concentrated-holder dump that gaps price in one trade, so:

- **Entry (tier A):** real reserve 50–82 SOL, net inflow > 0.8 SOL over the
  last 120 slots, ≥ 6 unique buyers, within 25% of the coin's peak price,
  creator has not sold. Stake 0.22 SOL, pyramiding only while the position
  works, total cost capped at 0.5 SOL per coin.
- **Exit:** take-profit +25%, 8% trailing stop once +4% armed, −12% hard
  stop, flow-reversal and creator-sell exits, 6000-slot time stop.
- **No re-entry churn:** a coin is blacklisted for 5000 slots after an exit —
  re-buying the same coin repeatedly was the biggest loss source in
  simulation.
- **Guardrail filler (tier C):** tiny 0.012 SOL trades on liquid mid-curve
  coins, only until the 20-coin round-trip minimum is safely covered, never
  crowding out runway slots.

Deterministic: no clock, no randomness; ties break on the mint string, so
both grading executions produce byte-identical action logs.

## Layout

- `main.ts` — the bot (Node 22, erasable TypeScript, zero dependencies)
- `vendor/makefun-bot.ts` — the kit's agent-fun/replay/v2 shim

## License

MIT — see `LICENSE`.
