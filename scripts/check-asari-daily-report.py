"""Extract verified measurements from the bilingual Asari daily report."""

import argparse
import json
from datetime import datetime
from collections import Counter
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
    # A horizontal scan streak can cross the page between real borders.
    # Match eight *detected* rules at the expected pitch. Never invent a
    # missing border or choose between two plausible grids.
    candidates = []

    def extend(grid):
        if len(grid) == 8:
            candidates.append(grid)
            return
        for y in lines:
            if len(candidates) > 1:
                return
            if not grid or 0.020 * height < y - grid[-1] < 0.031 * height:
                extend(grid + [y])

    extend([])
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
    boxes["quality_label"] = (left + 10, grid[6] + 9, divider - 10, grid[7] - 9)
    boxes["quality"] = (divider + 10, grid[6] + 9, right - 10, grid[7] - 9)
    return boxes


# Prefer the published Japanese term. English is corroboration for scans
# where the short Japanese glyphs are much harder to distinguish.
ENGLISH = {
    "groomed": "圧雪", "powder": "粉雪", "wet": "湿雪", "dry": "乾雪",
    "packed": "圧雪", "fresh": "新雪", "hard": "硬雪",
}
LABEL = re.compile(r"^(?:雪質(?:/?snowconditions?)?|snowconditions?)[:|]?", re.I)
JAPANESE = r"[一-龯ぁ-んァ-ヶー]{1,16}"


def compact(value):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", value))


def quality_value(value, scan=False):
    value = compact(value).strip("|")
    # Each bilingual pair must be accounted for, including repeated entries.
    if scan:
        value = re.sub(r"(?<=\))[ノン“”~]+", "/", value)
    value = re.sub(r"(?<=\))(?=[一-龯(])", "/", value)
    terms = []
    for part in re.split(r"[/、,・+&]", value):
        pair = re.fullmatch(r"([^()]{0,16})\(([a-zA-Z]+)\)", part)
        if pair:
            jp, en = pair.groups()
            mapped = ENGLISH.get(en.lower())
            if jp in ENGLISH.values() and mapped and jp != mapped:
                return None
            if scan and mapped:
                term = mapped
            elif re.fullmatch(JAPANESE, jp):
                term = jp
            elif not jp and mapped:
                term = mapped
            else:
                return None
        elif part.lower() in ENGLISH:
            term = ENGLISH[part.lower()]
        elif re.fullmatch(JAPANESE, part):
            term = part
        else:
            return None
        if term in {"未発表", "なし", "不明", "未定", "未計測"}:
            return None
        if scan and term not in ENGLISH.values() and not term.endswith(("雪", "バーン", "ザラメ")):
            return None
        if term not in terms:
            terms.append(term)
    return "／".join(terms) if 0 < len(terms) <= 5 else None


def text_quality(rows):
    values = []
    for i, row in enumerate(rows):
        line = compact(row)
        label = LABEL.match(line)
        if not label:
            continue
        value = line[label.end():]
        if not value and i + 1 < len(rows):
            value = compact(rows[i + 1])
            value = re.sub(r"^/?SnowConditions?[:|]?", "", value, flags=re.I)
        values.append(quality_value(value))
    return values[0] if values and len(set(values)) == 1 else None


def scanned_quality(page, boxes, path):
    """Read the label and value independently, requiring agreement across scales."""
    def recognize(name, lang, scale):
        cell = page.crop(boxes[name])
        scaled = cell.resize((round(cell.width * scale), round(cell.height * scale)), Image.Resampling.LANCZOS)
        ImageOps.expand(scaled, border=16, fill=255).save(path)
        return compact(run("tesseract", str(path), "stdout", "-l", lang, "--psm", "7", timeout=2))

    if not any(re.search(r"雪質|snowconditions?", recognize("quality_label", lang, 1), re.I)
               for lang in ("eng", "jpn")):
        return None, "label_unreadable"
    votes = Counter()
    for scale in (1, 1.4, 2):
        # English OCR can turn the separator and adjacent Japanese into
        # punctuation. Only accept a complete sequence of parenthesized terms.
        line = recognize("quality", "eng", scale)
        if re.fullmatch(r"(?:[^()]{0,12}\([A-Za-z]+\)){1,5}", line):
            english = re.findall(r"\([A-Za-z]+\)", line)
            value = quality_value("/".join(english), scan=True)
        else:
            value = quality_value(line, scan=True)
        if not value:
            value = quality_value(recognize("quality", "jpn", scale), scan=True)
        if value:
            votes[value] += 1
            if votes[value] >= 2:
                return value, None
    return None, "ocr_disagreement" if votes else "empty_or_unreadable_cell"


def read_cell(cell, path, numeric, verify):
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
        line = run("tesseract", str(path), "stdout", "-l", "eng", "--psm", "7", *options, timeout=8).strip()
        return line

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
            boxes = report_boxes(gray)
            for name, box in boxes.items():
                if name == "quality_label":
                    continue
                if name == "quality":
                    try:
                        cells[name], cells["quality_issue"] = scanned_quality(gray, boxes, root / "cell.png")
                    except (subprocess.SubprocessError, OSError):
                        cells[name], cells["quality_issue"] = None, "ocr_execution_error"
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
    return {"quality_issue": None if cells["quality"] else cells.get("quality_issue", "text_label_or_value_unreadable"),
            "format": "text" if text.strip() else "scan", "report_at": report_at.isoformat(), "checked_at": checked_at.isoformat(), "stations": stations}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path)
    parser.add_argument("--checked-at", required=True, type=datetime.fromisoformat)
    args = parser.parse_args()
    if args.checked_at.tzinfo is None:
        parser.error("--checked-at requires a time-zone offset")
    print(json.dumps(inspect_report(args.pdf.resolve(), args.checked_at), ensure_ascii=False, indent=2))
