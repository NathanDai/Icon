"""Render only synthetic local SVGs in a temporary directory."""
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts/render_svg_icon.py'
SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle fill="#2196f3" cx="8" cy="8" r="6"/></svg>'


def render(source, out, *options, env=None):
    return subprocess.run([sys.executable, '-B', SCRIPT, '--source', source, '--out', out, *options],
                          capture_output=True, text=True, env=env)


@pytest.mark.skipif(not shutil.which('sips'), reason='macOS sips required')
def test_local_svg_with_long_comment(tmp_path):
    source = tmp_path / 'input.svg'
    source.write_text('<!--' + 'x' * 600 + '-->' + SVG)
    out = tmp_path / 'icons/service.png'
    result = render(source, out)
    assert result.returncode == 0, result.stderr
    info = subprocess.run(['sips', '-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'hasAlpha', out],
                          capture_output=True, text=True, check=True).stdout
    assert 'pixelWidth: 144' in info and 'pixelHeight: 144' in info and 'hasAlpha: yes' in info
    assert 'PNG image data' in subprocess.run(['file', out], capture_output=True, text=True, check=True).stdout


HEADER = b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x90\x00\x00\x00\x90\x08'
END = bytes(4) + b'IEND\xaeB`\x82'


@pytest.mark.parametrize('bad_output', [
    b'broken', b'\x89PNG\r\n\x1a\n', HEADER + b'\x06' + bytes(7),  # truncated after header
    HEADER + b'\x02' + bytes(7) + END,  # RGB, no alpha
    HEADER[:16] + bytes(8) + b'\x08\x06' + bytes(7) + END,  # wrong dimensions
])
def test_invalid_render_preserves_existing_icon(tmp_path, bad_output):
    source = tmp_path / 'input.svg'
    source.write_text(SVG)
    out = tmp_path / 'icon.png'
    out.write_bytes(b'original')
    fake = tmp_path / 'sips'
    fake.write_text('#!/bin/bash\n/bin/cat "$TEST_OUTPUT" > "${!#}"\n')
    fake.chmod(0o700)
    payload = tmp_path / 'payload'
    payload.write_bytes(bad_output)
    result = render(source, out, env={'PATH': str(tmp_path), 'TEST_OUTPUT': str(payload)})
    assert result.returncode != 0 and 'ValueError' in result.stderr
    assert out.read_bytes() == b'original'


def test_reject_html_invalid_size_and_overwriting_source(tmp_path):
    source = tmp_path / 'input.svg'
    out = tmp_path / 'icon.png'
    source.write_text('<html>' + SVG + '</html>')
    assert 'SVG root element' in render(source, out).stderr
    source.write_text(SVG)
    assert render(source, out, '--size', '0').returncode == 2
    assert render(source, source).returncode != 0
    assert source.read_text() == SVG and not out.exists()
