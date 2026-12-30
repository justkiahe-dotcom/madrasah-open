#!/usr/bin/env python3
"""Bangun installer Windows Madrasah Open tanpa menjalankan kode aplikasi.

Payload aplikasi diambil dari image GHCR resmi terpin digest oleh
tools/fetch_payload.py. Runtime Windows diunduh dari sumber resmi dan
diverifikasi SHA-256 terpin di berkas ini.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / ".cache"
STAGE = ROOT / ".stage"
INSTALLER_STAGE = STAGE / "installer"
APP_VERSION = "1.2.1"
INSTALLER_REVISION = "r7"
INSTALLER_NAME = f"MadrasahOpen-{APP_VERSION}-Windows-x64-Setup.exe"

DOWNLOADS = {
    "node": {
        "url": "https://nodejs.org/dist/v22.23.5/node-v22.23.5-win-x64.zip",
        "file": "node-v22.23.5-win-x64.zip",
        "sha256": "4a191082e9706866830379d577d2cc8a50c776fcd9436a8d061b063ed0d9a0e3",
        "version": "22.23.5",
    },
    "postgres": {
        "url": "https://get.enterprisedb.com/postgresql/postgresql-16.16-2-windows-x64-binaries.zip",
        "file": "postgresql-16.16-2-windows-x64-binaries.zip",
        "sha256": "add1de261b150e6923266abee293f05050795e73f5356158aee4221a2170c073",
        "version": "16.16-2",
    },
    "nssm": {
        "url": "https://nssm.cc/ci/nssm-2.24-101-g897c7ad.zip",
        "file": "nssm-2.24-101-g897c7ad.zip",
        "sha256": "99f5045fffbffb745d67fe3a065a953c4a3d9c253b868892d9b685b0ee7d07b8",
        "version": "2.24-101-g897c7ad",
    },
}


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def download_pinned(name: str) -> Path:
    spec = DOWNLOADS[name]
    folder = CACHE / "downloads"
    folder.mkdir(parents=True, exist_ok=True)
    dest = folder / spec["file"]
    if dest.exists() and sha256_file(dest) == spec["sha256"]:
        print(f"[OK] Cache {name} {spec['version']} checksum cocok.")
        return dest
    if dest.exists():
        print(f"[PERINGATAN] Cache {name} checksum tidak cocok, unduh ulang.")
        dest.unlink()
    temp = dest.with_suffix(dest.suffix + ".tmp")
    last_error = None
    for attempt in range(1, 4):
        try:
            print(f"Mengunduh {name} {spec['version']} dari {spec['url']} (percobaan {attempt})...")
            request = urllib.request.Request(
                spec["url"], headers={"User-Agent": "MadrasahOpenWindowsInstallerBuild/1.0"}
            )
            with urllib.request.urlopen(request, timeout=180) as response, temp.open("wb") as out:
                shutil.copyfileobj(response, out, length=1024 * 1024)
            actual = sha256_file(temp)
            if actual != spec["sha256"]:
                raise RuntimeError(f"SHA-256 {name} tidak cocok: diharapkan {spec['sha256']}, didapat {actual}")
            temp.replace(dest)
            print(f"[OK] {name} terunduh dan checksum cocok.")
            return dest
        except Exception as exc:  # coba lagi untuk kegagalan jaringan sementara
            last_error = exc
            temp.unlink(missing_ok=True)
            print(f"[PERINGATAN] Unduhan {name} gagal: {exc}")
    raise RuntimeError(f"Gagal mengunduh {name} dari sumber resmi: {last_error}")


def safe_zip_members(archive: zipfile.ZipFile):
    for info in archive.infolist():
        name = info.filename.replace("\\", "/")
        parts = [part for part in name.split("/") if part not in ("", ".")]
        if name.startswith("/") or ".." in parts:
            raise RuntimeError(f"Path arsip tidak aman: {info.filename}")
        yield info, parts


def extract_zip_member(archive: zipfile.ZipFile, info: zipfile.ZipInfo, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    with archive.open(info) as source, dest.open("wb") as out:
        shutil.copyfileobj(source, out, length=1024 * 1024)


def is_pe(path: Path) -> bool:
    try:
        with path.open("rb") as handle:
            header = handle.read(4096)
        if len(header) < 0x40 or header[:2] != b"MZ":
            return False
        pe_offset = struct.unpack_from("<I", header, 0x3C)[0]
        if pe_offset + 4 > len(header):
            with path.open("rb") as handle:
                handle.seek(pe_offset)
                return handle.read(4) == b"PE\x00\x00"
        return header[pe_offset:pe_offset + 4] == b"PE\x00\x00"
    except OSError:
        return False


def dependency_closure(node_modules: Path, roots: list[str]) -> dict[str, str]:
    seen: dict[str, str] = {}
    stack = list(roots)
    while stack:
        name = stack.pop()
        if name in seen:
            continue
        package_file = node_modules / name / "package.json"
        if not package_file.exists():
            raise RuntimeError(f"Dependensi produksi tidak ditemukan di payload: {name}")
        package = json.loads(package_file.read_text(encoding="utf-8"))
        seen[name] = str(package.get("version", ""))
        for dependency in (package.get("dependencies") or {}):
            stack.append(dependency)
    return dict(sorted(seen.items()))


def stage_payload(report: dict) -> None:
    raw_app = STAGE / "app-raw"
    payload_report_file = STAGE / "payload-report.json"
    command = [
        sys.executable,
        str(ROOT / "tools" / "fetch_payload.py"),
        "--dest", str(raw_app),
        "--cache", str(CACHE / "ghcr"),
        "--report", str(payload_report_file),
    ]
    print("Mengambil payload aplikasi dari GHCR terpin digest...")
    subprocess.run(command, check=True)
    payload_report = json.loads(payload_report_file.read_text(encoding="utf-8"))
    report["payload"] = payload_report

    app_dest = INSTALLER_STAGE / "app"
    app_dest.mkdir(parents=True)
    shutil.copy2(raw_app / "package.json", app_dest / "package.json")
    server_src = raw_app / "apps" / "server"
    server_dest = app_dest / "apps" / "server"
    server_dest.mkdir(parents=True)
    shutil.copy2(server_src / "package.json", server_dest / "package.json")
    shutil.copytree(server_src / "dist", server_dest / "dist")
    shutil.copytree(server_src / "migrations", server_dest / "migrations")
    if (server_src / "seed.sql").exists():
        shutil.copy2(server_src / "seed.sql", server_dest / "seed.sql")
    web_dest = app_dest / "apps" / "web" / "dist"
    web_dest.parent.mkdir(parents=True)
    shutil.copytree(raw_app / "apps" / "web" / "dist", web_dest)

    server_package = json.loads((server_src / "package.json").read_text(encoding="utf-8"))
    roots = sorted((server_package.get("dependencies") or {}).keys())
    closure = dependency_closure(raw_app / "node_modules", roots)
    report["production_dependencies"] = closure
    modules_dest = app_dest / "node_modules"
    modules_dest.mkdir()
    removed_prebuilds = []
    for name in closure:
        source = raw_app / "node_modules" / name
        dest = modules_dest / name
        shutil.copytree(source, dest, symlinks=False)
        # Paket bare-* hanya memakai prebuilds pada runtime Bare, bukan Node.
        # Buang semua prebuilds non-Windows agar tidak ada binary Linux ikut.
        prebuilds = dest / "prebuilds"
        if prebuilds.exists():
            for child in list(prebuilds.iterdir()):
                if child.name != "win32-x64":
                    removed_prebuilds.append(f"{name}/prebuilds/{child.name}")
                    shutil.rmtree(child)
        for pattern in ("*.pdb", "binding.c", "CMakeLists.txt"):
            for file in dest.rglob(pattern):
                file.unlink()
    report["removed_non_windows_prebuilds"] = removed_prebuilds

    package = json.loads((app_dest / "package.json").read_text(encoding="utf-8"))
    if package.get("version") != APP_VERSION:
        raise RuntimeError(f"Versi payload tidak cocok: {package.get('version')} != {APP_VERSION}")
    required = [
        app_dest / "apps" / "server" / "dist" / "index.js",
        app_dest / "apps" / "server" / "dist" / "setup-cli.js",
        app_dest / "apps" / "web" / "dist" / "index.html",
    ]
    migrations = sorted((app_dest / "apps" / "server" / "migrations").glob("*.sql"))
    if not migrations:
        raise RuntimeError("Migrasi database tidak ditemukan di payload.")
    for file in required:
        if not file.exists():
            raise RuntimeError(f"Berkas payload wajib tidak ada: {file}")
    report["migration_count"] = len(migrations)
    report["migration_files"] = [file.name for file in migrations]

    native_linux = []
    elf_files = []
    symlinks = []
    for file in app_dest.rglob("*"):
        if file.is_symlink():
            symlinks.append(str(file.relative_to(app_dest)))
            continue
        if not file.is_file():
            continue
        lower = file.name.lower()
        relative = str(file.relative_to(app_dest)).replace(os.sep, "/")
        if lower.endswith((".node", ".so", ".dylib")):
            native_linux.append(relative)
        if lower.endswith(".bare") and "/win32-x64/" not in f"/{relative}":
            native_linux.append(relative)
        with file.open("rb") as handle:
            magic = handle.read(4)
        if magic == b"\x7fELF":
            elf_files.append(relative)
    if native_linux or elf_files or symlinks:
        raise RuntimeError(
            "Payload akhir mengandung binary/symlink yang tidak aman untuk Windows: "
            f"native={native_linux}, elf={elf_files}, symlink={symlinks}"
        )
    report["payload_native_check"] = {
        "linux_native_files": native_linux,
        "elf_files": elf_files,
        "symlinks": symlinks,
    }
    print(f"[OK] Payload {APP_VERSION} lengkap, {len(migrations)} migrasi, tanpa binary Linux.")


def stage_node(report: dict) -> None:
    archive_path = download_pinned("node")
    dest = INSTALLER_STAGE / "runtime" / "node"
    dest.mkdir(parents=True)
    found = {}
    with zipfile.ZipFile(archive_path) as archive:
        for info, parts in safe_zip_members(archive):
            if info.is_dir() or len(parts) != 2:
                continue
            name = parts[1]
            if name in ("node.exe", "LICENSE", "README.md"):
                extract_zip_member(archive, info, dest / name)
                found[name] = (dest / name).stat().st_size
    if "node.exe" not in found or not is_pe(dest / "node.exe"):
        raise RuntimeError("node.exe Windows tidak ditemukan atau bukan berkas PE.")
    report["node"] = {"version": DOWNLOADS["node"]["version"], "files": found}
    print("[OK] Node.js Windows siap.")


def stage_postgres(report: dict) -> None:
    archive_path = download_pinned("postgres")
    dest = INSTALLER_STAGE / "runtime" / "postgres"
    dest.mkdir(parents=True)
    copied = 0
    skipped = []
    with zipfile.ZipFile(archive_path) as archive:
        for info, parts in safe_zip_members(archive):
            if info.is_dir():
                continue
            # Arsip EDB berakar pgsql/.
            if parts and parts[0] == "pgsql":
                parts = parts[1:]
            if not parts:
                continue
            relative = "/".join(parts)
            lower = relative.lower()
            if (
                lower.startswith("pgadmin")
                or lower.startswith("stackbuilder")
                or lower.startswith("include/")
                or lower.startswith("doc/")
                or "/doc/" in lower
                or lower.startswith("share/doc/")
                or lower.startswith("share/man/")
                or lower.endswith((".pdb", ".lib", ".a"))
            ):
                skipped.append(relative)
                continue
            if parts[0] not in ("bin", "lib", "share") and not (
                len(parts) == 1 and (lower.startswith("license") or lower.endswith(".txt"))
            ):
                skipped.append(relative)
                continue
            extract_zip_member(archive, info, dest.joinpath(*parts))
            copied += 1
    required = [
        "bin/postgres.exe", "bin/initdb.exe", "bin/psql.exe",
        "bin/pg_isready.exe", "bin/pg_dump.exe", "bin/pg_ctl.exe",
    ]
    for relative in required:
        file = dest / relative
        if not file.exists() or not is_pe(file):
            raise RuntimeError(f"PostgreSQL Windows tidak lengkap: {relative} tidak ada/bukan PE.")
    dlls = sorted(file.name for file in (dest / "bin").glob("*.dll"))
    lib_dlls = sorted(file.name for file in (dest / "lib").glob("*.dll"))
    if not dlls and not lib_dlls:
        raise RuntimeError("DLL PostgreSQL tidak ditemukan.")
    for dll in list((dest / "bin").glob("*.dll")) + list((dest / "lib").glob("*.dll")):
        if not is_pe(dll):
            raise RuntimeError(f"DLL PostgreSQL bukan berkas PE Windows: {dll}")
    license_files = [file.name for file in dest.iterdir() if file.is_file()]
    if not any(name.lower().startswith("license") for name in license_files):
        # Beberapa arsip EDB menaruh lisensi di share; salin penanda yang jelas.
        candidates = list(dest.rglob("*[Ll]icense*")) + list(dest.rglob("*COPYRIGHT*"))
        if candidates:
            shutil.copy2(candidates[0], dest / "LICENSE-POSTGRESQL.txt")
            license_files.append("LICENSE-POSTGRESQL.txt")
    report["postgres"] = {
        "version": DOWNLOADS["postgres"]["version"],
        "files_copied": copied,
        "files_skipped_count": len(skipped),
        "required_exe": required,
        "bin_dll_count": len(dlls),
        "lib_dll_count": len(lib_dlls),
        "license_files": license_files,
    }
    print(f"[OK] PostgreSQL Windows siap ({copied} berkas, {len(skipped)} berkas tidak perlu dibuang).")


def stage_nssm(report: dict) -> None:
    archive_path = download_pinned("nssm")
    runtime = INSTALLER_STAGE / "runtime"
    runtime.mkdir(parents=True, exist_ok=True)
    found = []
    with zipfile.ZipFile(archive_path) as archive:
        for info, parts in safe_zip_members(archive):
            if info.is_dir():
                continue
            if len(parts) >= 3 and parts[-2] == "win64" and parts[-1] == "nssm.exe":
                extract_zip_member(archive, info, runtime / "nssm.exe")
                found.append("nssm.exe")
            elif parts[-1] == "README.txt":
                extract_zip_member(archive, info, runtime / "LICENSE-NSSM-README.txt")
                found.append("LICENSE-NSSM-README.txt")
    if not is_pe(runtime / "nssm.exe"):
        raise RuntimeError("nssm.exe Windows tidak ditemukan atau bukan berkas PE.")
    report["nssm"] = {"version": DOWNLOADS["nssm"]["version"], "files": found}
    print("[OK] NSSM Windows siap.")


def stage_source_files(report: dict) -> None:
    shutil.copytree(ROOT / "scripts", INSTALLER_STAGE / "scripts")
    shutil.copytree(ROOT / "docs", INSTALLER_STAGE / "docs")
    shutil.copytree(ROOT / "assets", INSTALLER_STAGE / "assets")
    build_info = {
        "app": "Madrasah Open",
        "appVersion": APP_VERSION,
        "installerRevision": INSTALLER_REVISION,
        "payloadImage": report["payload"]["image"],
        "payloadIndexDigest": report["payload"]["index_digest"],
        "payloadManifestDigest": report["payload"]["manifest_digest"],
        "nodeVersion": DOWNLOADS["node"]["version"],
        "postgresVersion": DOWNLOADS["postgres"]["version"],
        "nssmVersion": DOWNLOADS["nssm"]["version"],
        "signed": False,
    }
    (INSTALLER_STAGE / "BUILD-INFO.json").write_text(
        json.dumps(build_info, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    files = [file for file in INSTALLER_STAGE.rglob("*") if file.is_file()]
    report["staged_file_count"] = len(files)
    report["staged_size_bytes"] = sum(file.stat().st_size for file in files)


def run_powershell_tests(report: dict, skip: bool) -> None:
    if skip:
        report["powershell_tests"] = {"status": "dilewati atas permintaan"}
        return
    candidates = [
        os.environ.get("PWSH"),
        str(CACHE / "tools" / "pwsh" / "pwsh"),
        shutil.which("pwsh"),
        shutil.which("powershell"),
        shutil.which("powershell.exe"),
    ]
    executable = next((item for item in candidates if item and Path(item).exists()), None)
    if not executable:
        report["powershell_tests"] = {"status": "tidak dijalankan: pwsh/powershell tidak ditemukan"}
        print("[PERINGATAN] PowerShell tidak ditemukan; tes skrip dilewati.")
        return
    print(f"Menjalankan tes PowerShell dengan {executable}...")
    result = subprocess.run(
        [executable, "-NoProfile", "-File", str(ROOT / "tests" / "Test-Scripts.ps1")],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        check=False,
    )
    print(result.stdout)
    report["powershell_tests"] = {
        "status": "lulus" if result.returncode == 0 else "gagal",
        "executable": executable,
        "exit_code": result.returncode,
        "output": result.stdout,
    }
    if result.returncode != 0:
        raise RuntimeError("Tes PowerShell gagal.")


def compile_nsis(output_dir: Path, report: dict) -> Path:
    makensis = os.environ.get("MAKENSIS") or shutil.which("makensis") or shutil.which("makensis.exe")
    if not makensis:
        for candidate in (
            Path("C:/Program Files (x86)/NSIS/makensis.exe"),
            Path("C:/Program Files/NSIS/makensis.exe"),
        ):
            if candidate.exists():
                makensis = str(candidate)
                break
    if not makensis:
        raise RuntimeError("makensis tidak ditemukan. Pasang NSIS atau set variabel MAKENSIS.")
    output_dir.mkdir(parents=True, exist_ok=True)
    output_file = output_dir / INSTALLER_NAME
    command = [
        makensis,
        "-V3",
        f"-DSTAGE_DIR={INSTALLER_STAGE}",
        f"-DOUTPUT_FILE={output_file}",
        f"-DICON_FILE={ROOT / 'assets' / 'madrasah-open.ico'}",
        f"-DLICENSE_FILE={ROOT / 'docs' / 'LISENSI-DAN-PIHAK-KETIGA.txt'}",
        str(ROOT / "installer.nsi"),
    ]
    print("Mengompilasi installer NSIS...")
    result = subprocess.run(command, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, check=False)
    print(result.stdout)
    warnings = [
        line for line in result.stdout.splitlines()
        if line.strip().lower().startswith("warning")
    ]
    report["nsis"] = {
        "executable": makensis,
        "exit_code": result.returncode,
        "warnings": warnings,
        "output": result.stdout,
    }
    if result.returncode != 0:
        raise RuntimeError("Kompilasi NSIS gagal.")
    if warnings:
        raise RuntimeError(f"Kompilasi NSIS menghasilkan warning yang harus diperiksa: {warnings}")
    if not output_file.exists() or not is_pe(output_file):
        raise RuntimeError("Installer hasil NSIS tidak ada atau bukan berkas PE Windows.")
    return output_file


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", default=str(ROOT / "dist"), help="Folder artefak hasil")
    parser.add_argument("--skip-tests", action="store_true", help="Lewati tes PowerShell")
    args = parser.parse_args()
    output_dir = Path(args.output).expanduser().resolve()

    if INSTALLER_STAGE.exists():
        shutil.rmtree(INSTALLER_STAGE)
    INSTALLER_STAGE.mkdir(parents=True)
    report = {
        "app_version": APP_VERSION,
        "installer_name": INSTALLER_NAME,
        "installer_revision": INSTALLER_REVISION,
        "revision_note": "Installer Windows lokal untuk aplikasi 1.2.1: setup MI/MTs/MA sekaligus, layanan database+aplikasi sebagai NetworkService, firewall Private, resume setup gagal tanpa menggandakan data.",
        "downloads": {
            name: {
                "version": spec["version"],
                "url": spec["url"],
                "sha256": spec["sha256"],
            }
            for name, spec in DOWNLOADS.items()
        },
    }
    stage_payload(report)
    stage_node(report)
    stage_postgres(report)
    stage_nssm(report)
    stage_source_files(report)
    run_powershell_tests(report, args.skip_tests)
    installer = compile_nsis(output_dir, report)

    guide = output_dir / "PANDUAN-WINDOWS.md"
    shutil.copy2(ROOT / "docs" / "PANDUAN-WINDOWS.md", guide)
    installer_hash = sha256_file(installer)
    guide_hash = sha256_file(guide)
    report["installer"] = {
        "path": installer.name,
        "size_bytes": installer.stat().st_size,
        "sha256": installer_hash,
        "pe_verified": is_pe(installer),
        "signed": False,
    }
    report["guide"] = {"path": str(guide), "sha256": guide_hash}
    checksum_file = output_dir / "SHA256SUMS.txt"
    checksum_file.write_text(
        f"{installer_hash}  {installer.name}\n{guide_hash}  {guide.name}\n",
        encoding="utf-8",
    )
    report_file = output_dir / "LAPORAN-BUILD.json"
    report_file.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"[SELESAI] Installer: {installer}")
    print(f"Ukuran: {installer.stat().st_size:,} byte")
    print(f"SHA-256: {installer_hash}")
    print(f"Panduan: {guide}")
    print(f"Laporan build: {report_file}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"BUILD GAGAL: {exc}", file=sys.stderr)
        raise SystemExit(1)
