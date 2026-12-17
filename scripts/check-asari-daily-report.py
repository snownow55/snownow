"""Extract verified measurements from the bilingual Asari daily report."""

import argparse
import json
from datetime import datetime
from pathlib import Path
import re
import subprocess
import unicodedata
from tempfile import TemporaryDirectory
from zoneinfo import ZoneInfo

from PIL import Image, ImageFilter, ImageOps


def run(*command, timeout=8):
    return subprocess.run(command, capture_output=True, check=True, text=True, timeout=timeout).stdout


def rules(image, vertical=False):
    """Find the centres of long, thick rules, ignoring isolated text strokes."""
    if vertical:
        image = image.transpose(Image.Transpose.TRANSPOSE)
    bands = []
    for y in range(image.height):
        dark = sum(image.crop((0, y, image.width, y + 1)).histogram()[:128])
        if dark < image.width * (0.92 if vertical else 0.58):
            continue
        if not bands or y > bands[-1][1] + 2:
            bands.append([y, y])
        else:
            bands[-1][1] = y
    return [(a + b) // 2 for a, b in bands if b - a <= 10]


def report_boxes(page):
    # The scan moves on both axes. Locate the whole weather grid before
    # interpreting any individual line as a section boundary.
    width, height = page.size
    lines = rules(page.crop((0, 0, width, height * 2 // 5)))
    candidates = []
    for i in range(len(lines) - 7):
        grid = lines[i:i + 8]
        gaps = [b - a for a, b in zip(grid, grid[1:])]
        if all(0.020 * height < gap < 0.031 * height for gap in gaps):
            candidates.append(grid)
    if len(candidates) != 1:
        raise ValueError("Ambiguous weather table")
    grid = candidates[0]
    row_height = (grid[-1] - grid[0]) / 7
    boxes = {}
    for row, label in [(1, "station"), (3, "temp"), (5, "depth")]:
        top, bottom = grid[row] + 9, grid[row + 1] - 9
        columns = rules(page.crop((0, top - 5, width, bottom + 5)), vertical=True)
        if len(columns) != 4 or not all(0.23 * width < b - a < 0.33 * width
                                        for a, b in zip(columns, columns[1:])):
            raise ValueError("Unexpected weather columns")
        left, divider, middle, right = columns
        if label == "station":
            centre = (left + right) / 2

            def heading(above, below):
                return (round(centre - 5.5 * row_height), round(grid[0] - above * row_height),
                        round(centre + 5.5 * row_height), round(grid[0] - below * row_height))

            boxes["title"] = heading(3.27, 2.25)
            boxes["time"] = heading(0.96, 0.08)
            boxes["stations"] = (divider + 10, top, right - 10, bottom)
            continue
        # English text follows the bilingual label's separator.
        boxes[label + "_label"] = (round(left + 0.42 * (divider - left)), top, divider - 10, bottom)
        for station, a, b in [("peak", divider, middle), ("base", middle, right)]:
            boxes[station + "_" + label] = (a + 10, top, b - 10, bottom)
    # One merged conditions row applies to both stations.
    boxes["quality"] = (left + 10, grid[6] + 9, right - 10, grid[7] - 9)
    return boxes


def text_quality(rows):
    labels = [re.sub(r"\s+", "", unicodedata.normalize("NFKC", row)) for row in rows]
    prefix = "雪質/SnowConditions"
    values = [row[len(prefix):] for row in labels if row.startswith(prefix)]
    if len(values) != 1:
        return None
    terms = {"圧雪(Groomed)": "圧雪", "粉雪(Powder)": "粉雪", "圧雪": "圧雪", "粉雪": "粉雪"}
    parts = values[0].split("/")
    if len(set(parts)) != len(parts) or not all(part in terms for part in parts):
        return None
    return "／".join(terms[part] for part in parts)


def scanned_quality(line):
    # Match the entire grid row at multiple scales. Japanese glyphs are noisy
    # in English OCR, but the parenthesized English labels are unambiguous.
    line = re.sub(r"\s+", "", unicodedata.normalize("NFKC", line)).lower()
    match = re.fullmatch(r"[^()]{0,18}snowconditions?([^()]{0,12}\([a-z]+\)(?:[^()]{0,12}\([a-z]+\))?)", line)
    if not match:
        return None
    terms = {"groomed": "圧雪", "powder": "粉雪"}
    parts = re.findall(r"\(([a-z]+)\)", match[1])
    if len(set(parts)) != len(parts) or not all(part in terms for part in parts):
        return None
    return "／".join(terms[part] for part in parts)


def read_cell(cell, path, numeric, verify, quality=False):
    # Ignore isolated scanner specks when finding the bounding box, but
    # recognize the original pixels so thin minus signs survive.
    bounds = ImageOps.invert(cell.filter(ImageFilter.MedianFilter(3))).getbbox()
    if not bounds:
        return ""
    cell = cell.crop(bounds)
    options = ("-c", "tessedit_char_whitelist=-0123456789.") if numeric else ()

    def recognize(scale):
        resized = cell.resize((round(cell.width * scale), round(cell.height * scale)), Image.Resampling.LANCZOS)
        ImageOps.expand(resized, border=16, fill=255).save(path)
        line = run("tesseract", str(path), "stdout", "-l", "eng", "--psm", "7", *options, timeout=2 if quality else 8).strip()
        return scanned_quality(line) if quality else line

    first = recognize(1)
    if not verify:
        return first
    second = recognize(1.4)
    if first and first == second:
        return first
    third = recognize(2)
    if numeric and len({v.startswith("-") for v in (first, second, third) if v}) > 1:
        return ""
    return third if third in (first, second) else ""


def text_cells(text):
    """Read the two labelled columns of a spreadsheet export in physical order."""
    rows = [" ".join(line.split()) for line in text.splitlines() if line.strip()]

    def unique(pattern):
        matches = [m for line in rows if (m := re.fullmatch(pattern, line))]
        if len(matches) != 1:
            raise ValueError("Missing or ambiguous daily report field")
        return matches[0]

    title = unique("ASARI SNOW RESORT")
    stamp = unique(r"[0-9]{4}/[0-9]{1,2}/[0-9]{1,2} [0-9]{1,2}:[0-9]{2}")
    stations = unique(r"山 *頂 [／/] Peak 山 *麓 [／/] Base")
    # Require both cells or explicit placeholders. A lone value might be from Base.
    number = r"(-?[0-9]{1,3}(?:\.[0-9])?|[-—])"
    pair = f" {number} {number}"
    temperature = unique(r"気 *温 [／/] (Temperature)" + pair)
    depth = unique(r"積 *雪 [／/] (Snow Depth)" + pair)
    positions = [rows.index(m[0]) for m in (title, stamp, stations, temperature, depth)]
    if positions != sorted(positions):
        raise ValueError("Unexpected report field order")
    return {
        "quality": text_quality(rows),
        "title": title[0], "time": stamp[0], "stations": stations[0],
        "temp_label": temperature[1], "peak_temp": temperature[2], "base_temp": temperature[3],
        "depth_label": depth[1], "peak_depth": depth[2], "base_depth": depth[3],
    }


def scanned_cells(pdf):
    with TemporaryDirectory() as directory:
        root = Path(directory)
        run("pdfimages", "-png", "-f", "1", "-l", "1", str(pdf), str(root / "report"))
        images = sorted(root.glob("report-*.png"))
        if len(images) != 1:
            raise ValueError("Expected one full-page image")
        with Image.open(images[0]) as page:
            if not (2400 <= page.width <= 2600 and 3400 <= page.height <= 3650):
                raise ValueError("Unexpected report image dimensions")
            gray = page.convert("L")
            cells = {}
            for name, box in report_boxes(gray).items():
                if name == "quality":
                    try:
                        cells[name] = read_cell(gray.crop(box), root / "cell.png", False, True, quality=True)
                    except (subprocess.SubprocessError, OSError):
                        cells[name] = None
                    continue
                numeric = name.endswith(("_depth", "_temp"))
                cells[name] = read_cell(gray.crop(box), root / "cell.png", numeric, numeric or name == "time")
            return cells


def inspect_report(pdf, checked_at):
    if not re.search(r"^Pages:\s+1$", run("pdfinfo", str(pdf)), re.MULTILINE):
        raise ValueError("Expected a one-page report")
    text = run("pdftotext", "-layout", "-enc", "UTF-8", str(pdf), "-")
    cells = text_cells(text.replace("−", "-")) if text.strip() else scanned_cells(pdf)

    expected = {"title": "ASARI SNOW RESORT", "temp_label": "Temperature", "depth_label": "Snow Depth"}
    labels_match = all("".join(cells[key].split()).casefold() == value.replace(" ", "").casefold()
                       for key, value in expected.items())
    if not labels_match or not re.search(r"\bPeak\b.*\bBase\b", cells["stations"], re.IGNORECASE):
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
            "snow_depth": depth, "temperature": temperature, "snow_quality": cells["quality"] or None,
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
