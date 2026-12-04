"""Package regression checks using an actual GUI PE (OPENTERN_PACKAGE_TEST_EXE)."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location("windows_package", Path(__file__).with_name("windows_package.py"))
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)


@unittest.skipUnless(os.environ.get("OPENTERN_PACKAGE_TEST_EXE"), "set OPENTERN_PACKAGE_TEST_EXE to a GUI build")
class Packages(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.shared = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.shared.cleanup)
        cls.binary = Path(os.environ["OPENTERN_PACKAGE_TEST_EXE"])
        cls.original = Path(cls.shared.name) / "original.zip"
        package.pack(cls.binary, cls.original, False)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)
        self.archive = self.folder / "first.zip"
        self.archive.write_bytes(self.original.read_bytes())

    def rewrite(self, change):
        with zipfile.ZipFile(self.archive) as archive:
            files = {name: archive.read(name) for name in archive.namelist()}
        change(files)
        with zipfile.ZipFile(self.archive, "w") as archive:
            for name, data in files.items():
                archive.writestr(name, data)

    def test_same_input_is_byte_identical_and_contains_only_allowlisted_files(self):
        second = self.folder / "second.zip"
        package.pack(self.binary, second, False)
        self.assertEqual(self.archive.read_bytes(), second.read_bytes())
        manifest, files = package.verify(second)
        expected = package.PAYLOAD | ({package.WEBVIEW_LOADER} if package.WEBVIEW_LOADER.lower() in package.pe_imports(files['opentern.exe']) else set())
        self.assertEqual(set(files), expected)
        self.assertEqual(files["opentern.exe"], self.binary.read_bytes())
        self.assertIsNone(manifest["native_verification"])

    def test_tampered_executable_is_rejected(self):
        self.rewrite(lambda files: files.update({"opentern.exe": files["opentern.exe"] + b"changed"}))
        with self.assertRaisesRegex(AssertionError, "checksum"):
            package.verify(self.archive)

    def test_required_browser_loader_cannot_be_removed_with_its_checksum(self):
        with zipfile.ZipFile(self.archive) as archive:
            if package.WEBVIEW_LOADER not in archive.namelist():
                self.skipTest("this executable statically links its browser loader")
        def change(files):
            files.pop(package.WEBVIEW_LOADER)
            manifest = json.loads(files['manifest.json'])
            manifest['sha256'].pop(package.WEBVIEW_LOADER)
            files['manifest.json'] = json.dumps(manifest).encode()
        self.rewrite(change)
        with self.assertRaisesRegex(AssertionError, 'required runtime loader'):
            package.verify(self.archive)

    def test_traversal_and_private_files_are_rejected_before_extraction(self):
        for name in ("../opentern.exe", "opentern.db", "opentern-runtime.json"):
            with self.subTest(name=name):
                self.archive.write_bytes(self.original.read_bytes())
                self.rewrite(lambda files: files.update({name: b"unwanted"}))
                with self.assertRaisesRegex(AssertionError, "entries"):
                    package.verify(self.archive)

    def test_missing_icon_is_rejected_even_with_updated_checksum(self):
        def change(files):
            files["opentern.ico"] = b"broken"
            manifest = json.loads(files["manifest.json"])
            manifest["sha256"]["opentern.ico"] = package.sha(files["opentern.ico"])
            files["manifest.json"] = json.dumps(manifest).encode()
        self.rewrite(change)
        with self.assertRaises((AssertionError, ValueError, package.struct.error)):
            package.verify(self.archive)

    def test_damaged_embedded_icon_is_rejected_even_with_updated_checksum(self):
        def change(files):
            ico = files["opentern.ico"]
            size, offset = package.struct.unpack_from("<II", ico, 14)
            image = ico[offset:offset + size]
            data = bytearray(files["opentern.exe"])
            location = data.find(image)
            self.assertGreaterEqual(location, 0)
            data[location + len(image) - 1] ^= 1
            files["opentern.exe"] = bytes(data)
            manifest = json.loads(files["manifest.json"])
            manifest["sha256"]["opentern.exe"] = package.sha(data)
            files["manifest.json"] = json.dumps(manifest).encode()
        self.rewrite(change)
        with self.assertRaisesRegex(AssertionError, "embedded icon differs"):
            package.verify(self.archive)


if __name__ == "__main__":
    unittest.main()
