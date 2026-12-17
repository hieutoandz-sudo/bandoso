"""Cấu hình dùng chung cho pipeline AI nhận diện & mã hóa vector cây xanh HUST."""
import os
import re
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BASE_DIR.parent
SERVER_DIR = PROJECT_ROOT / "server"
UPLOADS_DIR = SERVER_DIR / "uploads"

RAW_IMAGES_DIR = BASE_DIR / "raw_images"
ANNOTATIONS_DIR = BASE_DIR / "annotations"
DATASET_DIR = BASE_DIR / "dataset"
MODELS_DIR = BASE_DIR / "models"
RUNS_DIR = BASE_DIR / "runs"

# Đường dẫn model mặc định
PT_MODEL_PATH = MODELS_DIR / "tree_yolo_best.pt"
YOLO_ONNX_PATH = MODELS_DIR / "tree_yolo.onnx"
ENCODER_ONNX_PATH = MODELS_DIR / "tree_encoder.onnx"
ENCODER_META_PATH = MODELS_DIR / "tree_encoder_meta.json"
DATA_YAML_PATH = DATASET_DIR / "data.yaml"

# Danh sách lớp mặc định tương ứng với các lớp cây trên bản đồ số
DEFAULT_CLASSES = [
    "Lộc vừng",
    "Hoa sữa",
    "Cây sung",
    "Cây xanh khác",
]

CLASS_ALIASES = {
    "loc vung": "Lộc vừng",
    "lộc vừng": "Lộc vừng",
    "cây lộc vừng": "Lộc vừng",
    "hoa sua": "Hoa sữa",
    "hoa sữa": "Hoa sữa",
    "cây hoa sữa": "Hoa sữa",
    "cay sung": "Cây sung",
    "cây sung": "Cây sung",
    "sung": "Cây sung",
}

YOLO_IMG_SIZE = 640
ENCODER_IMG_SIZE = 224


def ensure_directories():
    """Tạo đầy đủ các thư mục làm việc cho AI pipeline."""
    for d in [
        RAW_IMAGES_DIR,
        ANNOTATIONS_DIR,
        DATASET_DIR / "images" / "train",
        DATASET_DIR / "images" / "val",
        DATASET_DIR / "labels" / "train",
        DATASET_DIR / "labels" / "val",
        MODELS_DIR,
        RUNS_DIR,
    ]:
        d.mkdir(parents=True, exist_ok=True)


def normalize_species_label(label: str) -> str:
    """Chuẩn hóa tên loài cây về đúng nhóm lớp YOLO."""
    if not label:
        return "Cây xanh khác"
    key = label.strip().lower()
    if key in CLASS_ALIASES:
        return CLASS_ALIASES[key]
    for alias, canonical in CLASS_ALIASES.items():
        if alias in key:
            return canonical
    return "Cây xanh khác"


def get_class_id(label: str, classes=None) -> int:
    classes = classes or DEFAULT_CLASSES
    canonical = normalize_species_label(label)
    if canonical in classes:
        return classes.index(canonical)
    return len(classes) - 1


def get_db_config() -> dict:
    """Đọc cấu hình PostgreSQL từ env hoặc server/db.js."""
    cfg = {
        "user": os.environ.get("PGUSER", "postgres"),
        "host": os.environ.get("PGHOST", "localhost"),
        "database": os.environ.get("PGDATABASE", "hust_map"),
        "password": os.environ.get("PGPASSWORD", "123456"),
        "port": int(os.environ.get("PGPORT", 5432)),
    }
    db_js = SERVER_DIR / "db.js"
    if db_js.exists():
        content = db_js.read_text(encoding="utf-8", errors="ignore")
        for field in ["user", "host", "database", "password"]:
            m = re.search(rf"{field}\s*:\s*['\"]([^'\"]+)['\"]", content)
            if m and field.upper() not in os.environ:
                cfg[field] = m.group(1)
        m_port = re.search(r"port\s*:\s*(\d+)", content)
        if m_port and "PGPORT" not in os.environ:
            cfg["port"] = int(m_port.group(1))
    return cfg
