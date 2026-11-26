"""Artwork library step 1 (docs/frontend/ART_LIBRARY.md). Allow-list sanitiser for generated SVG line art: keeps drawing elements and presentation attributes only; drops scripts, event handlers, links, foreign objects,
external references, titles and metadata. Usage: python3 -I sanitize_svg.py <in.svg> <out.svg>"""
import sys, re
import xml.etree.ElementTree as ET
NS = "{http://www.w3.org/2000/svg}"
ELEMENTS = {"svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "defs", "clipPath", "linearGradient", "radialGradient", "stop"}
ATTRS = {"viewBox", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-dashoffset", "stroke-opacity", "stroke-miterlimit", "fill-opacity", "fill-rule", "clip-rule", "opacity",
         "d", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "width", "height", "points", "transform", "id", "clip-path", "offset", "stop-color", "stop-opacity", "gradientUnits", "gradientTransform", "fx", "fy", "vector-effect"}
SAFE_VALUE = re.compile(r"^[#\w\s.,%()\-+:/]*$")
def clean(el):
    for child in list(el):
        tag = child.tag.replace(NS, "")
        if tag not in ELEMENTS: el.remove(child); continue
        clean(child)
    for k in list(el.attrib):
        v = el.attrib[k]
        if k not in ATTRS or not SAFE_VALUE.match(v) or "javascript" in v.lower() or ("url(" in v and not re.fullmatch(r"url\(#[\w-]+\)", v.strip())): del el.attrib[k]
ET.register_namespace("", "http://www.w3.org/2000/svg")
root = ET.parse(sys.argv[1]).getroot()
assert root.tag == NS + "svg", "not an svg"
clean(root)
for k in ("width", "height"): root.attrib.pop(k, None)
root.set("aria-hidden", "true")
out = ET.tostring(root, encoding="unicode")
out = re.sub(r">\s+<", "><", out).replace(' xmlns:ns0="http://www.w3.org/2000/svg"', "")
open(sys.argv[2], "w").write(out)
