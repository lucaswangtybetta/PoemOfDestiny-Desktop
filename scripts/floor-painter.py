"""Run the default illustration providers without starting another HTTP server."""
from __future__ import annotations

import base64
import io
import json
from pathlib import Path
import secrets
import sys
import zipfile
from urllib.parse import urlsplit


class RenderFailure(Exception):
    pass


class NovelAIRequest:
    """Use the existing provider handler and its ZIP, V4 and sampler support in process."""

    def __init__(self, payload):
        self.payload = payload
        self.result = None
        self.code = None

    def _read_json_body(self):
        return self.payload, None

    def _extract_upstream_error_detail(self, code, _text):
        self.code = code
        return str(code)

    def _send_upstream_transport_error(self, _exc, stream=False):
        raise RenderFailure("无法连接 NovelAI，请检查地址与网络。")

    def _send_json(self, status, payload):
        if status != 200 or not payload.get("imageDataUrl"):
            message = {401: "密钥无效", 403: "没有访问权限", 402: "账户额度不足",
                       429: "请求过于频繁", 200: "返回结果中没有图片"}.get(self.code, "请检查模型和生成参数")
            raise RenderFailure(f"NovelAI 生成失败（{self.code or status}），{message}。")
        self.result = base64.b64decode(payload["imageDataUrl"].split(",", 1)[1], validate=True)


def render_novelai(data):
    """The older local provider hardcodes V3/V4 parameters. Send a single
    request for the new format, keeping the existing ZIP and image handling."""
    import requests

    target = data["style"]["baseUrl"].rstrip("/")
    if not urlsplit(target).path:
        target += "/ai/generate-image"
    key = data["key"].strip()
    if key.lower().startswith("bearer "):
        key = key[7:].strip()
    limit = 48 * 1024 * 1024
    try:
        with requests.post(target, json=data["job"], allow_redirects=False,
                           headers={"Authorization": "Bearer " + key, "Accept": "application/zip, image/*"},
                           stream=True, timeout=(12, 125)) as response:
            if response.status_code != 200:
                code = response.status_code
                reason = {401: "密钥无效", 403: "账号无此模型权限", 402: "账户额度不足",
                          429: "请求过于频繁"}.get(code, "请检查接口地址、模型和生成参数")
                raise RenderFailure(f"NovelAI 生成失败（{code}），{reason}。")
            buf = io.BytesIO()
            for chunk in response.iter_content(65536):
                if buf.tell() + len(chunk) > limit:
                    raise RenderFailure("图片响应超过 48 MB。")
                buf.write(chunk)
    except requests.RequestException:
        raise RenderFailure("无法连接 NovelAI，请检查地址与网络。") from None
    if zipfile.is_zipfile(buf):
        with zipfile.ZipFile(buf) as archive:
            for item in archive.infolist():
                if item.filename.lower().endswith((".png", ".jpeg", ".jpg", ".webp")) and item.file_size <= limit:
                    return archive.read(item)
        raise RenderFailure("NovelAI 返回的压缩包里没有可用图片。")
    return buf.getvalue()


def run(data):
    from PIL import Image

    channel = data["painter"]
    details = {}
    if channel == "novelai" and data.get("job"):
        job = data["job"]
        raw = render_novelai(data)
        details = {"model": job["model"], "seed": str(job["parameters"]["seed"]),
                   "prompt": job["input"], "negative": job["parameters"]["negative_prompt"]}
    elif channel == "novelai":
        config = data["style"]
        from server import AppHandler
        seed = config.get("seed")
        if seed is None:
            seed = secrets.randbits(32)
        job = NovelAIRequest({
            "settings": {**config, "apiKey": data["key"], "seed": seed, "imageCount": 1},
            "prompt": data["prompt"], "negativePrompt": config["negative"],
        })
        AppHandler._handle_novelai_image_test(job)
        raw = job.result
        details = {"model": config["model"], "seed": str(seed),
                   "prompt": data["prompt"], "negative": config["negative"]}
    elif channel == "comfyui":
        raw = base64.b64decode(data["image"], validate=True)
    else:
        raise RenderFailure("未知的出图渠道。")

    if not raw or len(raw) > 48 * 1024 * 1024:
        raise RenderFailure("图片为空或超过 48 MB。")
    with Image.open(io.BytesIO(raw)) as image:
        width, height = image.size
        if image.format not in {"JPEG", "PNG", "WEBP"} or width * height > 24000000:
            raise RenderFailure("不支持的图像格式或尺寸。")
        ext = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}[image.format]
        image.thumbnail((320, 420), Image.Resampling.LANCZOS, reducing_gap=2)
        target = Path(data["output"])
        image.convert("RGB").save(target.with_suffix(".thumb.jpg"), "JPEG", quality=85, optimize=True)
        target.with_suffix("." + ext).write_bytes(raw)
    return {"width": width, "height": height, "ext": ext, **details}


if __name__ == "__main__":
    sys.path.insert(0, str(Path(sys.argv[1]).resolve()))
    try:
        result = run(json.load(sys.stdin))
    except ImportError:
        result = {"error": "未找到默认生图模块或 Python 依赖，请检查生图目录、requests 和 Pillow。"}
    except RenderFailure as error:
        result = {"error": str(error)}
    except ValueError:
        result = {"error": "提示词或图片格式无效，请检查 Tag、风格与工作流。"}
    except Exception:
        result = {"error": "读取或保存图片失败，请检查图片格式及存储空间。"}
    print(json.dumps(result, ensure_ascii=False))
