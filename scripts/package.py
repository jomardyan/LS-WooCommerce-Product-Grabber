"""Validate the built extension and create the two distributable ZIPs."""

from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from struct import unpack
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "artifacts"
EXTENSION = ROOT / "extension" / "dist"
PLUGIN = ROOT / "wordpress-plugin"
SLUG = "ls-woocommerce-product-grabber"


class ExtensionPage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.assets = []

    def handle_starttag(self, tag, attributes):
        props = dict(attributes)
        if tag in ("script", "img") and "src" in props:
            self.assets.append(props["src"])
        if tag == "link" and props.get("rel") == "stylesheet":
            self.assets.append(props["href"])


def extension_manifest():
    manifest = json.loads((EXTENSION / "manifest.json").read_text())
    if manifest["manifest_version"] != 3 or manifest.get("host_permissions"):
        raise ValueError("The extension requires Manifest V3 and optional host access.")
    assets = [
        manifest["background"]["service_worker"],
        manifest["side_panel"]["default_path"],
        manifest["options_ui"]["page"],
    ]
    for asset in assets:
        path = EXTENSION / asset
        if not path.is_file():
            raise ValueError(f"Missing packaged extension file {asset}")
        if path.suffix == ".html":
            page = ExtensionPage()
            page.feed(path.read_text())
            for dependency in page.assets:
                if not (path.parent / dependency).is_file():
                    raise ValueError(f"Missing asset {dependency} in {asset}")
    icons = [manifest["icons"], manifest["action"]["default_icon"]]
    for icon_set in icons:
        for size, name in icon_set.items():
            png = (EXTENSION / name).read_bytes()
            if png[:8] != b"\x89PNG\r\n\x1a\n" or unpack(">II", png[16:24]) != (int(size), int(size)):
                raise ValueError(f"Incorrect PNG dimensions for {name}")
    return manifest


def write_package(files, root, filename, prefix=""):
    path = OUTPUT / filename
    with ZipFile(path, "w", compression=ZIP_DEFLATED) as archive:
        for file in sorted(files):
            if file.is_symlink() or not file.is_file():
                raise ValueError(f"Unexpected package entry {file}")
            name = prefix + file.relative_to(root).as_posix()
            entry = ZipInfo(name)
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, file.read_bytes(), compress_type=ZIP_DEFLATED)
    with ZipFile(path) as archive:
        if archive.testzip() is not None:
            raise ValueError(f"Corrupt ZIP {path}")
    return f"{sha256(path.read_bytes()).hexdigest()}  {filename}"


def main():
    manifest = extension_manifest()
    extension_files = [file for file in EXTENSION.rglob("*") if file.is_file()]
    bootstrap = PLUGIN / f"{SLUG}.php"
    match = re.search(r"^\s*\*?\s*Version:\s*([0-9]+\.[0-9]+\.[0-9]+)\s*$", bootstrap.read_text(), re.M)
    if not match:
        raise ValueError("The WordPress plugin needs a version header.")
    plugin_files = [bootstrap, PLUGIN / "readme.txt"]
    if (PLUGIN / "uninstall.php").is_file():
        plugin_files.append(PLUGIN / "uninstall.php")
    for folder in ("src", "assets", "languages", "vendor"):
        plugin_files.extend(file for file in (PLUGIN / folder).rglob("*") if file.is_file())

    OUTPUT.mkdir(exist_ok=True)
    sums = [
        write_package(extension_files, EXTENSION, f"{SLUG}-chrome-{manifest['version']}.zip"),
        write_package(plugin_files, PLUGIN, f"{SLUG}-wordpress-{match[1]}.zip", f"{SLUG}/"),
    ]
    (OUTPUT / "SHA256SUMS.txt").write_text("\n".join(sums) + "\n")


if __name__ == "__main__":
    main()
