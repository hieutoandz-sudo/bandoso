"""Nhận diện cây thực tế bằng ONNX và so khớp vector với cây trong bản đồ."""
import argparse
import importlib.util
import itertools
import json
import sys
from pathlib import Path

AI_SCRIPT_DIR = str(Path(__file__).resolve().parent)
if AI_SCRIPT_DIR not in sys.path:
    sys.path.insert(0, AI_SCRIPT_DIR)

import cv2
import numpy as np

from config import get_db_config

_spec = importlib.util.spec_from_file_location(
    "encode_sync_mod", Path(__file__).resolve().parent / "4_encode_and_sync_db.py"
)
_encode_mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_encode_mod)
OnnxTreeEmbedder = _encode_mod.OnnxTreeEmbedder

SINGLE_DIRECT_THRESHOLD = 0.90
SINGLE_ACCEPT_THRESHOLD = 0.80
PANORAMA_ACCEPT_THRESHOLD = 0.80
MAP_NEIGHBOR_LIMIT = 12


def similarity_percent(similarity: float) -> float:
    return round(max(0.0, min(1.0, similarity)) * 100.0, 2)


def load_tree_vectors(expected_model_name: str):
    import psycopg2

    compatible_models = [expected_model_name]
    if expected_model_name == "mobilenet_v3_small_imagenet_fullframe_v1":
        # Same pretrained weights and full-frame preprocessing used before model names were versioned.
        compatible_models.append("mobilenet_v3_small_imagenet")

    conn = psycopg2.connect(**get_db_config())
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT id, name, code, species, description, image_url,
                   ST_Y(geom) AS latitude, ST_X(geom) AS longitude,
                   feature_vector, embedding_model
            FROM campus_features
            WHERE category = 'tree'
              AND ST_GeometryType(geom) = 'ST_Point'
              AND feature_vector IS NOT NULL
              AND embedding_model = ANY(%s);
            """,
            (compatible_models,),
        )
        rows = cur.fetchall()
        cur.execute("""
            SELECT e.tree_id, e.feature_vector, e.embedding_dim, e.model_name
            FROM tree_embeddings e
            JOIN campus_features f ON f.id = e.tree_id
            WHERE f.category = 'tree'
              AND e.embedding_dim = f.embedding_dim
              AND e.model_name = f.embedding_model
            ORDER BY e.id ASC;
        """)
        embedding_rows = cur.fetchall()
        cur.close()
    finally:
        conn.close()

    trees = []
    trees_by_id = {}
    for row in rows:
        tid, name, code, species, desc, img_url, lat, lng, feature_vector, model_name = row
        centroid = np.asarray(feature_vector, dtype=np.float64)
        item = {
            "id": tid,
            "name": name,
            "code": code,
            "species": species,
            "description": desc,
            "image_url": img_url,
            "latitude": float(lat),
            "longitude": float(lng),
            "vector": centroid,
            "reference_vectors": [],
            "embedding_model": model_name,
        }
        trees.append(item)
        trees_by_id[tid] = item

    for tree_id, feature_vector, embedding_dim, model_name in embedding_rows:
        tree = trees_by_id.get(tree_id)
        if not tree or model_name != tree["embedding_model"]:
            continue
        vector = np.asarray(feature_vector, dtype=np.float64)
        if vector.shape == tree["vector"].shape and len(vector) == embedding_dim:
            tree["reference_vectors"].append(vector)
    return trees


def rank_matches(query_vector, trees, top_k: int):
    query_norm = float(np.linalg.norm(query_vector))
    matches = []
    for tree in trees:
        candidates = tree.get("reference_vectors") or [tree["vector"]]
        similarities = []
        for vector in candidates:
            if vector.shape != query_vector.shape:
                continue
            denominator = query_norm * float(np.linalg.norm(vector))
            similarity = float(np.dot(query_vector, vector) / denominator) if denominator > 1e-12 else 0.0
            similarities.append(similarity)
        if not similarities:
            continue
        similarities.sort(reverse=True)
        best = similarities[0]
        representative_score = (0.7 * best) + (0.3 * float(np.mean(similarities[:3])))
        item = {key: value for key, value in tree.items() if key not in {"vector", "reference_vectors"}}
        item["similarity"] = round(representative_score, 5)
        item["similarity_percent"] = similarity_percent(representative_score)
        item["matched_reference_count"] = len(similarities)
        # Giữ trường cũ để tương thích với giao diện nhận diện ảnh tĩnh.
        item["confidence_percent"] = item["similarity_percent"]
        matches.append(item)
    matches.sort(key=lambda item: item["similarity"], reverse=True)
    return matches[:max(1, top_k)]


def count_compatible_trees(query_dim: int, trees) -> int:
    return sum(1 for tree in trees if tree["vector"].shape == (query_dim,))


def haversine_meters(tree_a, tree_b) -> float:
    earth_radius_m = 6_371_000.0
    lat_a, lon_a = np.radians([tree_a["latitude"], tree_a["longitude"]])
    lat_b, lon_b = np.radians([tree_b["latitude"], tree_b["longitude"]])
    d_lat = lat_b - lat_a
    d_lon = lon_b - lon_a
    value = np.sin(d_lat / 2.0) ** 2 + np.cos(lat_a) * np.cos(lat_b) * np.sin(d_lon / 2.0) ** 2
    return float(2.0 * earth_radius_m * np.arcsin(np.sqrt(np.clip(value, 0.0, 1.0))))


def are_map_neighbors(target_id, neighbor_ids, trees) -> bool:
    by_id = {tree["id"]: tree for tree in trees}
    target = by_id.get(target_id)
    if target is None:
        return False
    nearby_ids = {
        tree["id"]
        for tree in sorted(
            (tree for tree in trees if tree["id"] != target_id),
            key=lambda tree: haversine_meters(target, tree),
        )[:MAP_NEIGHBOR_LIMIT]
    }
    return all(tree_id in nearby_ids for tree_id in neighbor_ids)


def make_three_region_detections(image_bgr):
    """Fallback for encoder-only installs: center strip is target, side strips are neighbors."""
    height, width = image_bgr.shape[:2]
    edges = [0, width // 3, (2 * width) // 3, width]
    regions = []
    for x1, x2 in ((edges[1], edges[2]), (edges[0], edges[1]), (edges[2], edges[3])):
        x2 = max(x1 + 1, x2)
        regions.append({
            "x1": x1,
            "y1": 0,
            "x2": x2,
            "y2": height,
            "bbox": {
                "x": round(x1 / width, 6),
                "y": 0.0,
                "width": round((x2 - x1) / width, 6),
                "height": 1.0,
            },
            "confidence": 0.0,
            "species_label": "Vùng ảnh panorama",
        })
    return regions


def recognize_single(image_bgr, embedder, trees, top_k: int):
    detected = (
        embedder.detect_tree_boxes(image_bgr, conf_thresh=0.40, max_detections=1)
        if embedder.det_sess is not None else []
    )
    detection = detected[0] if detected else None
    if detection is None and embedder.det_sess is not None:
        return {
            "success": True,
            "mode": "single",
            "detection": None,
            "matches": [],
            "total_vectorized_trees": len(trees),
            "no_tree_detected": True,
            "needs_wide_view": False,
            "needs_vectors": not bool(trees),
            "prompt": "Chưa phát hiện thấy cây trong ảnh. Hãy chụp rõ thân và tán cây, đủ sáng; ảnh không có cây sẽ không được so vector.",
        }

    crop = (
        image_bgr[detection["y1"] : detection["y2"], detection["x1"] : detection["x2"]]
        if detection else image_bgr
    )

    encoded = embedder.encode_crop(crop)
    all_matches = rank_matches(np.asarray(encoded["vector"], dtype=np.float64), trees, len(trees))
    matches = all_matches[: max(1, top_k)]
    compatible_count = count_compatible_trees(encoded["dim"], trees)

    above_90 = [item for item in all_matches if item["similarity"] > SINGLE_DIRECT_THRESHOLD]
    above_threshold = [item for item in all_matches if item["similarity"] >= SINGLE_ACCEPT_THRESHOLD]
    unique_above_90 = len(above_90) == 1
    multiple_above_90 = len(above_90) > 1
    multiple_above_threshold = len(above_threshold) > 1
    top_sim = all_matches[0]["similarity"] if all_matches else 0.0
    in_uncertain_band = bool(all_matches) and not unique_above_90 and top_sim >= SINGLE_ACCEPT_THRESHOLD
    low_similarity = not all_matches or top_sim < SINGLE_ACCEPT_THRESHOLD
    needs_wide_view = compatible_count > 0 and not unique_above_90

    def format_candidates(items):
        return ", ".join(
            f"{item.get('code') or item.get('name') or ('#' + str(item['id']))} ({item['similarity_percent']:.1f}%)"
            for item in items[:3]
        )

    prompt = None
    if compatible_count == 0:
        prompt = "Chưa có vector cùng chiều để so khớp ảnh này. Hãy kiểm tra lại model ONNX và mã hóa vector cây."
    elif unique_above_90:
        prompt = None
    elif multiple_above_90:
        prompt = (
            f"Có {len(above_90)} cây cùng đạt hơn 90% ({format_candidates(above_90)}). "
            "Hãy quay toàn cảnh 3 cây liền kề (đặt cây cần tìm ở giữa) để AI chọn nhóm có điểm cao nhất."
        )
    elif in_uncertain_band and multiple_above_threshold:
        prompt = (
            f"Có {len(above_threshold)} cây cùng đạt trong khoảng 80%–90% ({format_candidates(above_threshold)}). "
            "Hãy quay toàn cảnh 3 cây liền kề (đặt cây cần tìm ở giữa) để AI chọn nhóm có điểm cao nhất."
        )
    elif in_uncertain_band:
        top_item = all_matches[0]
        top_label = top_item.get("code") or top_item.get("name") or f"#{top_item['id']}"
        prompt = (
            f"Ứng viên cao nhất là {top_label} ({top_item['similarity_percent']:.1f}%, trong khoảng 80%–90%, chưa vượt 90%). "
            "Hãy quay toàn cảnh 3 cây liền kề (đặt cây cần tìm ở giữa) để AI chọn nhóm cao nhất."
        )
    elif low_similarity:
        prompt = "Điểm ứng viên cao nhất dưới 80%. Hãy quay toàn cảnh 3 cây liền kề, đặt cây cần tìm ở giữa khung để chọn nhóm cao nhất."

    return {
        "success": True,
        "mode": "single",
        "query_dim": encoded["dim"],
        "model_name": encoded["model_name"],
        "detection": detection,
        "used_full_image": detection is None,
        "total_vectorized_trees": compatible_count,
        "matches": matches,
        "above_90_count": len(above_90),
        "above_threshold_count": len(above_threshold),
        "above_threshold_matches": above_threshold[: max(3, top_k)],
        "multiple_candidates_above_threshold": multiple_above_threshold or multiple_above_90,
        "in_uncertain_band": in_uncertain_band,
        "needs_wide_view": needs_wide_view,
        "direct_threshold": SINGLE_DIRECT_THRESHOLD,
        "accept_threshold": SINGLE_ACCEPT_THRESHOLD,
        "score_type": "cosine_similarity_not_probability",
        "needs_vectors": compatible_count == 0,
        "prompt": prompt,
    }


def recognize_panorama(image_bgr, embedder, trees, top_k: int):
    used_region_fallback = embedder.det_sess is None
    detected = (
        make_three_region_detections(image_bgr)
        if used_region_fallback
        else embedder.detect_tree_boxes(image_bgr, conf_thresh=0.40, max_detections=8)
    )
    if not used_region_fallback and len(detected) < 3:
        return {
            "success": True,
            "mode": "panorama",
            "needs_three_trees": True,
            "detection_count": len(detected),
            "detections": [],
            "prompt": f"AI mới thấy {len(detected)} cây. Hãy lùi lại hoặc lia camera để thấy rõ ít nhất 3 cây trong cùng khung hình, sau đó chụp lại.",
        }

    # Cây cần tìm được hiểu là cây lớn nhất trong khung; chọn hai cây gần nhất làm mốc.
    center_x = lambda item: (item["x1"] + item["x2"]) / 2.0
    area = lambda item: (item["x2"] - item["x1"]) * (item["y2"] - item["y1"])
    target = detected[0] if used_region_fallback else max(detected, key=area)
    neighbors = sorted(
        (item for item in detected if item is not target),
        key=lambda item: abs(center_x(item) - center_x(target)),
    )[:2]
    neighbors.sort(key=center_x)
    selected = [target, *neighbors]
    weights = [0.50, 0.25, 0.25]

    per_tree = []
    for index, (detection, weight) in enumerate(zip(selected, weights), start=1):
        crop = image_bgr[detection["y1"] : detection["y2"], detection["x1"] : detection["x2"]]
        encoded = embedder.encode_crop(crop)
        matches = rank_matches(np.asarray(encoded["vector"], dtype=np.float64), trees, max(top_k, 10))
        per_tree.append({
            "index": index,
            "role": "target" if index == 1 else "neighbor",
            "weight": weight,
            "bbox": detection["bbox"],
            "detection": {
                "confidence": detection["confidence"],
                "species_label": detection["species_label"],
            },
            "query_dim": encoded["dim"],
            "matches": matches,
        })

    # Chọn bộ ba cây liền kề khác ID có điểm nhóm cao nhất (0.5 / 0.25 / 0.25).
    choices = [tree["matches"][: min(10, len(tree["matches"]))] for tree in per_tree]
    assignments = []
    unique_assignment_count = 0
    if all(choices):
        for combination in itertools.product(*choices):
            ids = [item["id"] for item in combination]
            if len(set(ids)) == len(ids):
                unique_assignment_count += 1
                if not are_map_neighbors(ids[0], ids[1:], trees):
                    continue
                score = sum(
                    detected_tree["weight"] * match["similarity"]
                    for detected_tree, match in zip(per_tree, combination)
                )
                assignments.append((score, combination))
    assignments.sort(key=lambda item: item[0], reverse=True)

    assignment_margin = None
    group_score = None
    candidate_groups = []
    if assignments:
        group_score = assignments[0][0]
        for detected_tree, assigned in zip(per_tree, assignments[0][1]):
            detected_tree["match"] = {
                **assigned,
                "group_score": round(group_score, 5),
                "group_score_percent": similarity_percent(group_score),
            }
        if len(assignments) > 1:
            assignment_margin = round(assignments[0][0] - assignments[1][0], 5)
        for rank_idx, (g_score, comb) in enumerate(assignments[:3], start=1):
            candidate_groups.append({
                "rank": rank_idx,
                "group_score": round(g_score, 5),
                "group_score_percent": similarity_percent(g_score),
                "target_id": comb[0]["id"],
                "target_name": comb[0].get("name"),
                "tree_ids": [c["id"] for c in comb],
            })
    else:
        for detected_tree in per_tree:
            detected_tree["match"] = detected_tree["matches"][0] if detected_tree["matches"] else None

    low_similarity = group_score is None or group_score < PANORAMA_ACCEPT_THRESHOLD
    ambiguous = not assignments
    compatible_count = per_tree[0]["matches"] and count_compatible_trees(per_tree[0]["query_dim"], trees)
    compatible_count = compatible_count or 0
    return {
        "success": True,
        "mode": "panorama",
        "query_dim": per_tree[0]["query_dim"] if per_tree else None,
        "model_name": embedder.model_name,
        "total_vectorized_trees": compatible_count,
        "detection_count": len(detected),
        "used_region_fallback": used_region_fallback,
        "detections": per_tree,
        "candidate_groups": candidate_groups,
        "needs_vectors": compatible_count == 0,
        "assignment_margin": assignment_margin,
        "group_score": round(group_score, 5) if group_score is not None else None,
        "group_score_percent": similarity_percent(group_score) if group_score is not None else None,
        "accept_threshold": PANORAMA_ACCEPT_THRESHOLD,
        "score_weights": weights,
        "score_type": "weighted_cosine_similarity_not_probability",
        "ambiguous_panorama": ambiguous,
        "below_group_threshold": low_similarity,
        "needs_three_trees": False,
        "prompt": (
            "Chưa có vector cùng chiều để so khớp ảnh này. Hãy kiểm tra lại model ONNX và mã hóa vector cây."
            if compatible_count == 0 else (
                "Chưa tìm thấy bộ ba cây khác ID nằm liền kề nhau trên bản đồ. Hãy mã hóa vector cho các cây kề nhau quanh cây cần tìm."
                if unique_assignment_count > 0 and not assignments else (
                    "Không thể gán ba cây khác nhau từ các vector đã lưu. Hãy kiểm tra đã mã hóa ít nhất ba cây trên bản đồ chưa."
                    if not assignments else None
                )
            )
        ),
    }


def recognize_tree_from_image(image_path: Path, top_k: int = 5, mode: str = "single"):
    embedder = OnnxTreeEmbedder()
    image_bgr = cv2.imread(str(image_path))
    if image_bgr is None:
        raise ValueError(f"Không đọc được file ảnh: {image_path}")

    trees = load_tree_vectors(embedder.model_name)
    if not trees:
        return {
            "success": True,
            "mode": mode,
            "total_vectorized_trees": 0,
            "matches": [],
            "detections": [],
            "needs_three_trees": False,
            "needs_vectors": True,
            "prompt": "Chưa có vector cây cùng model encoder để so khớp. Hãy mã hóa ảnh tham chiếu của cây trên bản đồ bằng encoder hiện tại.",
        }

    if mode == "panorama":
        return recognize_panorama(image_bgr, embedder, trees, top_k)
    return recognize_single(image_bgr, embedder, trees, top_k)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Nhận diện cây bằng ONNX vector và tọa độ trên bản đồ")
    parser.add_argument("--image", type=str, required=True)
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--mode", choices=["single", "panorama"], default="single")
    args = parser.parse_args()

    try:
        result = recognize_tree_from_image(Path(args.image), top_k=args.top_k, mode=args.mode)
        print(json.dumps(result, ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"success": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
