from pathlib import Path
from textwrap import indent
root = Path(__file__).resolve().parent
data = (root/'stack.in').read_text().replace('#INLINE',indent((root/'index.js').read_text(),'          '))
assert len(data.encode()) < 51200
(root/'minutes-connect.yaml').write_text(data)
