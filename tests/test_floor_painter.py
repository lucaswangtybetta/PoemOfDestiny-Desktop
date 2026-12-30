"""Offline checks for the final image writer. No model or API required."""
import base64
from io import BytesIO
from pathlib import Path
import runpy
import tempfile
import unittest

from PIL import Image

bridge = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts" / "floor-painter.py"))
run = bridge["run"]
failure = bridge["RenderFailure"]


class ImageWriterTest(unittest.TestCase):
    def test_user_workflow_dimensions_original_and_thumbnail(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "picture"
            data = BytesIO()
            Image.new("RGB", (704, 448), "navy").save(data, "PNG")
            result = run({"painter": "comfyui", "output": str(target),
                          "image": base64.b64encode(data.getvalue()).decode("ascii")})
            self.assertEqual(result, {"width": 704, "height": 448, "ext": "png"})
            self.assertEqual(target.with_suffix(".png").read_bytes(), data.getvalue())
            with Image.open(target.with_suffix(".thumb.jpg")) as thumbnail:
                self.assertEqual(thumbnail.size, (320, 204))

    def test_empty_and_unknown_channel_do_not_save(self):
        with tempfile.TemporaryDirectory() as folder:
            for painter in ("comfyui", "legacy"):
                with self.assertRaises(failure):
                    run({"painter": painter, "output": str(Path(folder) / "picture"), "image": ""})
            self.assertEqual(list(Path(folder).iterdir()), [])


if __name__ == "__main__":
    unittest.main()
