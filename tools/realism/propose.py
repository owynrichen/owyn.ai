"""The next point of a Bayesian search over the loop's knobs (Optuna's TPE, MIT). Stateless: every finished trial comes in, one
suggestion goes out. Numbers only.

  python propose.py < {"knobs": {name: [min, max]}, "trials": [{"values": {name: v}, "score": s, "broken": b}], "seed": n}

`score`: sum of the checklist's shortfalls in units of their noise (lower is better); `broken`: how far blocking checks got worse
beyond their noise (0 = allowed)."""
import json
import sys

import optuna


def suggest(d):
    optuna.logging.set_verbosity(optuna.logging.ERROR)
    dist = {k: optuna.distributions.FloatDistribution(*r) for k, r in d["knobs"].items()}
    # the trials so far were spread over the knobs by the coordinate search or by hand: few random ones are needed
    sampler = optuna.samplers.TPESampler(seed=d.get("seed", 0) + len(d["trials"]), n_startup_trials=min(5, len(dist) + 1), multivariate=True, constraints_func=lambda t: t.user_attrs["c"])
    study = optuna.create_study(sampler=sampler)
    for t in d["trials"]:
        study.add_trial(optuna.trial.create_trial(params=t["values"], distributions=dist, value=t["score"], user_attrs={"c": [t["broken"]]},
                                                  system_attrs={"constraints": [t["broken"]]}))
    return study.ask(dist).params


if __name__ == "__main__":
    print(json.dumps(suggest(json.load(sys.stdin))))
