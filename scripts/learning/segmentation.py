"""Versioned RGB semantic segmentation: import, train, evaluate and predict."""
import argparse
import hashlib
import io
import itertools
import json
import random
import time
from pathlib import Path

import numpy as np
from PIL import Image
import torch
from torch import nn
from torch.nn import functional as F
from torch.utils.data import Dataset, DataLoader

REPO = "OlleOltorp/minecraft-mobs"
TASK = Path(__file__).parent / "segmentation-tasks/minecraft-mobs-v1.json"
SPLITS = ("train", "validation", "test")


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def write_json(path, value):
    Path(path).write_text(json.dumps(value, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def validate_task(task):
    classes = task.get("classes")
    if task.get("schema_version") != 1 or not isinstance(classes, list) or not 2 <= len(classes) <= 255 or classes[0] != "background" or len(set(classes)) != len(classes) or any(not isinstance(x, str) or not x for x in classes) or task.get("ignore_index") != 255:
        raise ValueError("Invalid segmentation task: expected unique classes with background first and ignore_index 255")
    return task


def mob_mask(objects, size, task):
    from pycocotools import mask as coco
    w, h = size
    result = np.zeros((h, w), dtype=np.uint8)
    ignored = np.zeros((h, w), dtype=bool)
    for obj in objects:
        rle = obj["segmentation"]
        pixels = coco.decode({"size": rle["size"], "counts": rle["counts"].encode("ascii") if isinstance(rle["counts"], str) else rle["counts"]}).astype(bool)
        if pixels.shape != result.shape:
            raise ValueError("Mask dimensions do not match the image")
        category = obj["category"]
        if obj.get("iscrowd") or category not in task["classes"][1:]:
            ignored |= pixels
        else:
            result[pixels] = task["classes"].index(category)
    result[ignored] = task["ignore_index"]
    return result


def prepare(args):
    from datasets import Image as DatasetImage, load_dataset
    from huggingface_hub import HfApi
    task = validate_task(read_json(args.task))
    revision = HfApi().dataset_info(REPO, revision=args.revision).sha
    out = Path(args.output_dir)
    out.mkdir(parents=True, exist_ok=False)
    metadata = {"schema_version": 1, "task": task, "source": {"repository": REPO, "revision": revision, "license": "CC-BY-NC-4.0", "minecraft_version": "1.21.11", "split_policy": "source location split"}, "splits": {}}
    for split, limit in zip(SPLITS, (args.train, args.validation, args.test)):
        folder = out / split
        folder.mkdir()
        count = 0
        stream = load_dataset(REPO, split=split, streaming=True, revision=revision).cast_column("image", DatasetImage(decode=False)).cast_column("clean_plate", DatasetImage(decode=False))
        with (out / f"{split}.jsonl").open("w", encoding="utf-8") as manifest, (out / f"{split}.source.jsonl").open("w", encoding="utf-8") as source_manifest:
            for row in itertools.islice(stream, limit):
                encoded = row["image"]
                raw = encoded.get("bytes")
                if raw is None:
                    raw = Path(encoded["path"]).read_bytes()
                with Image.open(io.BytesIO(raw)) as image:
                    image_format, image_size = image.format, image.size
                if image_format not in ("JPEG", "PNG"):
                    raise ValueError(f"Unsupported source image format: {image_format}")
                mask = mob_mask(row["objects"], image_size, task)
                stem = f"{count:06d}"
                image_name = f"{stem}.{'jpg' if image_format == 'JPEG' else 'png'}"
                (folder / image_name).write_bytes(raw)
                source = {key: value for key, value in row.items() if key not in ("image", "clean_plate")}
                source["image_path"] = f"{split}/{image_name}"
                clean = row.get("clean_plate")
                if clean and (clean.get("bytes") is not None or clean.get("path")):
                    clean_bytes = clean.get("bytes")
                    if clean_bytes is None:
                        clean_bytes = Path(clean["path"]).read_bytes()
                    with Image.open(io.BytesIO(clean_bytes)) as plate:
                        clean_format = plate.format
                    if clean_format not in ("JPEG", "PNG"):
                        raise ValueError(f"Unsupported clean plate format: {clean_format}")
                    clean_name = f"{stem}.clean.{'jpg' if clean_format == 'JPEG' else 'png'}"
                    (folder / clean_name).write_bytes(clean_bytes)
                    source["clean_plate_path"] = f"{split}/{clean_name}"
                source_manifest.write(json.dumps(source, default=str) + "\n")
                Image.fromarray(mask).save(folder / f"{stem}.mask.png")
                entry = {"image": f"{split}/{image_name}", "mask": f"{split}/{stem}.mask.png", "source_id": str(row.get("file_name", row.get("image_id", count))), "scene": {key: row.get(key) for key in ("dimension", "biome", "time", "weather", "camera_x", "camera_y", "camera_z")}}
                manifest.write(json.dumps(entry, default=str) + "\n")
                count += 1
                if count % 25 == 0:
                    print(f"{split}: {count}/{limit}", flush=True)
        metadata["splits"][split] = count
        print(f"{split}: {count} imported", flush=True)
    write_json(out / "dataset.json", metadata)


def resize_pair(image, mask, width, height, ignore=255):
    # Preserve field of view and aspect ratio; padding is not a supervised pixel.
    scale = min(width / image.width, height / image.height)
    size = (max(1, round(image.width * scale)), max(1, round(image.height * scale)))
    offset = ((width - size[0]) // 2, (height - size[1]) // 2)
    canvas = Image.new("RGB", (width, height))
    canvas.paste(image.resize(size, Image.Resampling.BILINEAR), offset)
    target = Image.new("L", (width, height), ignore)
    if mask is not None:
        target.paste(mask.resize(size, Image.Resampling.NEAREST), offset)
    return canvas, target


class SegmentationDataset(Dataset):
    def __init__(self, directory, split, width, height, task):
        self.root = Path(directory).resolve()
        self.rows = [json.loads(line) for line in (self.root / f"{split}.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]
        self.width, self.height, self.task = width, height, task
        if not self.rows:
            raise ValueError(f"Empty {split} split")

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, index):
        row = self.rows[index]
        paths = [(self.root / row[key]).resolve() for key in ("image", "mask")]
        if any(not p.is_relative_to(self.root) for p in paths):
            raise ValueError("Dataset path escapes dataset directory")
        with Image.open(paths[0]) as source:
            image = source.convert("RGB")
        with Image.open(paths[1]) as source:
            mask = source.convert("L")
        if image.size != mask.size:
            raise ValueError("Image and mask sizes differ")
        image, mask = resize_pair(image, mask, self.width, self.height)
        labels = np.array(mask, dtype=np.int64)
        if np.any((labels >= len(self.task["classes"])) & (labels != 255)):
            raise ValueError("Mask contains unknown class IDs")
        pixels = np.asarray(image, dtype=np.float32).transpose(2, 0, 1) / 255.0
        return torch.from_numpy(pixels.copy()), torch.from_numpy(labels)


class Segmenter(nn.Module):
    def __init__(self, classes):
        super().__init__()
        self.encoder = nn.Sequential(nn.Conv2d(3, 32, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2), nn.Conv2d(32, 64, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2), nn.Conv2d(64, 128, 3, padding=1), nn.ReLU())
        self.head = nn.Sequential(nn.Conv2d(128, 64, 3, padding=1), nn.ReLU(), nn.Conv2d(64, classes, 1))

    def forward(self, x):
        return F.interpolate(self.head(self.encoder(x)), size=x.shape[-2:], mode="bilinear", align_corners=False)


def metrics(model, loader, task, device):
    n = len(task["classes"])
    confusion = torch.zeros((n, n), dtype=torch.int64)
    model.eval()
    with torch.no_grad():
        for x, y in loader:
            prediction = model(x.to(device)).argmax(1).cpu()
            valid = y != 255
            confusion += torch.bincount((y[valid] * n + prediction[valid]).flatten(), minlength=n*n).reshape(n, n)
    result = {}
    for i, name in enumerate(task["classes"]):
        tp = confusion[i, i].item()
        truth, pred = confusion[i].sum().item(), confusion[:, i].sum().item()
        union = truth + pred - tp
        result[name] = {"iou": tp / union if union else None, "precision": tp / pred if pred else None, "recall": tp / truth if truth else None, "support_pixels": truth}
    values = [v["iou"] for v in result.values() if v["iou"] is not None]
    foreground = [v["iou"] for name, v in result.items() if name != "background" and v["iou"] is not None]
    return {"mean_iou": sum(values) / len(values) if values else None, "foreground_mean_iou": sum(foreground) / len(foreground) if foreground else None, "classes": result, "confusion": confusion.tolist()}


def train(args):
    torch.manual_seed(args.seed); np.random.seed(args.seed); random.seed(args.seed)
    torch.set_num_threads(args.threads)
    root = Path(args.dataset_dir)
    metadata = read_json(root / "dataset.json")
    if metadata.get("schema_version") != 1:
        raise ValueError("Unsupported dataset schema")
    task = validate_task(metadata["task"])
    device = torch.device(args.device)
    loaders = {s: DataLoader(SegmentationDataset(root, s, args.width, args.height, task), batch_size=args.batch_size, shuffle=s == "train", num_workers=0) for s in SPLITS}
    out = Path(args.output_dir); out.mkdir(parents=True, exist_ok=False)
    model = Segmenter(len(task["classes"])).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.learning_rate)
    best = -1.0
    config = {"schema_version": 1, "architecture": "segmenter-v1", "task": task, "width": args.width, "height": args.height, "preprocessing": "rgb-0-1-letterbox-bilinear-v1", "seed": args.seed, "dataset": metadata, "manifest_sha256": {s: hashlib.sha256((root / f"{s}.jsonl").read_bytes()).hexdigest() for s in SPLITS}, "epochs": args.epochs, "batch_size": args.batch_size, "learning_rate": args.learning_rate}
    write_json(out / "config.json", config)
    with (out / "history.jsonl").open("w", encoding="utf-8") as history:
        for epoch in range(1, args.epochs + 1):
            model.train(); total = 0; batches = 0
            for x, y in loaders["train"]:
                if not (y != 255).any():
                    continue
                optimizer.zero_grad(); loss = F.cross_entropy(model(x.to(device)), y.to(device), ignore_index=255)
                loss.backward(); optimizer.step(); total += loss.item(); batches += 1
            if not batches:
                raise ValueError("No supervised training pixels")
            validation = metrics(model, loaders["validation"], task, device)
            score = validation["foreground_mean_iou"]
            if not any(value["support_pixels"] for name, value in validation["classes"].items() if name != "background"):
                raise ValueError("Validation split contains no foreground labels; import a larger or more representative sample")
            if score > best:
                best = score; torch.save(model.state_dict(), out / "checkpoint.pt")
            row = {"epoch": epoch, "loss": total / batches, "validation_foreground_mean_iou": score}
            history.write(json.dumps(row) + "\n"); history.flush(); print(json.dumps(row), flush=True)
    model.load_state_dict(torch.load(out / "checkpoint.pt", map_location=device, weights_only=True))
    write_json(out / "evaluation.json", {s: metrics(model, loaders[s], task, device) for s in ("validation", "test")})


def predict(args):
    directory = Path(args.model_dir); config = read_json(directory / "config.json")
    if config.get("schema_version") != 1 or config.get("architecture") != "segmenter-v1" or config.get("preprocessing") != "rgb-0-1-letterbox-bilinear-v1":
        raise ValueError("Unsupported model contract")
    task = validate_task(config["task"])
    model = Segmenter(len(task["classes"])); model.load_state_dict(torch.load(directory / "checkpoint.pt", map_location="cpu", weights_only=True)); model.eval()
    with Image.open(args.image) as img:
        original = img.convert("RGB")
    prepared, _ = resize_pair(original, None, config["width"], config["height"])
    tensor = torch.from_numpy(np.asarray(prepared, dtype=np.float32).transpose(2,0,1).copy() / 255).unsqueeze(0)
    start = time.perf_counter()
    with torch.no_grad(): labels = model(tensor).argmax(1)[0].numpy().astype(np.uint8)
    # Remove letterboxing before projecting predictions onto the original frame.
    scale = min(config["width"] / original.width, config["height"] / original.height)
    w, h = max(1, round(original.width*scale)), max(1, round(original.height*scale))
    x, y = (config["width"]-w)//2, (config["height"]-h)//2
    mask = Image.fromarray(labels[y:y+h, x:x+w]).resize(original.size, Image.Resampling.NEAREST)
    mask.save(args.output)
    print(json.dumps({"output": args.output, "classes": task["classes"], "inference_ms": (time.perf_counter()-start)*1000}))


def evaluate(args):
    directory = Path(args.model_dir); config = read_json(directory / "config.json")
    if config.get("schema_version") != 1 or config.get("architecture") != "segmenter-v1" or config.get("preprocessing") != "rgb-0-1-letterbox-bilinear-v1":
        raise ValueError("Unsupported model contract")
    task = validate_task(config["task"])
    metadata = read_json(Path(args.dataset_dir) / "dataset.json")
    if metadata.get("schema_version") != 1 or validate_task(metadata["task"]) != task:
        raise ValueError("Evaluation dataset task differs from the model task")
    loader = DataLoader(SegmentationDataset(args.dataset_dir, args.split, config["width"], config["height"], task), batch_size=1)
    model = Segmenter(len(task["classes"])); model.load_state_dict(torch.load(directory / "checkpoint.pt", map_location="cpu", weights_only=True))
    report = {"dataset": metadata, "split": args.split, "metrics": metrics(model, loader, task, "cpu")}
    write_json(args.output, report)
    print(json.dumps({"output": args.output, "foreground_mean_iou": report["metrics"]["foreground_mean_iou"]}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("prepare"); p.add_argument("--output-dir", required=True); p.add_argument("--task", default=str(TASK)); p.add_argument("--revision", default="main"); p.add_argument("--train", type=int, default=200); p.add_argument("--validation", type=int, default=50); p.add_argument("--test", type=int, default=50); p.set_defaults(run=prepare)
    p = sub.add_parser("train"); p.add_argument("--dataset-dir", required=True); p.add_argument("--output-dir", required=True); p.add_argument("--width", type=int, default=256); p.add_argument("--height", type=int, default=192); p.add_argument("--epochs", type=int, default=5); p.add_argument("--batch-size", type=int, default=4); p.add_argument("--learning-rate", type=float, default=0.001); p.add_argument("--seed", type=int, default=42); p.add_argument("--threads", type=int, default=2); p.add_argument("--device", choices=("cpu", "cuda"), default="cpu"); p.set_defaults(run=train)
    p = sub.add_parser("predict"); p.add_argument("--model-dir", required=True); p.add_argument("--image", required=True); p.add_argument("--output", required=True); p.set_defaults(run=predict)
    p = sub.add_parser("evaluate"); p.add_argument("--model-dir", required=True); p.add_argument("--dataset-dir", required=True); p.add_argument("--split", choices=SPLITS, default="test"); p.add_argument("--output", required=True); p.set_defaults(run=evaluate)
    args = parser.parse_args()
    for key in ("train", "validation", "test", "width", "height", "epochs", "batch_size", "threads"):
        if hasattr(args, key) and getattr(args, key) < 1: parser.error(f"--{key.replace('_', '-')} must be positive")
    if hasattr(args, "learning_rate") and not 0 < args.learning_rate <= 1: parser.error("invalid learning rate")
    args.run(args)


if __name__ == "__main__":
    main()
