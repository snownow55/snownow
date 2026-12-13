"""Probe the current bilingual, single-image Asari daily report in development."""

import argparse
import json
from datetime import datetime
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from zoneinfo import ZoneInfo

from PIL import Image, ImageOps

# Coordinates are relative to the 2026–27 report's A4 layout, scaled to 814×1150.
CELLS = {
    "title": (230, 65, 610, 105),
    "time": (305, 137, 520, 168),
    "stations": (319, 202, 719, 222),
    "temp_label": (165, 264, 277, 285),
    "peak_temp": (387, 260, 443, 283),
    "base_temp": (614, 260, 678, 283),
    "depth_label": (165, 322, 276, 345),
    "peak_depth": (387, 322, 443, 346),
    "base_depth": (614, 322, 678, 346),
}


def run(*command):
    return subprocess.run(command, capture_output=True, check=True, text=True, timeout=8).stdout


def vertical_offset(page):
    # Scanned copies shift within the page. Anchor against the first report-table
    # rule, which spans both the summit and base columns.
    gray = page.convert("L")
    width, height = gray.size
    left, right = round(75 * width / 814), round(745 * width / 814)
    rows = []
    for y in range(round(162 * height / 1150), round(185 * height / 1150)):
        dark = sum(gray.crop((left, y, right, y + 1)).histogram()[:128])
        if dark >= (right - left) * 0.9:
            rows.append(y)
    if not rows or any(after - before > 1 for before, after in zip(rows, rows[1:])):
        raise ValueError("Report table alignment is ambiguous")
    return rows[0] - round(169.4 * height / 1150)


def inspect_report(pdf, checked_at):
    with TemporaryDirectory() as directory:
        root = Path(directory)
        if not re.search(r"^Pages:\s+1$", run("pdfinfo", str(pdf)), re.MULTILINE):
            raise ValueError("Expected a one-page report")
        run("pdfimages", "-png", "-f", "1", "-l", "1", str(pdf), str(root / "report"))
        images = sorted(root.glob("report-*.png"))
        if len(images) != 1:
            raise ValueError("Expected one full-page image")
        with Image.open(images[0]) as page:
            if not (2400 <= page.width <= 2600 and 3400 <= page.height <= 3650):
                raise ValueError("Unexpected report image dimensions")
            offset = vertical_offset(page)
            cells = {}
            for name, box in CELLS.items():
                left, top, right, bottom = box
                crop = root / (name + ".png")
                page.crop((
                    round(left * page.width / 814), round(top * page.height / 1150) + offset,
                    round(right * page.width / 814), round(bottom * page.height / 1150) + offset,
                )).save(crop)
                numeric = name.endswith(("_depth", "_temp"))
                options = ("-c", "tessedit_char_whitelist=-0123456789.") if numeric else ()
                primary = run("tesseract", str(crop), "stdout", "-l", "eng", "--psm", "7", *options).strip()
                if numeric or name == "time":
                    with Image.open(crop) as cell:
                        ImageOps.expand(cell, border=12, fill=255).save(crop)
                    repeated = run("tesseract", str(crop), "stdout", "-l", "eng", "--psm", "7", *options).strip()
                    if primary != repeated:
                        primary = ""
                cells[name] = primary

    if (cells["title"] != "ASARI SNOW RESORT" or not re.search(r"\bPeak\b.*\bBase\b", cells["stations"])
            or cells["temp_label"] != "Temperature" or cells["depth_label"] != "Snow Depth"):
        raise ValueError("Report headers do not match the current layout")
    tokyo = ZoneInfo("Asia/Tokyo")
    report_at = datetime.strptime(cells["time"], "%Y/%m/%d %H:%M").replace(tzinfo=tokyo)
    if report_at.date() != checked_at.astimezone(tokyo).date() or report_at > checked_at:
        raise ValueError("Report date is stale or future")

    def measure(cell, minimum, maximum, unit):
        if not re.fullmatch(r"-?\d{1,3}(?:\.\d)?", cells[cell]):
            return None
        value = float(cells[cell])
        return {"value": value, "unit": unit} if minimum <= value <= maximum else None

    stations = []
    for prefix, kind, name in (("peak", "summit", "山頂"), ("base", "base", "山麓")):
        depth = measure(prefix + "_depth", 0, 3000, "cm")
        temperature = measure(prefix + "_temp", -90, 65, "C")
        stations.append({
            "status": "success" if depth or temperature else "missing",
            "observation_date": report_at.date().isoformat(), "location_kind": kind, "location_name": name,
            "snow_depth": depth, "temperature": temperature,
        })
    return {"report_at": report_at.isoformat(), "checked_at": checked_at.isoformat(), "stations": stations}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path)
    parser.add_argument("--checked-at", required=True, type=datetime.fromisoformat)
    args = parser.parse_args()
    if args.checked_at.tzinfo is None:
        parser.error("--checked-at requires a time-zone offset")
    print(json.dumps(inspect_report(args.pdf.resolve(), args.checked_at), ensure_ascii=False, indent=2))
