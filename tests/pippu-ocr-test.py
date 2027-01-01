"""Synthetic layout checks only; no official photograph or network needed."""
import io
import runpy
import unittest
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

scan = runpy.run_path(str(Path(__file__).resolve().parents[1]/"scripts/pippu-ocr.py"))["scan"]


def fixture(day, temp, depth, fresh):
    im=Image.new("RGB",(1200,1200),"#507eb2")
    d=ImageDraw.Draw(im)
    def font(n):
        return ImageFont.truetype("DejaVuSans-Bold.ttf",n)
    d.rectangle((90,318,1110,400),"white")
    d.text((710,360),day,font=font(34),fill="#1b3051",anchor="lm")
    for x,label,n in zip([251,600,945],["Temperature","Snow Depth","New Snow"],[temp,depth,fresh]):
        d.text((x,505),label,fill="white",font=font(32),anchor="mm")
        d.text((x-25,590),n,font=font(112),fill="white",anchor="mm")
        d.text((x+round(d.textlength(n,font=font(112))/2)-14,612),"°C" if x==251 else "cm",font=font(43),fill="white",anchor="lm")
    buf=io.BytesIO()
    im.save(buf,format="JPEG")
    return buf.getvalue()


class Reports(unittest.TestCase):
    def test_january(self):
        self.assertEqual(scan(fixture("Fri, Jan 1, 2027","-5","50","5")),
            dict(day="2027-01-01",temperature_c=-5,snow_depth_cm=50,new_snow_cm=5))

    def test_december(self):
        self.assertEqual(scan(fixture("Thu, Dec 31, 2026","-15","50","0")),
            dict(day="2026-12-31",temperature_c=-15,snow_depth_cm=50,new_snow_cm=0))

    def test_wrong_weekday(self):
        self.assertIsNone(scan(fixture("Mon, Jan 1, 2027","-5","50","5")))


if __name__ == "__main__":
    unittest.main()
