"""Normalize whitespace in the review bundle's generated GLSL strings."""
import re
from pathlib import Path

bundle = Path('docs/design/ux003-3d/viewer.bundle.js')
lines = bundle.read_text().split('\n')
bundle.write_text('\n'.join(re.sub(r'^ +(?=\t)', '', line).rstrip(' \t') for line in lines))
