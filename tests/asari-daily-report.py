"""Offline regression checks. Optionally supply the original scanned and spreadsheet PDFs."""
import runpy
import sys
import unittest
from datetime import datetime
from pathlib import Path

from PIL import Image, ImageDraw

ocr = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/check-asari-daily-report.py"))
reports = {
    "20261221073430": ("07:33", -12, 100, -7, 60),
    "20261218072613": ("07:24", -5, 100, 1, 55),
    "20261217073803": ("07:36", -10, 110, -5, 60),
    "20261212074517": ("07:23", -6, 80, -3, 40),
    "20261213080506": ("07:56", -7, 80, -4, 40),
    "20261216": ("07:52", -10, 110, -5, 60),
    "20261214080452": ("07:28", -10, 90, -6, 40),
}


class WeatherGrid(unittest.TestCase):
    def test_spreadsheet_columns(self):
        sample = """ASARI SNOW RESORT
            2026/12/16 07:52
            山 頂 ／ Peak        山 麓 ／ Base
            気 温 ／ Temperature    -10     -5
            積 雪 ／ Snow Depth     110     60"""
        cells = ocr["text_cells"](sample)
        self.assertEqual([cells[k] for k in ("peak_temp", "base_temp", "peak_depth", "base_depth")],
                         ["-10", "-5", "110", "60"])
        self.assertEqual(ocr["text_cells"](sample.replace("110", "0"))["peak_depth"], "0")
        for invalid in [sample.replace("Peak", "Base"), sample.replace("-10", ""),
                        sample.replace("110", ""), sample + "\n積雪 ／ Snow Depth 110 60"]:
            with self.assertRaises(ValueError):
                ocr["text_cells"](invalid)

    def test_optional_quality(self):
        label = "雪 質 ／ Snow Conditions "
        row = label + "圧雪（Groomed）／ 粉雪 （ Powder）"
        self.assertEqual(ocr["text_quality"]([row]), "圧雪／粉雪")
        self.assertEqual(ocr["text_quality"]([label + "粉雪"]), "粉雪")
        for rows in ([], [row + "／不明"], [label + "圧雪(Powder)"], [row, label + "湿雪"]):
            self.assertIsNone(ocr["text_quality"](rows))
        for rows, expected in [
            ([row, row], "圧雪／粉雪"),
            (["雪質：湿雪"], "湿雪"), (["Snow conditions Wet"], "湿雪"),
            (["雪質／Snow Conditions", "湿雪（Wet）"], "湿雪"),
            (["雪質 湿雪（Wet）／湿雪（Wet）"], "湿雪"),
            (["雪質 乾雪・ざらめ雪／乾雪"], "乾雪／ざらめ雪"),
            (["雪質／Snow Conditions 硬めの圧雪"], "硬めの圧雪"),
            (["雪質／Snow Conditions 圧雪(Groomed) 粉雪(Powder)"], "圧雪／粉雪"),
            (["雪質 不明"], None), (["天候 湿雪"], None), (["雪質 —"], None),
        ]:
            self.assertEqual(ocr["text_quality"](rows), expected, rows)

    def test_moving_grid_and_missing_boundary(self):
        for left, top in [(225, 517), (224, 532), (234, 436), (135, 345), (315, 640)]:
            with self.subTest(top=top):
                page = Image.new("L", (2482, 3510), "white")
                draw = ImageDraw.Draw(page)
                for y in (0, 93, 172, 265, 358, 451, 544, 637):
                    draw.line((left, top + y, left + 2060, top + y), fill=0, width=3)
                for x in (0, 673, 1406, 2060):
                    draw.line((left + x, top, left + x, top + 637), fill=0, width=3)
                boxes = ocr["report_boxes"](page)
                self.assertEqual(boxes["peak_temp"], (left + 683, top + 274, left + 1396, top + 349))
                self.assertEqual(boxes["base_depth"], (left + 1416, top + 460, left + 2050, top + 535))
                streak = page.copy()
                ImageDraw.Draw(streak).line((35, top + 239, 2450, top + 239), fill=0)
                self.assertEqual(ocr["report_boxes"](streak), boxes)
                # A second viable boundary must not silently move a cell.
                draw.line((left, top + 276, left + 2060, top + 276), fill=0, width=3)
                with self.assertRaises(ValueError):
                    ocr["report_boxes"](page)
                draw.rectangle((left, top + 274, left + 2060, top + 279), fill=255)
                draw.rectangle((left, top + 262, left + 2060, top + 268), fill=255)
                with self.assertRaises(ValueError):
                    ocr["report_boxes"](page)


def verify_pdf(path):
    stamp, peak, depth, base, base_depth = reports[path.stem]
    day = datetime.strptime(path.stem[:8], "%Y%m%d").date()
    checked = datetime.fromisoformat(f"{day}T09:00:00+09:00")
    result = ocr["inspect_report"](path, checked)
    assert result["report_at"] == f"{day}T{stamp}:00+09:00"
    assert [(s["location_kind"], s["temperature"]["value"], s["snow_depth"]["value"])
            for s in result["stations"]] == [("summit", peak, depth), ("base", base, base_depth)]
    expected = {"20261221073430": "圧雪", "20261217073803": "圧雪", "20261218072613": "湿雪"}.get(path.stem, "圧雪／粉雪")
    assert all(s["snow_quality"] == expected for s in result["stations"]), result
    print(path.name, "OK")


if __name__ == "__main__":
    for filename in sys.argv[1:]:
        verify_pdf(Path(filename))
    unittest.main(argv=sys.argv[:1])
