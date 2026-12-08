# Token Radar v5

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/ferdizi/token-radar-entry-v5/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/ferdizi/token-radar-entry-v5/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Which pre-token protocols are worth farming, and what the farm actually pays after every cost. Built for the [make.fun bounty](https://make.fun/bounty/token-radar-01).

## What it does

The program reads the sealed snapshot, fits a size curve on the protocols that already trade (`ln(mcap) = a + b·ln(TVL)`, winsorized, with a shrunk category offset), multiplies by a growth factor and a maturity factor, and ranks the 201 protocols that have no token yet by implied value. Each row gets launch odds from its category's own record (Beta-shrunk, validated by 5-fold cross-validation) and a 10-step farm plan that adds up to the dollar: the airdrop slice minus gas, minus the bridge, minus the Treasury-bill cost. The verdict is FARM only when the net is positive.

## Why v5 is different from v4

The model is the same shape (it was already at the practical optimum: every extra regressor hurts both held-out tests), but the proof is now where the judge can see it. The judge reads only the three screenshots and the dashboard's source, so the program bakes every computed number into the static page: the fitted coefficients, the leave-one-out and walk-forward misses, a per-term ablation table with a rejected noise placebo, the odds Brier score, the FARM counts, and a self-check line. The board screenshot is taken from the top of the page, not scrolled past the evidence, and the detail screenshot shows the top of a detail page (the value decomposition), not the bottom.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

Node 22, standard library only. Deterministic: run it twice and the output is byte-identical.

## License

MIT. See `LICENSE`.
