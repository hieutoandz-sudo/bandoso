"""
Bước 1: Công cụ gán nhãn ảnh cây xanh & xuất bộ dữ liệu chuẩn YOLO.

Hỗ trợ 2 chế độ:
  1) --mode gui    : Mở cửa sổ vẽ bounding box bằng chuột trên ảnh trong ai/raw_images hoặc server/uploads.
  2) --mode export : Đồng bộ nhãn từ Web UI (bảng tree_annotations trong PostgreSQL) + file .txt
                     thành bộ dataset chuẩn YOLO tại ai/dataset/ (images/train, images/val, data.yaml).
"""
import argparse
import json
import random
import shutil
import sys
from pathlib import Path

AI_SCRIPT_DIR = str(Path(__file__).resolve().parent)
if AI_SCRIPT_DIR not in sys.path:
    sys.path.insert(0, AI_SCRIPT_DIR)

from config import (
    ANNOTATIONS_DIR,
    DATA_YAML_PATH,
    DATASET_DIR,
    DEFAULT_CLASSES,
    RAW_IMAGES_DIR,
    UPLOADS_DIR,
    ensure_directories,
    get_class_id,
    get_db_config,
    normalize_species_label,
)


def run_gui_labeler(source_dir: Path):
    """Giao diện OpenCV vẽ bounding box gán nhãn cây xanh chuẩn YOLO."""
    try:
        import cv2
    except ImportError:
        print("❌ Thiếu thư viện opencv-python. Hãy chạy setup_ai.bat trước.", file=sys.stderr)
        sys.exit(1)

    ensure_directories()
    exts = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
    images = sorted([p for p in source_dir.rglob("*") if p.suffix.lower() in exts])
    if not images:
        print(f"⚠️ Không tìm thấy ảnh nào trong: {source_dir}")
        print("   Hãy chép ảnh cây vào thư mục ai/raw_images/ hoặc tải ảnh qua giao diện Web.")
        return

    print("=== HƯỚNG DẪN GÁN NHÃN YOLO ===")
    print(" - Kéo chuột trái trên ảnh để khoanh vùng cái cây")
    print(" - Phím 1..4 : Đổi lớp nhãn (1: Lộc vừng, 2: Hoa sữa, 3: Cây sung, 4: Cây xanh khác)")
    print(" - Phím s     : Lưu nhãn (.txt)")
    print(" - Phím c     : Xóa hết khung vừa vẽ trên ảnh hiện tại")
    print(" - Phím n / p : Ảnh tiếp theo / Ảnh trước đó")
    print(" - Phím q/ESC : Thoát")

    idx = 0
    current_class = 0
    boxes = []
    drawing = False
    start_pt = (0, 0)
    cur_pt = (0, 0)

    def load_existing_boxes(img_path: Path, w: int, h: int):
        label_file = ANNOTATIONS_DIR / f"{img_path.stem}.txt"
        loaded = []
        if label_file.exists():
            for line in label_file.read_text(encoding="utf-8").splitlines():
                parts = line.strip().split()
                if len(parts) == 5:
                    cls_id = int(parts[0])
                    cx, cy, bw, bh = map(float, parts[1:])
                    x1 = int((cx - bw / 2) * w)
                    y1 = int((cy - bh / 2) * h)
                    x2 = int((cx + bw / 2) * w)
                    y2 = int((cy + bh / 2) * h)
                    loaded.append((cls_id, x1, y1, x2, y2))
        return loaded

    def save_boxes(img_path: Path, w: int, h: int, box_list):
        if not box_list:
            return
        label_file = ANNOTATIONS_DIR / f"{img_path.stem}.txt"
        lines = []
        for cls_id, x1, y1, x2, y2 in box_list:
            x_min, x_max = max(0, min(x1, x2)), min(w, max(x1, x2))
            y_min, y_max = max(0, min(y1, y2)), min(h, max(y1, y2))
            if x_max - x_min < 5 or y_max - y_min < 5:
                continue
            cx = ((x_min + x_max) / 2.0) / w
            cy = ((y_min + y_max) / 2.0) / h
            bw = (x_max - x_min) / float(w)
            bh = (y_max - y_min) / float(h)
            lines.append(f"{cls_id} {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}")

        if lines:
            label_file.write_text("\n".join(lines) + "\n", encoding="utf-8")
            meta_file = ANNOTATIONS_DIR / f"{img_path.stem}.json"
            meta_file.write_text(
                json.dumps({"image_path": str(img_path), "boxes": len(lines)}, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
            print(f"💾 Đã lưu {len(lines)} nhãn vào {label_file.name}")

    def mouse_cb(event, x, y, flags, param):
        nonlocal drawing, start_pt, cur_pt
        if event == cv2.EVENT_LBUTTONDOWN:
            drawing = True
            start_pt = (x, y)
            cur_pt = (x, y)
        elif event == cv2.EVENT_MOUSEMOVE and drawing:
            cur_pt = (x, y)
        elif event == cv2.EVENT_LBUTTONUP and drawing:
            drawing = False
            cur_pt = (x, y)
            if abs(cur_pt[0] - start_pt[0]) > 8 and abs(cur_pt[1] - start_pt[1]) > 8:
                boxes.append((current_class, start_pt[0], start_pt[1], cur_pt[0], cur_pt[1]))

    win_name = "HUST Tree Labeler (YOLO)"
    cv2.namedWindow(win_name, cv2.WINDOW_NORMAL)
    cv2.setMouseCallback(win_name, mouse_cb)

    img = cv2.imread(str(images[idx]))
    if img is None:
        print(f"❌ Không đọc được ảnh: {images[idx]}")
        return
    h, w = img.shape[:2]
    boxes = load_existing_boxes(images[idx], w, h)

    while True:
        canvas = img.copy()
        for cls_id, x1, y1, x2, y2 in boxes:
            label_txt = DEFAULT_CLASSES[cls_id] if 0 <= cls_id < len(DEFAULT_CLASSES) else str(cls_id)
            cv2.rectangle(canvas, (x1, y1), (x2, y2), (34, 197, 94), 2)
            cv2.putText(canvas, label_txt, (min(x1, x2), max(20, min(y1, y2) - 6)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.6, (34, 197, 94), 2)
        if drawing:
            cv2.rectangle(canvas, start_pt, cur_pt, (0, 165, 255), 2)

        info = f"[{idx+1}/{len(images)}] {images[idx].name} | Lop dang chon ({current_class+1}): {DEFAULT_CLASSES[current_class]}"
        cv2.putText(canvas, info, (10, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (255, 255, 0), 2)
        cv2.imshow(win_name, canvas)

        key = cv2.waitKey(20) & 0xFF
        if key in (ord("q"), 27):
            break
        elif key in (ord("1"), ord("2"), ord("3"), ord("4")):
            c = int(chr(key)) - 1
            if c < len(DEFAULT_CLASSES):
                current_class = c
        elif key == ord("s"):
            save_boxes(images[idx], w, h, boxes)
        elif key == ord("c"):
            boxes = []
        elif key in (ord("n"), ord("p")):
            save_boxes(images[idx], w, h, boxes)
            idx = (idx + 1) % len(images) if key == ord("n") else (idx - 1) % len(images)
            img = cv2.imread(str(images[idx]))
            if img is not None:
                h, w = img.shape[:2]
                boxes = load_existing_boxes(images[idx], w, h)

    cv2.destroyAllWindows()


def resolve_image_path(img_ref: str) -> Path:
    """Tìm đường dẫn ảnh thực tế trên ổ đĩa từ đường dẫn DB hoặc uploads."""
    if not img_ref:
        return None
    p = Path(img_ref)
    if p.exists():
        return p
    if img_ref.startswith("/uploads/"):
        candidate = UPLOADS_DIR / img_ref.replace("/uploads/", "", 1)
        if candidate.exists():
            return candidate
    candidate = UPLOADS_DIR / p.name
    if candidate.exists():
        return candidate
    candidate2 = RAW_IMAGES_DIR / p.name
    if candidate2.exists():
        return candidate2
    return None


def fetch_db_annotations(auto_fullbox: bool = False):
    """Đọc nhãn từ bảng tree_annotations và ảnh cây trong campus_features."""
    samples = []
    try:
        import psycopg2
    except ImportError:
        print("⚠️ Chưa cài psycopg2-binary, bỏ qua đọc nhãn từ PostgreSQL.")
        return samples

    cfg = get_db_config()
    try:
        conn = psycopg2.connect(**cfg)
        cur = conn.cursor()

        # 1. Đọc các nhãn bounding box đã gán trên Web UI (tree_annotations)
        cur.execute("""
            SELECT EXISTS (
                SELECT FROM information_schema.tables 
                WHERE table_name = 'tree_annotations'
            );
        """)
        has_ann_table = cur.fetchone()[0]
        annotated_image_paths = set()

        if has_ann_table:
            cur.execute("""
                SELECT a.id, a.tree_id, a.image_path, a.species_label, a.bbox_json
                FROM tree_annotations a
                ORDER BY a.id ASC;
            """)
            for ann_id, tree_id, img_path, species_label, bbox_json in cur.fetchall():
                resolved = resolve_image_path(img_path)
                if not resolved:
                    continue
                boxes = bbox_json if isinstance(bbox_json, list) else (json.loads(bbox_json) if bbox_json else [])
                yolo_lines = []
                for b in boxes:
                    lbl = b.get("label") or species_label
                    cls_id = get_class_id(lbl)
                    cx = float(b.get("x_center", 0.5))
                    cy = float(b.get("y_center", 0.5))
                    bw = float(b.get("width", 0.8))
                    bh = float(b.get("height", 0.8))
                    yolo_lines.append(f"{cls_id} {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}")
                if not yolo_lines and auto_fullbox:
                    cls_id = get_class_id(species_label)
                    yolo_lines.append(f"{cls_id} 0.500000 0.500000 0.900000 0.900000")
                if yolo_lines:
                    annotated_image_paths.add(str(resolved.resolve()))
                    samples.append((resolved, yolo_lines, f"db_ann_{ann_id}"))

        # 2. Nếu bật --auto-fullbox, tự tạo nhãn khung toàn ảnh cho cây đã có ảnh trên bản đồ nhưng chưa khoanh tay
        if auto_fullbox:
            cur.execute("""
                SELECT id, species, image_url
                FROM campus_features
                WHERE category = 'tree' AND image_url IS NOT NULL AND image_url <> '';
            """)
            for tree_id, species, img_url in cur.fetchall():
                resolved = resolve_image_path(img_url)
                if not resolved or str(resolved.resolve()) in annotated_image_paths:
                    continue
                cls_id = get_class_id(species)
                samples.append((resolved, [f"{cls_id} 0.500000 0.500000 0.880000 0.880000"], f"tree_{tree_id}"))

        cur.close()
        conn.close()
    except Exception as exc:
        print(f"⚠️ Không đọc được nhãn từ PostgreSQL: {exc}")
    return samples


def export_yolo_dataset(val_ratio: float = 0.2, auto_fullbox: bool = True, seed: int = 42):
    """Xuất toàn bộ ảnh + file .txt nhãn sang ai/dataset chuẩn bị train YOLO."""
    ensure_directories()

    # Làm sạch dataset cũ trước khi export lại
    for sub in ["images/train", "images/val", "labels/train", "labels/val"]:
        folder = DATASET_DIR / sub
        for f in folder.glob("*"):
            if f.is_file():
                f.unlink()

    collected = []
    seen_stems = set()

    # Nguồn 1: Các file nhãn .txt đã gán trong ai/annotations/
    for txt_file in sorted(ANNOTATIONS_DIR.glob("*.txt")):
        lines = [l.strip() for l in txt_file.read_text(encoding="utf-8").splitlines() if l.strip()]
        if not lines:
            continue
        meta_file = ANNOTATIONS_DIR / f"{txt_file.stem}.json"
        img_path = None
        if meta_file.exists():
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
            img_path = resolve_image_path(meta.get("image_path", ""))
        if img_path is None:
            for ext in (".jpg", ".jpeg", ".png", ".webp", ".bmp"):
                for search_dir in (RAW_IMAGES_DIR, UPLOADS_DIR):
                    cand = search_dir / f"{txt_file.stem}{ext}"
                    if cand.exists():
                        img_path = cand
                        break
                if img_path:
                    break
        if img_path and img_path.exists():
            collected.append((img_path, lines, txt_file.stem))
            seen_stems.add(str(img_path.resolve()))

    # Nguồn 2: Nhãn từ PostgreSQL (Web UI Labeling + cây trên bản đồ)
    for img_path, lines, tag in fetch_db_annotations(auto_fullbox=auto_fullbox):
        resolved_key = str(img_path.resolve())
        if resolved_key not in seen_stems:
            collected.append((img_path, lines, tag))
            seen_stems.add(resolved_key)

    # Tạo file data.yaml dù chưa có ảnh để sẵn sàng cấu trúc
    yaml_lines = [
        f"path: {DATASET_DIR.as_posix()}",
        "train: images/train",
        "val: images/val",
        f"nc: {len(DEFAULT_CLASSES)}",
        "names:",
    ]
    for i, name in enumerate(DEFAULT_CLASSES):
        yaml_lines.append(f"  {i}: {name}")
    DATA_YAML_PATH.write_text("\n".join(yaml_lines) + "\n", encoding="utf-8")

    if not collected:
        summary = {
            "success": True,
            "total_images": 0,
            "train_count": 0,
            "val_count": 0,
            "data_yaml": str(DATA_YAML_PATH),
            "message": "Đã tạo cấu trúc data.yaml. Hãy thêm ảnh & gán nhãn cây trước khi train.",
        }
        print(json.dumps(summary, ensure_ascii=False))
        return summary

    random.seed(seed)
    random.shuffle(collected)

    if len(collected) == 1:
        train_items = collected
        val_items = collected
    else:
        val_count = max(1, int(round(len(collected) * val_ratio)))
        val_items = collected[:val_count]
        train_items = collected[val_count:] or collected

    def copy_split(items, split_name):
        for idx, (img_path, lines, tag) in enumerate(items):
            stem = f"{tag}_{idx}"
            dst_img = DATASET_DIR / "images" / split_name / f"{stem}{img_path.suffix.lower()}"
            dst_lbl = DATASET_DIR / "labels" / split_name / f"{stem}.txt"
            shutil.copy2(img_path, dst_img)
            dst_lbl.write_text("\n".join(lines) + "\n", encoding="utf-8")

    copy_split(train_items, "train")
    copy_split(val_items, "val")

    summary = {
        "success": True,
        "total_images": len(collected),
        "train_count": len(train_items),
        "val_count": len(val_items),
        "classes": DEFAULT_CLASSES,
        "data_yaml": str(DATA_YAML_PATH),
    }
    print(json.dumps(summary, ensure_ascii=False))
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Gán nhãn & xuất Dataset YOLO cho cây xanh Bách Khoa")
    parser.add_argument("--mode", choices=["gui", "export"], default="export")
    parser.add_argument("--source", type=str, default=str(RAW_IMAGES_DIR))
    parser.add_argument("--val-ratio", type=float, default=0.2)
    parser.add_argument("--no-auto-fullbox", action="store_true")
    args = parser.parse_args()

    if args.mode == "gui":
        run_gui_labeler(Path(args.source))
    else:
        export_yolo_dataset(val_ratio=args.val_ratio, auto_fullbox=not args.no_auto_fullbox)
