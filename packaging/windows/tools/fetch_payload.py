#!/usr/bin/env python3
"""Ambil payload /app dari image GHCR terpin tanpa menjalankan image/kode aplikasi.

Semua digest diverifikasi: index, manifest linux/amd64, config, dan tiap layer.
Ekstraksi hanya berkas reguler di bawah /app; symlink dilewati dan dilaporkan.
Whiteout OCI ditangani untuk path di bawah /app.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import shutil
import sys
import tarfile
import urllib.parse
import urllib.request
from pathlib import Path, PurePosixPath

REPO = "justkiahe-dotcom/madrasah-open"
TAG = "1.2.1"
INDEX_DIGEST = "sha256:ec4a90e0e6c8c45ad1664c9a83c02d9f12c985b49a72f17a1250ae9559604dd9"
MANIFEST_DIGEST = "sha256:b8e06b05a88660ae31b4768fac73d444659a07e08c848a43a52e8521352d905b"
ACCEPT = ", ".join([
    "application/vnd.oci.image.index.v1+json",
    "application/vnd.docker.distribution.manifest.list.v2+json",
    "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.docker.distribution.manifest.v2+json",
])


def sha256(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def request(url: str, token: str | None = None, accept: str | None = None) -> bytes:
    headers = {"User-Agent": "MadrasahOpenWindowsInstallerBuild/1.0"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if accept:
        headers["Accept"] = accept
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=120) as response:
        return response.read()


def get_token() -> str:
    scope = urllib.parse.quote(f"repository:{REPO}:pull", safe="")
    url = f"https://ghcr.io/token?service=ghcr.io&scope={scope}"
    data = json.loads(request(url).decode("utf-8"))
    token = data.get("token") or data.get("access_token")
    if not token:
        raise RuntimeError("Token anonim GHCR tidak ditemukan pada respons.")
    return token


def fetch_blob(token: str, digest: str, cache_dir: Path) -> bytes:
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache_file = cache_dir / digest.replace(":", "-")
    if cache_file.exists():
        data = cache_file.read_bytes()
        if sha256(data) == digest:
            return data
        cache_file.unlink()
    url = f"https://ghcr.io/v2/{REPO}/blobs/{digest}"
    data = request(url, token=token)
    actual = sha256(data)
    if actual != digest:
        raise RuntimeError(f"Digest blob tidak cocok: diminta {digest}, didapat {actual}")
    cache_file.write_bytes(data)
    return data


def fetch_manifest(token: str, reference: str) -> bytes:
    url = f"https://ghcr.io/v2/{REPO}/manifests/{reference}"
    return request(url, token=token, accept=ACCEPT)


def safe_relpath(name: str) -> PurePosixPath | None:
    # Normalisasi path tar; tolak path absolut/keluar root.
    clean = name.replace("\\", "/").lstrip("./")
    if not clean or clean.startswith("/") or "\x00" in clean:
        return None
    parts = []
    for part in PurePosixPath(clean).parts:
        if part in ("", "."):
            continue
        if part == "..":
            return None
        parts.append(part)
    return PurePosixPath(*parts) if parts else None


def remove_path(path: Path) -> None:
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(path)
    elif path.exists() or path.is_symlink():
        path.unlink()


def extract_layer(data: bytes, app_dest: Path, report: dict) -> None:
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        for member in tar.getmembers():
            rel = safe_relpath(member.name)
            if rel is None:
                continue
            parts = rel.parts
            if not parts or parts[0] != "app":
                continue
            if len(parts) == 1:
                continue
            inner = PurePosixPath(*parts[1:])
            base = inner.name

            # Whiteout: app/.../.wh.<nama> menghapus app/.../<nama>
            if base.startswith(".wh."):
                if base == ".wh..wh..opq":
                    # Opaque dir: kosongkan direktori induk di payload.
                    parent = app_dest.joinpath(*inner.parent.parts) if str(inner.parent) != "." else app_dest
                    if parent.exists():
                        for child in parent.iterdir():
                            remove_path(child)
                    report["opaque_whiteouts"] += 1
                    continue
                target_name = base[4:]
                if not target_name:
                    continue
                parent_parts = inner.parent.parts if str(inner.parent) != "." else ()
                remove_path(app_dest.joinpath(*parent_parts, target_name))
                report["whiteouts"] += 1
                continue

            dest = app_dest.joinpath(*inner.parts)
            if member.isdir():
                dest.mkdir(parents=True, exist_ok=True)
                continue
            if member.issym() or member.islnk():
                report["skipped_links"].append(str(inner))
                continue
            if not member.isfile():
                report["skipped_other"].append(str(inner))
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            source = tar.extractfile(member)
            if source is None:
                raise RuntimeError(f"Berkas layer tidak bisa dibaca: {member.name}")
            with source, open(dest, "wb") as out:
                shutil.copyfileobj(source, out)
            # Pertahankan bit executable seperlunya untuk pemeriksaan payload.
            if member.mode & 0o111:
                os.chmod(dest, 0o755)
            report["files_extracted"] += 1


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dest", required=True, help="Folder tujuan payload /app")
    parser.add_argument("--cache", required=True, help="Folder cache blob GHCR")
    parser.add_argument("--report", required=True, help="Berkas laporan JSON")
    args = parser.parse_args()

    dest = Path(args.dest).resolve()
    cache = Path(args.cache).resolve()
    report_path = Path(args.report).resolve()
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True)

    token = get_token()
    index_bytes = fetch_manifest(token, INDEX_DIGEST)
    if sha256(index_bytes) != INDEX_DIGEST:
        raise RuntimeError("Digest index GHCR tidak cocok dengan pin.")
    index = json.loads(index_bytes.decode("utf-8"))
    manifests = index.get("manifests") or []
    amd64 = [
        item for item in manifests
        if (item.get("platform") or {}).get("os") == "linux"
        and (item.get("platform") or {}).get("architecture") == "amd64"
    ]
    if len(amd64) != 1 or amd64[0].get("digest") != MANIFEST_DIGEST:
        raise RuntimeError(f"Manifest linux/amd64 tidak sesuai pin: {amd64}")

    manifest_bytes = fetch_manifest(token, MANIFEST_DIGEST)
    if sha256(manifest_bytes) != MANIFEST_DIGEST:
        raise RuntimeError("Digest manifest GHCR tidak cocok dengan pin.")
    manifest = json.loads(manifest_bytes.decode("utf-8"))
    config_digest = (manifest.get("config") or {}).get("digest")
    if not config_digest:
        raise RuntimeError("Config digest tidak ada di manifest.")
    config_bytes = fetch_blob(token, config_digest, cache)
    config = json.loads(config_bytes.decode("utf-8"))

    report = {
        "image": f"ghcr.io/{REPO}:{TAG}",
        "index_digest": INDEX_DIGEST,
        "manifest_digest": MANIFEST_DIGEST,
        "config_digest": config_digest,
        "config_architecture": config.get("architecture"),
        "config_os": config.get("os"),
        "layers": [],
        "files_extracted": 0,
        "whiteouts": 0,
        "opaque_whiteouts": 0,
        "skipped_links": [],
        "skipped_other": [],
    }
    for layer in manifest.get("layers") or []:
        digest = layer.get("digest")
        if not digest:
            raise RuntimeError("Layer tanpa digest ditemukan.")
        data = fetch_blob(token, digest, cache)
        report["layers"].append({
            "digest": digest,
            "size": len(data),
            "media_type": layer.get("mediaType"),
            "verified": sha256(data) == digest,
        })
        extract_layer(data, dest, report)

    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"GAGAL mengambil payload GHCR: {exc}", file=sys.stderr)
        raise SystemExit(1)
