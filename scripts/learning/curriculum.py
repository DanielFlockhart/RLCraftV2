"""Read-only inference for Phase 9. One process per trial worker."""
from pathlib import Path
import sys
import json
import torch


def main():
    torch.set_num_threads(2)
    root = Path(sys.argv[1])
    sources = json.loads(sys.argv[2])
    if "goal" in sources:
        from progression import GoalPredictor
        goal = GoalPredictor(root / "goal-models" / sources["goal"] / "output")
    if "perception" in sources:
        import perception
        path = root / "perception" / sources["perception"] / "output"
        loaded = json.loads((path/"config.json").read_text()), perception.load_model(path)
    if "memory" in sources:
        import memory
    for line in sys.stdin:
        row = json.loads(line)
        result = {}
        example = row["example"]
        if "perception" in sources:
            info = perception.predict(path, row["frames"] if "frames" in row else [row["frame"]], loaded)
            example["perception"] = info
            result["perception"] = info["features"]
            result["channels"] = info["channels"]
            result["observationFrames"] = info["frames"]
        if "memory" in sources:
            pred = memory.predict(root / "memory-models" / sources["memory"] / "output", [row["candidate"]])[0]
            example["memory"] = {"model": sources["memory"], "features": pred.pop("embedding")}
            result["memory"] = example["memory"]["features"]
            pred.pop("similarity")
            result["forecast"] = pred
        if "goal" in sources:
            prediction = goal.predict(example)
            result["recommendation"] = prediction["goal"]
            result["goals"] = prediction["probabilities"]
        print(json.dumps(result, allow_nan=False), flush=True)


if __name__ == "__main__":
    main()
