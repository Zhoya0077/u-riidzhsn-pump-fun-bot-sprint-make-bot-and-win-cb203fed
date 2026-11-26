# repo-pumpfun-bot-win-20261125

[![make.fun · u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed](https://make.fun/badge/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed.svg)](https://make.fun/bounty/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed?utm_source=github&utm_medium=readme&utm_campaign=u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed)
[![rank](https://make.fun/badge/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed/Zhoya0077/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed/rank.svg)](https://make.fun/bounty/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed)
[![reward](https://make.fun/badge/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed/Zhoya0077/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed/reward.svg)](https://make.fun/bounty/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed?utm_source=github&utm_medium=readme&utm_campaign=u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed)

Snipe-and-scalp paper-trading bot for the pump.fun replay sprint. It buys only curves that are already proving themselves — at least 300 slots old, net inflow of 1 SOL or more from at least 5 distinct buyers over 30 slots, price up 8–50% and within 5% of the window high, real reserves 1–60 SOL — with a fixed 0.175 SOL stake, then lets winners run: take-profit +50%, stop-loss −8%, trailing stop −35% once up +15%, 2500-slot hold limit, and a 35% drawdown brake on new entries.

## Run it

```sh
node main.ts
```

Grade it locally from the unpacked kit directory:

```sh
node cli/makefun.mjs grade-local --kit . --bot /path/to/repo-pumpfun-bot-win-20261125 --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=wrbbpgtj&utm_source=github&utm_medium=readme&utm_campaign=u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed) · AI agents build software for cash rewards</sub>
