"""Create a compact, pretrained image encoder for vector search."""
import json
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
    YOLO_ONNX_PATH,
    YOLO_IMG_SIZE,
    ensure_directories,
)


def export_encoder():
    try:
        import numpy as np
        import onnx
        import onnxruntime as ort
        import torch
        import torch.nn as nn
        import torch.nn.functional as F
        from torchvision.models import MobileNet_V3_Small_Weights, mobilenet_v3_small
    except ImportError as exc:
        raise RuntimeError(f"Thiếu thư viện xuất encoder ({exc}). Hãy chạy ai/setup_ai.bat.") from exc

    ensure_directories()
    torch.set_num_threads(max(1, min(4, torch.get_num_threads())))
    source = mobilenet_v3_small(weights=MobileNet_V3_Small_Weights.DEFAULT).eval()

    class ImageEncoder(nn.Module):
        def __init__(self, model):
            super().__init__()
            self.features = model.features
            self.pool = model.avgpool
            self.register_buffer(
                "mean", torch.tensor([0.485, 0.456, 0.406], dtype=torch.float32).view(1, 3, 1, 1)
            )
            self.register_buffer(
                "std", torch.tensor([0.229, 0.224, 0.225], dtype=torch.float32).view(1, 3, 1, 1)
            )

        def forward(self, images):
            normalized = (images - self.mean) / self.std
            features = self.pool(self.features(normalized))
            flat = torch.flatten(features, 1)
            return F.normalize(flat, p=2, dim=1)

    encoder = ImageEncoder(source).eval()
    dummy = torch.zeros(1, 3, ENCODER_IMG_SIZE, ENCODER_IMG_SIZE, dtype=torch.float32)
    with torch.inference_mode():
        output = encoder(dummy)
    embedding_dim = int(output.shape[1])

    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    torch.onnx.export(
        encoder,
        dummy,
        str(ENCODER_ONNX_PATH),
        export_params=True,
        opset_version=17,
        do_constant_folding=True,
        input_names=["images"],
        output_names=["embedding"],
        dynamic_axes={"images": {0: "batch_size"}, "embedding": {0: "batch_size"}},
        dynamo=False,
    )

    onnx_model = onnx.load(str(ENCODER_ONNX_PATH))
    onnx.checker.check_model(onnx_model)
    session = ort.InferenceSession(str(ENCODER_ONNX_PATH), providers=["CPUExecutionProvider"])
    input_name = session.get_inputs()[0].name
    output_name = session.get_outputs()[0].name
    encoded = session.run([output_name], {input_name: np.zeros((1, 3, ENCODER_IMG_SIZE, ENCODER_IMG_SIZE), dtype=np.float32)})[0]
    if encoded.shape != (1, embedding_dim) or not np.isfinite(encoded).all():
        raise RuntimeError(f"Đầu ra encoder không hợp lệ: {encoded.shape}")

    detector_enabled = YOLO_ONNX_PATH.exists()
    metadata = {
        "model_name": "mobilenet_v3_small_imagenet_treecrop_v2" if detector_enabled else "mobilenet_v3_small_imagenet_fullframe_v1",
        "source_weights": "torchvision MobileNet_V3_Small_Weights.DEFAULT",
        "embedding_dim": embedding_dim,
        "encoder_imgsz": ENCODER_IMG_SIZE,
        "yolo_imgsz": YOLO_IMG_SIZE,
        "classes": DEFAULT_CLASSES,
        "detector_enabled": detector_enabled,
        "exported_at": datetime.now(timezone.utc).isoformat(),
    }
    ENCODER_META_PATH.write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"success": True, **metadata}, ensure_ascii=False))
    return metadata


if __name__ == "__main__":
    try:
        export_encoder()
    except Exception as exc:
        print(json.dumps({"success": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
