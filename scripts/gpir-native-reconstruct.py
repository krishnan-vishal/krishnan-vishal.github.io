#!/usr/bin/env python3
"""Stage only exact reviewed repository bytes and a reviewed live bundle pin.
The repository files already include the approved deny-only guard. The live
fingerprint determines whether the existing function actually needs deployment.
"""
import hashlib
import json
import os
import re
import sys
from pathlib import Path, PurePosixPath
from urllib.error import HTTPError
from urllib.request import Request, HTTPRedirectHandler, build_opener

MANIFEST = Path(__file__).with_name("gpir-native-reconstruction.json")
ALLOWED = re.compile(r"supabase/functions/(?:_shared|gpir-[a-z0-9-]+)/[a-zA-Z0-9_.-]+")
ASSETS = {"assets/js/announcement-lifecycle.js", "assets/js/open-positions-model.mjs"}

class Rejected(Exception):
    pass

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise Rejected("REDIRECT")

def require(ok, code):
    if not ok:
        raise Rejected(code)

def manifest():
    return json.loads(MANIFEST.read_text())

def verified_checkout(repo, slug, spec):
    require(spec["entrypoint"] == f"supabase/functions/{slug}/index.ts", "ENTRYPOINT")
    require(spec["entrypoint"] in spec["files"], "MANIFEST")
    repo = Path(repo).resolve(strict=True)
    result = {}
    for p, digest in spec["files"].items():
        require(ALLOWED.fullmatch(p) or p in ASSETS, "PATH")
        file = repo / p
        require(file.is_file() and not file.is_symlink() and file.resolve() == file, "CHECKOUT_PATH")
        data = file.read_bytes()
        require(hashlib.sha256(data).hexdigest() == digest, "CHECKOUT_DIGEST")
        result[p] = data
    return result

def validate_live(remote, slug, spec):
    require(remote.get("slug") == slug and remote.get("status") == "ACTIVE", "LIVE_TARGET")
    require(remote.get("version") == spec["version"] and remote.get("ezbr_sha256") == spec["bundle_sha256"], "LIVE_DRIFT")
    require(remote.get("verify_jwt") is spec["verify_jwt"] and remote.get("import_map") is False, "LIVE_CONFIG")

def live_metadata(project, slug):
    require(re.fullmatch(r"[a-z0-9]{20}", project) and re.fullmatch(r"gpir-[a-z0-9-]+", slug), "TARGET")
    token = os.environ.get("SUPABASE_ACCESS_TOKEN")
    require(bool(token), "AUTH")
    url = f"https://api.supabase.com/v1/projects/{project}/functions/{slug}"
    request = Request(url, headers={"Authorization":"Bearer "+token,"Accept":"application/json"})
    with build_opener(NoRedirect()).open(request, timeout=30) as response:
        require(response.status == 200, "HTTP")
        return json.loads(response.read(65537))

def stage(files, target):
    target = Path(target).resolve(strict=True)
    for p in files:
        f = target.joinpath(*PurePosixPath(p).parts)
        require(f.is_relative_to(target) and not f.exists() and not f.is_symlink(), "DESTINATION")
        for parent in f.parents:
            if parent == target:
                break
            require(not parent.is_symlink() and (not parent.exists() or parent.is_dir()), "DESTINATION")
    for p, data in files.items():
        f = target / p
        f.parent.mkdir(parents=True, exist_ok=True)
        with f.open("xb") as out:
            out.write(data)

def main():
    os.umask(0o077)
    specs = manifest()
    mode, *args = sys.argv[1:]
    if mode == "--verify-checkout":
        repo, = args
        for slug, spec in specs.items():
            verified_checkout(repo, slug, spec)
        print("MCP_RECONSTRUCT_CHECKOUT_VERIFIED")
        return
    repo, project, slug = args
    require(mode in ("--stage", "--recheck") and slug in specs, "TARGET")
    spec = specs[slug]
    files = verified_checkout(repo, slug, spec)
    validate_live(live_metadata(project, slug), slug, spec)
    if mode == "--stage":
        stage(files, Path.cwd())
        if spec["requires_deploy"]:
            Path("reconstructed-needs-deploy").touch(exist_ok=False)
    print("MCP_RECONSTRUCT_VERIFIED")

if __name__ == "__main__":
    try:
        main()
    except Rejected as error:
        print("MCP_RECONSTRUCT_FAILED:", str(error), file=sys.stderr)
        sys.exit(1)
    except HTTPError as error:
        print("MCP_RECONSTRUCT_HTTP_FAILED:", error.code, file=sys.stderr)
        sys.exit(1)
    except Exception:
        print("MCP_RECONSTRUCT_FAILED: INVALID_RESPONSE_OR_IO", file=sys.stderr)
        sys.exit(1)
