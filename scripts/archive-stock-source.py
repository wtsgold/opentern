"""Archive the exact adapted sources, excluding runtime/dependency/user files."""
import json
from pathlib import Path
import subprocess
import sys
import zipfile

root, repo, receipt, output = map(Path, sys.argv[1:])
tracked = subprocess.check_output(['git', '-C', str(root), 'ls-files', '-z']).decode().split('\0')
files = sorted(set(filter(None, tracked)) | set(json.loads(receipt.read_text(encoding='utf-8'))['files']))
with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
    def add(name, path):
        info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        archive.writestr(info, path.read_bytes())
    for name in files:
        path = (root / name).resolve()
        if not path.is_relative_to(root.resolve()):
            raise ValueError('Invalid source path')
        if path.is_file():
            add(name, path)
    for path in (repo / 'integrations/stock-panels').iterdir():
        if path.is_file():
            add('wantotrading-integration/' + path.name, path)
    for name in ['install-stock-panel.mjs', 'archive-stock-source.py']:
        add('wantotrading-integration/' + name, repo / 'scripts' / name)
