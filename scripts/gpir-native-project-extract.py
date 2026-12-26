#!/usr/bin/env python3
"""Extract only reviewed project-layout bundles using the documented read API.
No response path is used for a write unless it exactly matches the reviewed
manifest and every byte is verified. Never print response contents.
"""
import hashlib
import json
import os
import re
import sys
from email import policy
from email.parser import BytesParser
from pathlib import Path, PurePosixPath
from urllib.error import HTTPError
from urllib.request import Request, HTTPRedirectHandler, build_opener

LIMIT = 32 * 1024 * 1024
SHARED = re.compile(r"supabase/functions/(?:_shared|gpir-[a-z0-9-]+)/[a-zA-Z0-9_.-]+")
ASSETS = {"assets/js/announcement-lifecycle.js", "assets/js/open-positions-model.mjs"}
MANIFEST = Path(__file__).with_name("gpir-native-project-bundles.json")

class Rejected(Exception):
    pass

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise Rejected("REDIRECT")

def require(ok, code):
    if not ok:
        raise Rejected(code)

def clean_path(raw):
    require(isinstance(raw, str) and bool(raw) and "%" not in raw and
            "\\" not in raw and not any(ord(c) < 32 for c in raw), "PATH")
    if raw.startswith("file:///"):
        raw = raw[7:]
    require("://" not in raw and not raw.startswith("//"), "PATH")
    require(all(p not in ("", ".", "..") for p in raw.lstrip("/").split("/")), "PATH")
    return raw

def root_prefix(raw, entrypoint):
    path = clean_path(raw)
    if path == entrypoint:
        return ""
    require(path.startswith("/") and path.endswith("/" + entrypoint), "ENTRYPOINT")
    prefix = path[:-len(entrypoint)]
    # Only Supabase's known source worktree (or container source root).
    require(re.fullmatch(r"/tmp/user_fn_[a-z0-9]+_[a-f0-9-]+_[0-9]+/source/|/src/", prefix), "ENTRYPOINT_ROOT")
    return prefix

def extract(content_type, payload, spec, root, remote_metadata=None):
    require(len(payload) <= LIMIT and "\r" not in content_type and "\n" not in content_type, "RESPONSE")
    message = BytesParser(policy=policy.default).parsebytes(
        ("Content-Type: " + content_type + "\r\nMIME-Version: 1.0\r\n\r\n").encode("ascii") + payload)
    require(message.is_multipart() and message.get_content_maintype() == "multipart" and not message.defects, "MULTIPART")
    expected = spec["files"]
    entrypoint = spec["entrypoint"]
    require(entrypoint in expected and all(SHARED.fullmatch(p) or p in ASSETS for p in expected), "MANIFEST")
    metadata = None
    parts = []
    for part in message.iter_parts():
        require(not part.is_multipart() and not part.defects and len(part.get_all("Supabase-Path", [])) <= 1
                and len(part.get_all("Content-Disposition", [])) == 1, "PART")
        path = part.get("Supabase-Path") or part.get_filename()
        body = part.get_payload(decode=True)
        require(isinstance(body, bytes) and not part.defects, "PART")
        if path:
            parts.append((clean_path(str(path)), body))
        else:
            require(part.get_param("name", header="content-disposition") == "metadata" and metadata is None, "METADATA")
            metadata = json.loads(body)
    require(metadata is None or isinstance(metadata, dict), "METADATA")
    metadata = metadata or {}
    source_entrypoint = metadata.get("deno2_entrypoint_path") or metadata.get("entrypoint_path") or (remote_metadata or {}).get("entrypoint_path")
    prefix = root_prefix(source_entrypoint, entrypoint)
    verified = {}
    for path, body in parts:
        if path.startswith("/"):
            require(bool(prefix) and path.startswith(prefix), "PATH_ROOT")
            path = path[len(prefix):]
        require(path in expected and path not in verified, "PATH_MANIFEST")
        require(hashlib.sha256(body).hexdigest() == expected[path], "SOURCE_DIGEST")
        verified[path] = body
    require(set(verified) == set(expected), "INCOMPLETE_MANIFEST")
    # No extraction until the complete response has matched the manifest.
    root = Path(root).resolve(strict=True)
    for path in verified:
        target = root.joinpath(*PurePosixPath(path).parts)
        require(target.is_relative_to(root) and not target.exists() and not target.is_symlink(), "DESTINATION")
        for parent in target.parents:
            if parent == root:
                break
            require(not parent.is_symlink() and (not parent.exists() or parent.is_dir()), "DESTINATION")
    for path, body in verified.items():
        target = root.joinpath(*PurePosixPath(path).parts)
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("xb") as handle:
            handle.write(body)

def main():
    os.umask(0o077)
    project, slug = sys.argv[1:]
    manifest = json.loads(MANIFEST.read_text())
    require(re.fullmatch(r"[a-z0-9]{20}", project) and slug in manifest, "TARGET")
    token = os.environ.get("SUPABASE_ACCESS_TOKEN")
    require(bool(token), "AUTH")
    url = f"https://api.supabase.com/v1/projects/{project}/functions/{slug}"
    opener = build_opener(NoRedirect())
    auth = {"Authorization": "Bearer " + token}
    with opener.open(Request(url, headers={**auth, "Accept": "application/json"}), timeout=30) as response:
        require(response.status == 200, "HTTP")
        remote = json.loads(response.read(65537))
        require(remote.get("slug") == slug and remote.get("verify_jwt") is False and remote.get("import_map") is False, "REMOTE_CONFIG")
        root_prefix(remote.get("entrypoint_path"), manifest[slug]["entrypoint"])
    request = Request(url + "/body", headers={**auth, "Accept": "multipart/form-data"})
    with opener.open(request, timeout=60) as response:
        require(response.status == 200, "HTTP")
        payload = response.read(LIMIT + 1)
        extract(response.headers.get("Content-Type", ""), payload, manifest[slug], Path.cwd(), remote)
    print("MCP_PRIVATE_PROJECT_EXTRACT_OK")

if __name__ == "__main__":
    try:
        main()
    except Rejected as error:
        print("MCP_PRIVATE_PROJECT_EXTRACT_FAILED:", str(error), file=sys.stderr)
        sys.exit(1)
    except HTTPError as error:
        print("MCP_PRIVATE_PROJECT_EXTRACT_HTTP_FAILED:", error.code, file=sys.stderr)
        sys.exit(1)
    except Exception:
        print("MCP_PRIVATE_PROJECT_EXTRACT_FAILED: INVALID_RESPONSE_OR_IO", file=sys.stderr)
        sys.exit(1)
