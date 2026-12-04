#!/usr/bin/env python3
"""Create a standalone SVG/CSS animation using a local Ollama model."""

import argparse
import html
import json
import os
import re
import sys
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path


SYSTEM_PROMPT = """You create polished, self-contained SVG animations.
Return a JSON object with exactly three string fields: title, svg, css.
The svg field must be one valid SVG root element containing the complete scene.
The css field may contain CSS rules and @keyframes for the animation.
Do not include Markdown, HTML, JavaScript, external resources, URLs, or scripts.
Keep the animation visible on a dark background and make it loop smoothly.
Use only SVG shapes and text; do not rely on images, fonts, or network access."""

ALLOWED_TAGS = {
    "svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline",
    "polygon", "text", "tspan", "defs", "linearGradient", "radialGradient",
    "stop", "animate", "animateTransform",
}
ALLOWED_ATTRIBUTES = {
    "xmlns", "viewBox", "width", "height", "x", "y", "x1", "x2", "y1",
    "y2", "cx", "cy", "r", "rx", "ry", "d", "points", "fill", "fill-rule",
    "fill-opacity", "stroke", "stroke-width", "stroke-linecap",
    "stroke-linejoin", "stroke-dasharray", "stroke-dashoffset", "stroke-opacity",
    "opacity", "transform", "class", "id", "offset", "stop-color",
    "stop-opacity", "gradientUnits", "gradientTransform", "text-anchor",
    "dominant-baseline", "font-size", "font-family", "font-weight",
    "letter-spacing", "attributeName", "attributeType", "begin", "dur",
    "repeatCount", "values", "keyTimes", "from", "to", "by", "type",
    "additive", "accumulate",
}
UNSAFE_CSS = re.compile(
    r"url\s*\(|@import\b|expression\s*\(|javascript\s*:|-moz-binding|behavior\s*:|"
    r"https?://|//",
    re.IGNORECASE,
)
SVG_NAMESPACE = "http://www.w3.org/2000/svg"


def svg_tag_name(tag):
    if tag.startswith(f"{{{SVG_NAMESPACE}}}"):
        return tag[len(SVG_NAMESPACE) + 2:]
    return tag


class AnimationError(Exception):
    """An expected error while generating or validating an animation."""


def build_document(data):
    if not isinstance(data, dict) or not all(
        isinstance(data.get(field), str) for field in ("title", "svg", "css")
    ):
        raise AnimationError("The model response must contain string fields: title, svg, css.")

    title = data["title"].strip()
    svg = data["svg"].strip()
    css = data["css"].strip()
    if not title or len(title) > 200:
        raise AnimationError("The animation title must be between 1 and 200 characters.")
    if len(svg) > 100_000 or len(css) > 30_000:
        raise AnimationError("The model response is too large to safely write.")
    if UNSAFE_CSS.search(css) or "<" in css or ">" in css or "\\" in css:
        raise AnimationError("The generated CSS contains unsupported or unsafe content.")
    if re.search(r"@(?!-webkit-keyframes\b|keyframes\b)", css, re.IGNORECASE):
        raise AnimationError("The generated CSS contains an unsupported at-rule.")

    try:
        root = ET.fromstring(svg)
    except ET.ParseError as exc:
        raise AnimationError(f"The model returned invalid SVG: {exc}") from exc
    if svg_tag_name(root.tag) != "svg":
        raise AnimationError("The model response must have an <svg> root element.")

    for element in root.iter():
        name = svg_tag_name(element.tag)
        if name not in ALLOWED_TAGS:
            raise AnimationError(f"Unsupported SVG element: <{name}>.")
        for attribute, value in element.attrib.items():
            if attribute not in ALLOWED_ATTRIBUTES:
                raise AnimationError(f"Unsupported SVG attribute: {attribute}.")
            if re.search(r"(?:javascript\s*:|url\s*\()", value, re.IGNORECASE):
                raise AnimationError("The generated SVG contains an external or executable reference.")
    ET.register_namespace("", SVG_NAMESPACE)
    safe_svg = ET.tostring(root, encoding="unicode", short_empty_elements=True)

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{html.escape(title)}</title>
  <style>
    :root {{ color-scheme: dark; }}
    * {{ box-sizing: border-box; }}
    body {{ margin: 0; min-height: 100vh; display: grid; place-items: center;
           background: #10131c; color: #eef2ff; font-family: system-ui, sans-serif; }}
    main {{ width: min(92vw, 900px); text-align: center; }}
    svg {{ display: block; width: 100%; max-height: 80vh; margin: auto; }}
    {css}
  </style>
</head>
<body>
  <main aria-label="{html.escape(title, quote=True)}">
    {safe_svg}
  </main>
</body>
</html>
"""


def generate(prompt, model, host, timeout):
    request_data = json.dumps({
        "model": model,
        "system": SYSTEM_PROMPT,
        "prompt": prompt,
        "format": "json",
        "stream": False,
    }).encode("utf-8")
    request = urllib.request.Request(
        f"{host.rstrip('/')}/api/generate",
        data=request_data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            result = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise AnimationError(f"Ollama returned HTTP {exc.code}: {detail}") from exc
    except urllib.error.URLError as exc:
        raise AnimationError(
            f"Could not connect to Ollama at {host}. Start Ollama and check the host: {exc.reason}"
        ) from exc
    except (TimeoutError, json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise AnimationError(f"Could not read a valid response from Ollama: {exc}") from exc

    if not isinstance(result, dict):
        raise AnimationError("Ollama returned an unexpected response format.")
    response_text = result.get("response")
    if not isinstance(response_text, str):
        raise AnimationError("Ollama's response did not contain generated content.")
    try:
        return json.loads(response_text)
    except json.JSONDecodeError as exc:
        raise AnimationError(f"The model did not return valid JSON: {exc}") from exc


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Create a standalone animated HTML file using a local Ollama model."
    )
    parser.add_argument("prompt", nargs="+", help="Describe the animation to create.")
    parser.add_argument("-o", "--output", default="animation.html", help="Output HTML path.")
    parser.add_argument("--model", default="qwen2.5:3b", help="Installed Ollama model name.")
    parser.add_argument(
        "--host",
        default=os.environ.get("OLLAMA_HOST", "http://localhost:11434"),
        help="Ollama server URL (default: OLLAMA_HOST or http://localhost:11434).",
    )
    parser.add_argument("--timeout", type=float, default=300, help="Request timeout in seconds.")
    args = parser.parse_args(argv)
    if args.timeout <= 0:
        parser.error("--timeout must be greater than zero.")

    try:
        data = generate(" ".join(args.prompt), args.model, args.host, args.timeout)
        document = build_document(data)
        output = Path(args.output)
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(document, encoding="utf-8")
    except (AnimationError, OSError) as exc:
        print(f"animate: error: {exc}", file=sys.stderr)
        return 1

    print(f"Created {output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
