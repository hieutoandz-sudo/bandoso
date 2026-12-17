"""
Bước 4: Dùng mô hình ONNX (tree_yolo.onnx + tree_encoder.onnx) để học ảnh cây,
mã hóa sang vector đặc trưng và gắn vector trực tiếp vào đúng cây trên bản đồ số (PostgreSQL).
"""
import argparse
import json
import sys
from pathlib import Path

AI_SCRIPT_DIR = str(Path(__file__).resolve().parent)
if AI_SCRIPT_DIR not in sys.path:
    sys.path.insert(0, AI_SCRIPT_DIR)

from config import (
    DEFAULT_CLASSES,
    ENCODER_IMG_SIZE,
    ENCODER_META_PATH,
    ENCODER_ONNX_PATH,
    RAW_IMAGES_DIR,
    UPLOADS_DIR,
    YOLO_IMG_SIZE,
    YOLO_ONNX_PATH,
    get_db_config,
)


def resolve_image_path(img_ref: str) -> Path:
    if not img_ref:
        return None
    p = Path(img_ref)
    if p.exists():
        return p
    if img_ref.startswith("/uploads/"):
        cand = UPLOADS_DIR / img_ref.replace("/uploads/", "", 1)
        if cand.exists():
            return cand
    for folder in (UPLOADS_DIR, RAW_IMAGES_DIR):
        cand = folder / p.name
        if cand.exists():
            return cand
    return None


class OnnxTreeEmbedder:
    """Chạy YOLO ONNX để phát hiện/cắt vùng cây và Encoder ONNX để trích xuất vector."""

    def __init__(self):
        try:
            import cv2
            import numpy as np
            import onnxruntime as ort
        except ImportError as exc:
            raise RuntimeError(f"Thiếu thư viện Python AI ({exc}). Hãy chạy ai/setup_ai.bat.")

        self.cv2 = cv2
        self.np = np

        if not ENCODER_ONNX_PATH.exists():
            raise FileNotFoundError(
                f"Chưa có file {ENCODER_ONNX_PATH}. Hãy chạy 2_train_yolo.py và 3_export_onnx.py trước."
            )

        self.meta = {}
        if ENCODER_META_PATH.exists():
            self.meta = json.loads(ENCODER_META_PATH.read_text(encoding="utf-8"))

        self.model_name = self.meta.get("model_name", "yolo_onnx_encoder")
        self.yolo_imgsz = int(self.meta.get("yolo_imgsz", YOLO_IMG_SIZE))
        self.encoder_imgsz = int(self.meta.get("encoder_imgsz", ENCODER_IMG_SIZE))
        self.classes = self.meta.get("classes", DEFAULT_CLASSES)
        detector_enabled = self.meta.get("detector_enabled", True)

        self.det_sess = (
            ort.InferenceSession(str(YOLO_ONNX_PATH), providers=["CPUExecutionProvider"])
            if detector_enabled and YOLO_ONNX_PATH.exists()
            else None
        )
        self.enc_sess = ort.InferenceSession(str(ENCODER_ONNX_PATH), providers=["CPUExecutionProvider"])

    def _preprocess(self, img_bgr, size: int):
        cv2, np = self.cv2, self.np
        resized = cv2.resize(img_bgr, (size, size), interpolation=cv2.INTER_LINEAR)
        rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
        chw = np.transpose(rgb, (2, 0, 1))[None, ...]
        return np.ascontiguousarray(chw)

    def detect_tree_boxes(self, img_bgr, conf_thresh: float = 0.25, iou_thresh: float = 0.45, max_detections: int = 8):
        """Phát hiện nhiều cây trong ảnh, lọc các khung trùng nhau bằng NMS."""
        if self.det_sess is None:
            return []

        np = self.np
        h, w = img_bgr.shape[:2]
        inp_name = self.det_sess.get_inputs()[0].name
        tensor = self._preprocess(img_bgr, self.yolo_imgsz)
        outputs = self.det_sess.run(None, {inp_name: tensor})
        preds = outputs[0]

        # Chuẩn hóa shape từ [1, 4+nc, N] sang [N, 4+nc]
        if preds.ndim == 3:
            preds = preds[0]
        if preds.shape[0] < preds.shape[1]:
            preds = preds.T

        if preds.shape[1] < 5:
            return []

        boxes_xywh = preds[:, :4]
        class_scores = preds[:, 4:]
        class_ids = np.argmax(class_scores, axis=1)
        scores = class_scores[np.arange(len(class_scores)), class_ids]

        scale_x = w / float(self.yolo_imgsz)
        scale_y = h / float(self.yolo_imgsz)

        candidates = []
        for idx, score in enumerate(scores):
            conf = float(score)
            if conf < conf_thresh:
                continue
            cx, cy, bw, bh = boxes_xywh[idx]
            x1 = max(0, int((cx - bw / 2.0) * scale_x))
            y1 = max(0, int((cy - bh / 2.0) * scale_y))
            x2 = min(w, int((cx + bw / 2.0) * scale_x))
            y2 = min(h, int((cy + bh / 2.0) * scale_y))
            if x2 - x1 < 10 or y2 - y1 < 10:
                continue

            cls_id = int(class_ids[idx])
            label = self.classes[cls_id] if 0 <= cls_id < len(self.classes) else f"class_{cls_id}"
            candidates.append({
                "x1": x1,
                "y1": y1,
                "x2": x2,
                "y2": y2,
                "bbox": {
                    "x": round(x1 / w, 6),
                    "y": round(y1 / h, 6),
                    "width": round((x2 - x1) / w, 6),
                    "height": round((y2 - y1) / h, 6),
                },
                "confidence": round(conf, 4),
                "class_id": cls_id,
                "species_label": label,
            })

        candidates.sort(key=lambda item: item["confidence"], reverse=True)
        kept = []
        for candidate in candidates:
            x1, y1, x2, y2 = candidate["x1"], candidate["y1"], candidate["x2"], candidate["y2"]
            overlaps = False
            for chosen in kept:
                xx1 = max(x1, chosen["x1"])
                yy1 = max(y1, chosen["y1"])
                xx2 = min(x2, chosen["x2"])
                yy2 = min(y2, chosen["y2"])
                intersection = max(0, xx2 - xx1) * max(0, yy2 - yy1)
                area_a = (x2 - x1) * (y2 - y1)
                area_b = (chosen["x2"] - chosen["x1"]) * (chosen["y2"] - chosen["y1"])
                union = area_a + area_b - intersection
                if union > 0 and intersection / union > iou_thresh:
                    overlaps = True
                    break
            if not overlaps:
                kept.append(candidate)
            if len(kept) >= max_detections:
                break
        return kept

    def detect_best_tree_box(self, img_bgr, conf_thresh: float = 0.25):
        """Phát hiện khung cây có độ tin cậy cao nhất bằng tree_yolo.onnx."""
        detections = self.detect_tree_boxes(img_bgr, conf_thresh=conf_thresh, max_detections=1)
        return detections[0] if detections else None

    def encode_crop(self, crop_bgr):
        """Mã hóa một vùng ảnh BGR thành vector đặc trưng chuẩn hóa L2."""
        if crop_bgr is None or crop_bgr.size == 0:
            raise ValueError("Vùng ảnh cây rỗng, không thể mã hóa vector")
        inp_name = self.enc_sess.get_inputs()[0].name
        tensor = self._preprocess(crop_bgr, self.encoder_imgsz)
        vec = self.enc_sess.run(None, {inp_name: tensor})[0][0].astype(self.np.float64)

        norm = float(self.np.linalg.norm(vec))
        if norm > 1e-12:
            vec = vec / norm

        return {
            "vector": [round(float(x), 8) for x in vec],
            "dim": int(len(vec)),
            "model_name": self.model_name,
        }

    def encode_image(self, image_path: Path, use_detector_crop: bool = True):
        """Mã hóa 1 ảnh cây thành vector chuẩn hóa L2."""
        cv2, np = self.cv2, self.np
        img_bgr = cv2.imread(str(image_path))
        if img_bgr is None:
            raise ValueError(f"Không đọc được file ảnh: {image_path}")

        det_info = self.detect_best_tree_box(img_bgr) if use_detector_crop and self.det_sess is not None else None
        if use_detector_crop and self.det_sess is not None and det_info is None:
            raise ValueError("YOLO không phát hiện được cây trong ảnh; ảnh này chưa được gắn vector.")

        crop_bgr = (
            img_bgr[det_info["y1"]:det_info["y2"], det_info["x1"]:det_info["x2"]]
            if det_info is not None
            else img_bgr
        )

        result = self.encode_crop(crop_bgr)
        result["detection"] = det_info
        return result


def attach_vector_to_tree(conn, tree_id: int, embed_result: dict, image_ref: str = None):
    """Lưu vector ảnh vào tree_embeddings và cập nhật vector đại diện lên đúng cây trong campus_features."""
    import numpy as np

    cur = conn.cursor()
    vec = embed_result["vector"]
    dim = embed_result["dim"]
    model_name = embed_result["model_name"]
    det = embed_result.get("detection")
    species_label = det.get("species_label") if det else None

    if image_ref:
        cur.execute(
            """
            INSERT INTO tree_embeddings (tree_id, image_path, species_label, bbox_json, feature_vector, embedding_dim, model_name)
            VALUES (%s, %s, %s, %s::jsonb, %s, %s, %s);
            """,
            (
                tree_id,
                image_ref,
                species_label,
                json.dumps(det) if det else None,
                vec,
                dim,
                model_name,
            ),
        )

    # Tính trung bình cộng L2-normalized của mọi ảnh thuộc cây này (nếu có nhiều góc chụp)
    cur.execute(
        """
        SELECT feature_vector
        FROM tree_embeddings
        WHERE tree_id = %s AND embedding_dim = %s AND model_name = %s;
        """,
        (tree_id, dim, model_name),
    )
    rows = cur.fetchall()
    if rows:
        mat = np.array([r[0] for r in rows], dtype=np.float64)
        centroid = mat.mean(axis=0)
        norm = float(np.linalg.norm(centroid))
        if norm > 1e-12:
            centroid = centroid / norm
        final_vec = [round(float(x), 8) for x in centroid]
    else:
        final_vec = vec

    cur.execute(
        """
        UPDATE campus_features
        SET feature_vector = %s,
            embedding_dim = %s,
            embedding_model = %s,
            vector_updated_at = NOW()
        WHERE id = %s AND category = 'tree'
        RETURNING id, name, code, species;
        """,
        (final_vec, dim, model_name, tree_id),
    )
    updated = cur.fetchone()
    conn.commit()
    cur.close()
    return updated


def sync_trees_to_db(tree_id: int = None, image_path: str = None):
    import psycopg2

    embedder = OnnxTreeEmbedder()
    conn = psycopg2.connect(**get_db_config())

    results = []
    skipped = []
    if tree_id is not None and image_path:
        resolved = resolve_image_path(image_path)
        if not resolved:
            raise FileNotFoundError(f"Không tìm thấy ảnh: {image_path}")
        emb = embedder.encode_image(resolved)
        row = attach_vector_to_tree(conn, tree_id, emb, image_ref=str(resolved))
        results.append({"tree_id": tree_id, "dim": emb["dim"], "updated": bool(row)})
    else:
        cur = conn.cursor()
        cur.execute("""
            SELECT id, name, image_url
            FROM campus_features
            WHERE category = 'tree' AND ST_GeometryType(geom) = 'ST_Point'
            ORDER BY id ASC;
        """)
        trees = cur.fetchall()
        cur.execute("""
            SELECT tree_id, image_path
            FROM tree_annotations
            WHERE tree_id IS NOT NULL AND image_path IS NOT NULL AND image_path <> ''
            ORDER BY id ASC;
        """)
        ann_rows = cur.fetchall()
        cur.close()

        ann_by_tree = {}
        for tid, img_path in ann_rows:
            ann_by_tree.setdefault(tid, []).append(img_path)

        for tid, tname, img_url in trees:
            candidate_images = []
            seen_resolved = set()

            def add_candidate(ref):
                resolved = resolve_image_path(ref)
                if not resolved:
                    return
                key = str(resolved.resolve())
                if key not in seen_resolved:
                    seen_resolved.add(key)
                    candidate_images.append((resolved, ref))

            if img_url:
                add_candidate(img_url)

            for ann_img in ann_by_tree.get(tid, []):
                add_candidate(ann_img)

            # Kiểm tra thêm thư mục ảnh riêng theo ID cây: ai/raw_images/tree_<id>/
            tree_folder = RAW_IMAGES_DIR / f"tree_{tid}"
            if tree_folder.exists():
                for p in sorted(tree_folder.glob("*")):
                    if p.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp", ".bmp"}:
                        add_candidate(str(p))

            for img_file, img_ref in candidate_images:
                try:
                    emb = embedder.encode_image(img_file)
                    attach_vector_to_tree(conn, tid, emb, image_ref=img_ref)
                    results.append({"tree_id": tid, "name": tname, "image": img_file.name, "dim": emb["dim"]})
                except Exception as exc:
                    skipped.append({"tree_id": tid, "image": img_file.name, "reason": str(exc)})
                    print(f"⚠️ Bỏ qua ảnh cây #{tid} ({img_file.name}): {exc}", file=sys.stderr)

    conn.close()
    output = {
        "success": True,
        "encoded_count": len(results),
        "skipped_count": len(skipped),
        "model_name": embedder.model_name,
        "results": results,
    }
    print(json.dumps(output, ensure_ascii=False))
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Mã hóa ảnh cây bằng ONNX & gắn vector vào bản đồ số")
    parser.add_argument("--tree-id", type=int, default=None)
    parser.add_argument("--image", type=str, default=None)
    parser.add_argument("--all", action="store_true", help="Mã hóa toàn bộ cây đã có ảnh trên bản đồ")
    args = parser.parse_args()

    try:
        sync_trees_to_db(tree_id=args.tree_id, image_path=args.image)
    except Exception as exc:
        print(json.dumps({"success": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
