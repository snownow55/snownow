"""Read the bilingual Pippu Slope Report. Output numbers only, never retain the image."""
import io
import json
import re
import runpy
import sys
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image, ImageOps

run = runpy.run_path(str(Path(__file__).with_name("check-asari-daily-report.py")))["run"]
Image.MAX_IMAGE_PIXELS = 12000000


def scan(data):
    image = Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "WEBP"))
    w, h = image.size
    if not 600 <= w <= 4096 or not 0.8 <= h/w <= 1.6 or w*h > Image.MAX_IMAGE_PIXELS:
        return None
    top = image.crop((0, 0, w, round(w*.64))).convert("L").resize((1200, 768))
    # White date ribbon above three fixed columns. Reject ambiguous layouts.
    print("OCR_SAFE size",w,h)
    with TemporaryDirectory() as tmp:
        path = Path(tmp)/"top.png"
        top.save(path)
        detected=[]
        for line in run("tesseract",str(path),"stdout","-l","eng","--psm","11","tsv").splitlines():
            cols=line.split("\t")
            if len(cols)==12 and re.search(r"date|slope|report|snow|temp|depth|jan|fri|dec|cm|[0-9]",cols[11],re.I):
                detected.append([cols[11][:15],*cols[6:10]])
        print("OCR_SAFE words",detected[:25])
        print("OCR_SAFE histogram",[(y,sum(top.crop((0,y,1200,y+1)).histogram()[205:])) for y in range(150,650,10)])
    bands = []
    for y in range(220, 500):
        if sum(top.crop((0,y,1200,y+1)).histogram()[205:]) >= 680:
            if not bands or y > bands[-1][1]+2:
                bands.append([y,y])
            bands[-1][1] = y
    bands = [(a,b) for a,b in bands if 55 <= b-a <= 105]
    if len(bands) != 1:
        return None
    a,b = bands[0]
    with TemporaryDirectory() as tmp:
        path = Path(tmp)/"cell.png"

        def read(cell, threshold, numeric=False):
            binary = cell.point(lambda v: 255 if v >= threshold else 0)
            if numeric:
                # Trim whitespace after separating units.
                mask = ImageOps.invert(binary)
                box = mask.getbbox()
                if not box:
                    return ""
                binary = binary.crop(box)
            binary = binary.resize((binary.width*2, binary.height*2))
            ImageOps.expand(binary, border=32, fill=255).save(path)
            options = ["-c","tessedit_char_whitelist=-+0123456789"] if numeric else []
            for mode in (("7", "8") if numeric else ("7",)):
                value = run("tesseract",str(path),"stdout","-l","eng","--psm",mode,*options,timeout=4).strip()
                if value:
                    return value
            return ""

        date_cell = top.crop((696,a+2,1102,b-1))
        dates = []
        for cutoff in (160,185):
            stamp = read(date_cell, cutoff)
            match = re.fullmatch(r"(Mon|Tue|Wed|Thu|Fri|Sat|Sun),?\s*([A-Z][a-z]{2})\s+(\d{1,2}),?\s*(20\d\d)",stamp)
            if not match:
                return None
            day = datetime.strptime(" ".join(match.groups()[1:]),"%b %d %Y")
            if day.strftime("%a") != match[1]:
                return None
            dates.append(day.date().isoformat())
        if dates[0] != dates[1]:
            return None

        # Verify the three English headings in order before binding columns.
        labels = ImageOps.invert(top.crop((70,b+79,1130,b+122)))
        headings = re.sub("[^a-z]", "", read(labels, 82).lower())
        if not re.search("temperature.*snowdepth.*newsnow", headings):
            return None

        def number(left,right,temp=False):
            cell = top.crop((left,b+125,right,b+257))
            answers = []
            for cutoff in (195,215):
                mask = cell.point(lambda v: 255 if v >= cutoff else 0)
                # Keep full-height numeral runs and a narrow horizontal sign at their left.
                columns = [mask.crop((x,0,x+1,mask.height)).histogram()[255] for x in range(mask.width)]
                tall = [x for x,n in enumerate(columns) if n>=55]
                if not tall:
                    return None
                end = tall[-1]+1
                while end<len(columns) and columns[end]>0:
                    end+=1
                digit_area = mask.crop((0,0,end,mask.height))
                raw = read(ImageOps.invert(digit_area),128,True)
                if not re.fullmatch(r"[+-]?\d{1,2}" if temp else r"\d{1,3}",raw):
                    return None
                # A missed minus must not turn a cold reading into a positive one.
                before = columns[:max(0,tall[0]-10)]
                if sum(n>=5 for n in before)>=20 and not raw.startswith(("-","+")):
                    return None
                answers.append(int(raw))
            return answers[0] if answers[0]==answers[1] else None

        temp = number(64,426,True)
        depth = number(435,777)
        fresh = number(795,1130)
        if None in (temp,depth,fresh) or not -60 <= temp <= 45 or depth>900 or fresh>300:
            return None
        return dict(day=dates[0],temperature_c=temp,snow_depth_cm=depth,new_snow_cm=fresh)


if __name__ == "__main__":
    try:
        result = scan(sys.stdin.buffer.read(8*1024*1024+1))
    except (ValueError, OSError, Image.DecompressionBombError):
        result = None
    print(json.dumps(result))
