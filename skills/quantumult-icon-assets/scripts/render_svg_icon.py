#!/usr/bin/env python3
"""Render an SVG icon into a Quantumult-ready transparent PNG."""

from __future__ import annotations

import argparse
import shutil
import struct
import subprocess
import sys
import tempfile
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, help="SVG file path or http(s) URL")
    parser.add_argument("--out", required=True, help="Destination PNG path")
    parser.add_argument("--size", type=int, default=144, help="Square output size in pixels")
    args = parser.parse_args()
    if args.size <= 0:
        parser.error("--size must be positive")
    return args


def fetch_source(source: str, tmpdir: Path) -> Path:
    if source.startswith(("http://", "https://")):
        target = tmpdir / "source.svg"
        request = urllib.request.Request(
            source,
            headers={
                "User-Agent": "Mozilla/5.0 (compatible; icon-renderer)",
                "Accept": "image/svg+xml,text/plain,*/*",
            },
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            target.write_bytes(response.read())
        return target
    path = Path(source)
    if not path.exists():
        raise FileNotFoundError(source)
    return path


def ensure_svg(path: Path) -> None:
    try:
        root = ET.parse(path).getroot()
    except ET.ParseError as exc:
        raise ValueError(f"{path} is not well-formed SVG") from exc
    if root.tag not in ("svg", "{http://www.w3.org/2000/svg}svg"):
        raise ValueError(f"{path} must have an SVG root element")


def png_dimensions(path: Path) -> tuple[int, int, int]:
    with path.open("rb") as stream:
        data = stream.read(33)
        if len(data) != 33 or not data.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"):
            raise ValueError(f"{path} has an invalid PNG header")
        stream.seek(-12, 2)
        if stream.read(12) != b"\x00\x00\x00\x00IEND\xaeB`\x82":
            raise ValueError(f"{path} is missing the PNG end marker")
    width, height = struct.unpack(">II", data[16:24])
    color_type = data[25]
    return width, height, color_type


def render_with_sips(source: Path, out: Path, size: int) -> None:
    sips = shutil.which("sips")
    if not sips:
        raise RuntimeError("macOS sips is required to render SVG files")

    subprocess.run(
        [sips, "-s", "format", "png", "-Z", str(size), "-p", str(size), str(size),
         str(source), "--out", str(out)],
        check=True,
        stdout=subprocess.DEVNULL,
    )


def main() -> int:
    args = parse_args()
    out = Path(args.out)

    with tempfile.TemporaryDirectory() as tmp:
        source = fetch_source(args.source, Path(tmp))
        ensure_svg(source)
        if source.resolve() == out.resolve():
            raise ValueError("source and destination must be different files")
        out.parent.mkdir(parents=True, exist_ok=True)
        # Stage beside the destination so a render or validation failure leaves it intact.
        with tempfile.TemporaryDirectory(dir=out.parent) as stage:
            candidate = Path(stage) / "icon.png"
            render_with_sips(source, candidate, args.size)
            width, height, color_type = png_dimensions(candidate)
            if (width, height) != (args.size, args.size):
                raise ValueError(f"expected {args.size}x{args.size}, got {width}x{height}")
            if color_type not in (4, 6):
                raise ValueError(f"expected alpha-capable PNG, got PNG color type {color_type}")
            candidate.replace(out)

    print(f"{out}: {width}x{height}, alpha=yes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
