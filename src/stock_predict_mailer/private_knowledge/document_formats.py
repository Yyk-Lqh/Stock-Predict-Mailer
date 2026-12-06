"""Extract searchable text and source locations from HTML and PresentationML."""
import posixpath
from html.parser import HTMLParser
from xml.etree import ElementTree as ET

from ..agent_service.contracts import ServiceError

HEADINGS = {"h1", "h2", "h3", "h4", "h5", "h6"}
HTML_BLOCKS = HEADINGS | {"article", "aside", "blockquote", "br", "div", "footer", "header", "hr",
                         "li", "main", "p", "pre", "section", "tr"}
HTML_IGNORED = {"head", "script", "style", "template", "noscript", "svg"}


class DocumentHTML(HTMLParser):
    def __init__(self, add):
        super().__init__(convert_charrefs=True)
        self.add = add
        self.ignored = []
        self.parts = []
        self.line = 1
        self.heading = ""
        self.in_heading = False

    def flush(self):
        value = " ".join("".join(self.parts).split())
        self.parts.clear()
        if value:
            if self.in_heading:
                self.heading = value[:240]
            self.add(value, {"line": self.line}, heading=self.heading)

    def handle_starttag(self, tag, attrs):
        if tag in HTML_IGNORED:
            self.flush()
            self.ignored.append(tag)
        elif not self.ignored and tag in HTML_BLOCKS:
            if not self.in_heading:
                self.flush()
            if tag in HEADINGS:
                self.in_heading = True

    def handle_endtag(self, tag):
        if self.ignored:
            if tag == self.ignored[-1]:
                self.ignored.pop()
        elif tag in ("td", "th"):
            self.parts.append(" ")
        elif tag in HTML_BLOCKS and (not self.in_heading or tag in HEADINGS):
            self.flush()
            if tag in HEADINGS:
                self.in_heading = False

    def handle_data(self, data):
        if not self.ignored:
            if not self.parts:
                self.line = self.getpos()[0]
            self.parts.append(data)

    def close(self):
        super().close()
        self.flush()


def slides(archive, add):
    """Use the presentation's relationship order, which can differ from slide filename order."""
    ns = {"p": "http://schemas.openxmlformats.org/presentationml/2006/main",
          "a": "http://schemas.openxmlformats.org/drawingml/2006/main"}
    rel = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
    try:
        presentation = ET.fromstring(archive.read("ppt/presentation.xml"))
        relationships = ET.fromstring(archive.read("ppt/_rels/presentation.xml.rels"))
        targets = {item.get("Id"): item.get("Target", "") for item in relationships
                   if item.get("Type", "").endswith("/slide") and item.get("TargetMode") != "External"}
        for number, entry in enumerate(presentation.findall("p:sldIdLst/p:sldId", ns), 1):
            target = targets[entry.get(rel)]
            part = posixpath.normpath(target.lstrip("/") if target.startswith("/") else "ppt/" + target)
            if not part.startswith("ppt/slides/") or not part.endswith(".xml"):
                raise ServiceError("PARSE_INVALID", "PPTX 幻灯片部件路径无效")
            slide = ET.fromstring(archive.read(part))
            heading = ""
            for shape in slide.findall(".//p:sp", ns):
                placeholder = shape.find("p:nvSpPr/p:nvPr/p:ph", ns)
                if placeholder is not None and placeholder.get("type") in ("title", "ctrTitle"):
                    heading = " ".join(node.text for node in shape.findall(".//a:t", ns) if node.text)[:240]
                    break
            for index, paragraph in enumerate(slide.findall(".//a:p", ns), 1):
                value = "".join(node.text or "" for node in paragraph.findall(".//a:t", ns))
                add(value, {"slide": number, "paragraph": index}, heading=heading)
    except (ET.ParseError, KeyError, ValueError):
        raise ServiceError("PARSE_INVALID", "PPTX 缺少可读取的幻灯片内容或结构损坏") from None
