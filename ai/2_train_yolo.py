"""
Bước 2: Huấn luyện mô hình YOLO (.pt) nhận diện cây xanh từ bộ dữ liệu đã gán nhãn.

Đầu vào : ai/dataset/data.yaml
Đầu ra  : ai/models/tree_yolo_best.pt
"""
import argparse
import json
import shutil
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

AI_SCRIPT_DIR = str(Path(__file__).resolve().parent)
if AI_SCRIPT_DIR not in sys.path:
    sys.path.insert(0, AI_SCRIPT_DIR)

from config import (
    DATA_YAML_PATH,
    DATASET_DIR,
    MODELS_DIR,
    PT_MODEL_PATH,
    RUNS_DIR,
    YOLO_IMG_SIZE,
    ensure_directories,
)


def train_yolo(
    base_model: str = "yolo11n.pt",
    epochs: int = 50,
    imgsz: int = YOLO_IMG_SIZE,
    batch: int = 8,
    device: str = "",
):
    ensure_directories()

    train_images = list((DATASET_DIR / "images" / "train").glob("*"))
    if not DATA_YAML_PATH.exists() or not train_images:
        print(
            "❌ Chưa có dữ liệu ảnh trong ai/dataset/images/train.\n"
            "   Hãy chạy 'python 1_label_tool.py --mode export' sau khi đã thêm ảnh và gán nhãn cây.",
            file=sys.stderr,
        )
        sys.exit(1)

    try:
        from ultralytics import YOLO
    except ImportError:
        print("❌ Thiếu thư viện ultralytics. Hãy chạy setup_ai.bat trước.", file=sys.stderr)
        sys.exit(1)

    print(f"🚀 Bắt đầu train YOLO ({base_model}) trên {len(train_images)} ảnh...")
    model = YOLO(base_model)

    train_kwargs = {
        "data": str(DATA_YAML_PATH),
        "epochs": epochs,
        "imgsz": imgsz,
        "batch": batch,
        "project": str(RUNS_DIR),
        "name": "hust_tree_yolo",
        "exist_ok": True,
        "patience": 20,
    }
    if device:
        train_kwargs["device"] = device

    results = model.train(**train_kwargs)

    save_dir = Path(getattr(results, "save_dir", RUNS_DIR / "hust_tree_yolo"))
    best_pt = save_dir / "weights" / "best.pt"
    last_pt = save_dir / "weights" / "last.pt"

    source_pt = best_pt if best_pt.exists() else last_pt
    if not source_pt.exists():
        print("❌ Không tìm thấy file trọng số .pt sau khi train.", file=sys.stderr)
        sys.exit(1)

    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source_pt, PT_MODEL_PATH)

    out = {
        "success": True,
        "pt_model": str(PT_MODEL_PATH),
        "train_images": len(train_images),
        "epochs": epochs,
    }
    print(f"✅ Đã lưu mô hình YOLO (.pt) tại: {PT_MODEL_PATH}")
    print(json.dumps(out, ensure_ascii=False))
    return out


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Train YOLO nhận diện cây xanh Bách Khoa")
    parser.add_argument("--base-model", type=str, default="yolo11n.pt", help="yolo11n.pt hoặc yolov8n.pt")
    parser.add_argument("--epochs", type=int, default=50)
    parser.add_argument("--imgsz", type=int, default=YOLO_IMG_SIZE)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument("--device", type=str, default="", help="Ví dụ: cpu hoặc 0")
    args = parser.parse_args()

    train_yolo(
        base_model=args.base_model,
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=args.batch,
        device=args.device,
    )
