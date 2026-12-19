#!/usr/bin/env python3
"""Build the self-contained index.html from src/ and the icodec JPEG XL decoder.
Run `npm ci` once, then `python3 build.py`."""
import base64, pathlib, re

root = pathlib.Path(__file__).parent
ic = root / "node_modules" / "icodec" / "dist"
t = (root / "src" / "template.html").read_text(encoding="utf8")
fac = (ic / "jxl-dec.js").read_text(encoding="utf8")
fac = re.sub(r"\nexport default Module;?\s*$", "\n", fac)
core = (root / "src" / "core.js").read_text(encoding="utf8")
core = re.sub(r"^export (const|function|async function|class) ", r"\1 ", core, flags=re.M)
wasm = base64.b64encode((ic / "jxl-dec.wasm").read_bytes()).decode()
assert "export default" not in fac and "\nexport " not in core
assert "</script" not in fac.lower() and "</script" not in core.lower()
for key, val in (("__WASM_B64__", wasm), ("__JXL_FACTORY__", fac), ("__CORE__", core)):
    assert t.count(key) == 1, key
    t = t.replace(key, val)
(root / "index.html").write_text(t, encoding="utf8")
print("index.html", len(t.encode()), "bytes")
