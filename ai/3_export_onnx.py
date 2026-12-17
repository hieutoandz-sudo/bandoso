"""
Bước 3: Xuất mô hình YOLO (.pt) sang định dạng ONNX (.onnx) và tạo Vector Encoder ONNX.

Đầu ra gồm 2 file ONNX chuẩn hóa:
  1) ai/models/tree_yolo.onnx    : Mô hình YOLO detect vùng cây + phân loại loài cây.
  2) ai/models/tree_encoder.onnx : Bộ mã hóa đặc trưng trích xuất trực tiếp từ backbone của
                                   mô hình .pt (GlobalAvgPool + L2 Normalize -> vector đặc trưng)
                                   dùng để phân biệt từng cá thể cây cụ thể trên bản đồ số.
"""
import argparse
import json
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

AI_SCRIPT_DIR = str(Path(__file__).resolve().parent)
if AI_SCRIPT_DIR not in sys.path:
    sys.path.insert(0, AI_SCRIPT_DIR)

from config import (
    DEFAULT_CLASSES,
    ENCODER_IMG_SIZE,
    ENCODER_META_PATH,
    ENCODER_ONNX_PATH,
    MODELS_DIR,
    PT_MODEL_PATH,
    YOLO_IMG_SIZE,
    YOLO_ONNX_PATH,
    ensure_directories,
)


def build_yolo_backbone_encoder(yolo_model, img_size: int = ENCODER_IMG_SIZE):
    """
    Tách phần Backbone trích xuất đặc trưng từ mô hình YOLO (.pt),
    thêm GlobalAveragePooling + L2 Normalization để xuất thành encoder vector .onnx.
    """
    import torch
    import torch.nn as nn
    import torch.nn.functional as F

    detection_model = yolo_model.model
    layers = detection_model.model

    # Tìm điểm kết thúc Backbone (trước tầng Upsample / Concat đầu tiên của Neck)
    backbone_end_idx = len(layers)
    for idx, layer in enumerate(layers):
        cls_name = layer.__class__.__name__.lower()
        if "upsample" in cls_name or "concat" in cls_name or "detect" in cls_name:
            backbone_end_idx = idx
            break

    backbone_seq = nn.Sequential(*list(layers[:backbone_end_idx]))
    backbone_seq.eval()

    class YoloBackboneEncoder(nn.Module):
        def __init__(self, backbone):
            super().__init__()
            self.backbone = backbone
            self.pool = nn.AdaptiveAvgPool2d((1, 1))

        def forward(self, x):
            feat = self.backbone(x)
            if isinstance(feat, (tuple, list)):
                feat = feat[-1]
            pooled = self.pool(feat)
            flat = torch.flatten(pooled, 1)
            return F.normalize(flat, p=2, dim=1)

    encoder = YoloBackboneEncoder(backbone_seq)
    encoder.eval()

    # Suy luận số chiều vector đầu ra
    with torch.no_grad():
        dummy = torch.zeros(1, 3, img_size, img_size)
        out = encoder(dummy)
        emb_dim = int(out.shape[1])

    return encoder, emb_dim


def export_pt_to_onnx(
    pt_path: Path = PT_MODEL_PATH,
    yolo_imgsz: int = YOLO_IMG_SIZE,
    encoder_imgsz: int = ENCODER_IMG_SIZE,
    opset: int = 12,
):
    ensure_directories()

    if not pt_path.exists():
        print(
            f"❌ Không tìm thấy file trọng số .pt tại: {pt_path}\n"
            "   Hãy chạy 'python 2_train_yolo.py' trước hoặc truyền '--pt-path <đường_dẫn.pt>'.",
            file=sys.stderr,
        )
        sys.exit(1)

    try:
        import onnx
        import onnxruntime as ort
        import torch
        from ultralytics import YOLO
    except ImportError as exc:
        print(f"❌ Thiếu thư viện AI ({exc}). Hãy chạy setup_ai.bat trước.", file=sys.stderr)
        sys.exit(1)

    print(f"📦 Đang nạp mô hình .pt: {pt_path}")
    yolo = YOLO(str(pt_path))

    # 1. Xuất Detector YOLO (.pt -> tree_yolo.onnx)
    print(f"🔄 Đang xuất Detector YOLO sang ONNX ({yolo_imgsz}x{yolo_imgsz})...")
    exported_path = Path(
        yolo.export(
            format="onnx",
            imgsz=yolo_imgsz,
            simplify=True,
            dynamic=False,
            opset=opset,
        )
    )
    if exported_path.resolve() != YOLO_ONNX_PATH.resolve():
        shutil.move(str(exported_path), str(YOLO_ONNX_PATH))

    onnx_det = onnx.load(str(YOLO_ONNX_PATH))
    onnx.checker.check_model(onnx_det)
    det_sess = ort.InferenceSession(str(YOLO_ONNX_PATH), providers=["CPUExecutionProvider"])
    print(f"✅ Đã xuất Detector ONNX: {YOLO_ONNX_PATH} (inputs: {[i.name for i in det_sess.get_inputs()]})")

    # 2. Xuất Feature Vector Encoder từ chính backbone của mô hình .pt (.pt -> tree_encoder.onnx)
    print(f"🔄 Đang tách backbone .pt xuất sang Vector Encoder ONNX ({encoder_imgsz}x{encoder_imgsz})...")
    encoder, emb_dim = build_yolo_backbone_encoder(yolo, img_size=encoder_imgsz)
    dummy_input = torch.randn(1, 3, encoder_imgsz, encoder_imgsz)

    torch.onnx.export(
        encoder,
        dummy_input,
        str(ENCODER_ONNX_PATH),
        export_params=True,
        opset_version=opset,
        do_constant_folding=True,
        input_names=["images"],
        output_names=["embedding"],
        dynamic_axes={"images": {0: "batch_size"}, "embedding": {0: "batch_size"}},
        dynamo=False,
    )

    onnx_enc = onnx.load(str(ENCODER_ONNX_PATH))
    onnx.checker.check_model(onnx_enc)
    enc_sess = ort.InferenceSession(str(ENCODER_ONNX_PATH), providers=["CPUExecutionProvider"])

    # Lấy tên lớp thực tế từ model .pt
    names_dict = getattr(yolo, "names", None) or {}
    classes = [names_dict[k] for k in sorted(names_dict.keys())] if names_dict else DEFAULT_CLASSES

    meta = {
        "source_pt": str(pt_path),
        "yolo_onnx": str(YOLO_ONNX_PATH),
        "encoder_onnx": str(ENCODER_ONNX_PATH),
        "model_name": f"{pt_path.stem}_onnx_{emb_dim}d",
        "embedding_dim": emb_dim,
        "yolo_imgsz": yolo_imgsz,
        "encoder_imgsz": encoder_imgsz,
        "classes": classes,
        "detector_enabled": True,
        "exported_at": datetime.now(timezone.utc).isoformat(),
    }
    ENCODER_META_PATH.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"✅ Đã xuất Vector Encoder ONNX: {ENCODER_ONNX_PATH} (Chiều vector: {emb_dim}D)")
    print(f"   Kiểm tra ONNX Runtime inputs: {[i.name for i in enc_sess.get_inputs()]}")
    print(json.dumps({"success": True, **meta}, ensure_ascii=False))
    return meta


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Xuất model YOLO .pt sang ONNX & Vector Encoder ONNX")
    parser.add_argument("--pt-path", type=str, default=str(PT_MODEL_PATH))
    parser.add_argument("--yolo-imgsz", type=int, default=YOLO_IMG_SIZE)
    parser.add_argument("--encoder-imgsz", type=int, default=ENCODER_IMG_SIZE)
    parser.add_argument("--opset", type=int, default=17)
    args = parser.parse_args()

    export_pt_to_onnx(
        pt_path=Path(args.pt_path),
        yolo_imgsz=args.yolo_imgsz,
        encoder_imgsz=args.encoder_imgsz,
        opset=args.opset,
    )
