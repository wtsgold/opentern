"""Deterministic Windows archives and strict PE/icon/checksum verification (stdlib only)."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import tarfile
import tomllib
import zipfile

ROOT = Path(__file__).resolve().parent.parent
APP_ID = (ROOT / "packaging/windows/app-id.txt").read_text().strip()
PAYLOAD = {"opentern.exe", "opentern.ico", "LICENSE.txt", "README.md", "THIRD-PARTY-LICENSES.txt"}
NAMES = PAYLOAD | {"manifest.json"}
WEBVIEW_LOADER = "WebView2Loader.dll"
if not __debug__:
    raise RuntimeError("Package verification requires Python without -O")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def pe_imports(data):
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    sections = struct.unpack_from("<H", data, pe + 6)[0]
    opt_size = struct.unpack_from("<H", data, pe + 20)[0]
    opt, table = pe + 24, pe + 24 + opt_size
    def offset(rva):
        for i in range(sections):
            size, address, raw_size, raw = struct.unpack_from("<IIII", data, table + i * 40 + 8)
            if address <= rva < address + max(size, raw_size):
                return raw + rva - address
        raise ValueError("import outside PE sections")
    rva = struct.unpack_from("<I", data, opt + 112 + 8)[0]
    if not rva:
        return set()
    cursor, result = offset(rva), set()
    while any(struct.unpack_from("<IIIII", data, cursor)):
        name = offset(struct.unpack_from("<I", data, cursor + 12)[0])
        result.add(data[name:data.index(b"\0", name)].decode("ascii").lower())
        cursor += 20
    return result


def loader_bytes(arch):
    meta = json.loads(subprocess.check_output(["cargo", "metadata", "--locked", "--format-version", "1"], cwd=ROOT))
    crate = next(p for p in meta["packages"] if p["name"] == "webview2-com-sys")
    folder = Path(crate["manifest_path"]).parent
    name = ("x64" if arch == "x64" else "arm64") + "/" + WEBVIEW_LOADER
    package_name = crate["name"] + "-" + crate["version"]
    archive = folder.parents[2] / "cache" / folder.parent.name / (package_name + ".crate")
    locked = next(p for p in tomllib.loads((ROOT / "Cargo.lock").read_text(encoding="utf-8"))["package"]
                  if p["name"] == crate["name"] and p["version"] == crate["version"])
    assert sha(archive.read_bytes()) == locked["checksum"], "WebView2 loader crate checksum mismatch"
    with tarfile.open(archive) as package:
        return package.extractfile(package_name + "/" + name).read()


def source_fingerprint():
    paths = subprocess.check_output(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"], cwd=ROOT
    ).decode().split("\0")
    digest = hashlib.sha256()
    for name in sorted(set(paths) - {""}):
        path = ROOT / name
        digest.update(name.encode() + b"\0")
        digest.update(sha(path.read_bytes()).encode() if path.is_file() else b"deleted")
    return digest.hexdigest()


def pe_icons(data, ico):
    """Check GUI subsystem, architecture, and every embedded ICO image byte-for-byte."""
    assert data[:2] == b"MZ", "not a PE executable"
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    assert data[pe:pe + 4] == b"PE\0\0", "invalid PE header"
    machine, sections = struct.unpack_from("<HH", data, pe + 4)
    assert machine in (0x8664, 0xAA64), "unsupported machine"
    opt_size = struct.unpack_from("<H", data, pe + 20)[0]
    opt = pe + 24
    assert struct.unpack_from("<H", data, opt)[0] == 0x20B, "expected PE32+"
    assert struct.unpack_from("<H", data, opt + 68)[0] == 2, "executable must use Windows GUI subsystem"
    table = opt + opt_size

    def offset(rva):
        for i in range(sections):
            virtual_size, address, raw_size, raw = struct.unpack_from("<IIII", data, table + i * 40 + 8)
            if address <= rva < address + max(virtual_size, raw_size):
                assert rva - address < raw_size, "resource outside file-backed section"
                return raw + rva - address
        raise ValueError("resource address outside sections")

    resource_rva = struct.unpack_from("<I", data, opt + 112 + 16)[0]
    assert resource_rva, "PE resources missing"
    base = offset(resource_rva)

    def entries(relative):
        named, ids = struct.unpack_from("<HH", data, base + relative + 12)
        return [struct.unpack_from("<II", data, base + relative + 16 + i * 8) for i in range(named + ids)]

    def child(relative, key):
        found = [value for name, value in entries(relative) if name == key]
        assert len(found) == 1 and found[0] & 0x80000000, f"resource {key} missing"
        return found[0] & 0x7FFFFFFF

    def blobs(kind, resource_id):
        languages = entries(child(child(0, kind), resource_id))
        result = []
        for _, entry in languages:
            assert not entry & 0x80000000, "unexpected resource tree"
            rva, size = struct.unpack_from("<II", data, base + entry)
            start = offset(rva)
            blob = data[start:start + size]
            assert len(blob) == size, "truncated resource"
            result.append(blob)
        assert result, "resource has no languages"
        return result

    reserved, kind, count = struct.unpack_from("<HHH", ico)
    assert reserved == 0 and kind == 1 and count, "invalid source ICO"
    source = []
    sizes = set()
    for i in range(count):
        entry = struct.unpack_from("<BBBBHHII", ico, 6 + i * 16)
        sizes.add(entry[0] or 256)
        source.append((entry[:7], ico[entry[7]:entry[7] + entry[6]]))
    assert {16, 32, 48, 256} <= sizes, "ICO needs 16, 32, 48 and 256 pixel images"
    for group in blobs(14, 1):
        assert struct.unpack_from("<HHH", group) == (0, 1, count), "icon group differs from source"
        for i, (metadata, image) in enumerate(source):
            packed = struct.unpack_from("<BBBBHHIH", group, 6 + i * 14)
            assert packed[:7] == metadata, "icon dimensions/format differ from source"
            assert all(blob == image for blob in blobs(3, packed[7])), "embedded icon differs from source"
    return "x64" if machine == 0x8664 else "arm64"


def verify(path):
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        expected = NAMES | ({WEBVIEW_LOADER} if WEBVIEW_LOADER in names else set())
        assert len(names) == len(expected), "unexpected/duplicate package entries"
        assert set(names) == expected, "package file allowlist mismatch"
        files = {name: archive.read(name) for name in expected}
    manifest = json.loads(files.pop("manifest.json"))
    assert manifest["schema"] == 1 and manifest["app_id"] == APP_ID, "package identity mismatch"
    assert set(manifest["sha256"]) == set(files), "checksum allowlist mismatch"
    for name, data in files.items():
        assert sha(data) == manifest["sha256"][name], f"checksum mismatch: {name}"
    assert pe_icons(files["opentern.exe"], files["opentern.ico"]) == manifest["architecture"]
    needs_loader = WEBVIEW_LOADER.lower() in pe_imports(files["opentern.exe"])
    assert (WEBVIEW_LOADER in files) == needs_loader, "required runtime loader missing or unexpected"
    if needs_loader:
        dll = files[WEBVIEW_LOADER]
        assert dll[:2] == b"MZ", "invalid runtime loader"
        pe = struct.unpack_from("<I", dll, 0x3C)[0]
        assert dll[pe:pe+4] == b"PE\0\0", "invalid runtime loader PE"
        assert struct.unpack_from("<H", dll, pe+4)[0] == (0x8664 if manifest["architecture"] == "x64" else 0xAA64), "runtime loader architecture mismatch"
    return manifest, files


def pack(binary, output, native):
    files = {"opentern.exe": binary.read_bytes(),
             "opentern.ico": (ROOT / "crates/app/assets/opentern.ico").read_bytes(),
             "LICENSE.txt": (ROOT / "LICENSE").read_bytes(),
             "README.md": (ROOT / "README.md").read_bytes(),
             "THIRD-PARTY-LICENSES.txt": (ROOT / "THIRD-PARTY-LICENSES.txt").read_bytes()}
    arch = pe_icons(files["opentern.exe"], files["opentern.ico"])
    if WEBVIEW_LOADER.lower() in pe_imports(files["opentern.exe"]):
        files[WEBVIEW_LOADER] = loader_bytes(arch)
    manifest = {"schema": 1, "app_id": APP_ID, "architecture": arch,
                "source_commit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
                "source_dirty": bool(subprocess.check_output(["git", "status", "--porcelain"], cwd=ROOT)),
                "source_tree_sha256": source_fingerprint(),
                "sha256": {name: sha(data) for name, data in sorted(files.items())}}
    if native:
        with tempfile.TemporaryDirectory(prefix="opentern-package-") as temp:
            # Execute a copy of the exact bytes being archived, isolated from any
            # machine-local runtime file next to the build output.
            exe = Path(temp) / "opentern.exe"
            exe.write_bytes(files["opentern.exe"])
            if WEBVIEW_LOADER in files:
                (Path(temp) / WEBVIEW_LOADER).write_bytes(files[WEBVIEW_LOADER])
            report = Path(temp) / "verification.json"
            subprocess.run([str(exe), "--verify-package", str(report)], check=True, timeout=45)
            result = json.loads(report.read_text())
            assert result["app_id"] == APP_ID and result["titlebar_icon"] and result["taskbar_icon"]
            manifest["native_verification"] = result
    else:
        manifest["native_verification"] = None  # Cross-architecture is statically checked only.
    files["manifest.json"] = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    output.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix=".package-", suffix=".zip", dir=output.parent)
    os.close(descriptor)
    pending = Path(temporary)
    try:
        with zipfile.ZipFile(pending, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for name, data in sorted(files.items()):
                entry = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                entry.compress_type = zipfile.ZIP_DEFLATED
                entry.create_system = 0
                entry.external_attr = 0x20
                archive.writestr(entry, data, compresslevel=9)
        verify(pending)
        os.replace(pending, output)
    finally:
        pending.unlink(missing_ok=True)
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("pack")
    create.add_argument("binary", type=Path)
    create.add_argument("output", type=Path)
    create.add_argument("--native", action="store_true")
    check = commands.add_parser("verify")
    check.add_argument("package", type=Path)
    check.add_argument("--extract", type=Path)
    args = parser.parse_args()
    if args.command == "pack":
        manifest = pack(args.binary, args.output, args.native)
    else:
        manifest, files = verify(args.package)
        if args.extract:
            args.extract.mkdir(parents=True, exist_ok=False)
            for name, data in files.items():
                (args.extract / name).write_bytes(data)
            (args.extract / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
