#!/usr/bin/env bash
# Standard public runner only. Download verified source/model without secrets;
# third-party build code also runs in a no-network sandbox before trusted handoff.
set -euo pipefail
umask 077
dest="$1"
mkdir -p "$dest"
rev=96ec4d9823e9d0211944172da35f9f29134af990
root="$(mktemp -d /tmp/gpir-asr-build.XXXXXXXX)"
trap 'sudo -n rm -rf -- "$root"' EXIT
src="$root/src"
build="$root/build"
mkdir -m 755 "$src"
mkdir -m 777 "$build"
git -C "$src" init -q
timeout 35 git -C "$src" fetch -q --depth=1 https://github.com/ggml-org/whisper.cpp.git "$rev"
git -C "$src" checkout -q --detach FETCH_HEAD
test "$(git -C "$src" rev-parse HEAD)" = "$rev"
# Namespaced UID needs traversal of this random public-source-only directory.
# No repository credentials, lead metadata or private receipts are staged here.
chmod 711 "$root"
chmod -R a+rX "$src"
# Only public build files are created under this non-listable outer directory.
umask 022
sandbox=(sudo -n bwrap --unshare-all --die-with-parent --new-session --unshare-user --uid 65534 --gid 65534 --disable-userns
  --clearenv --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64
  --proc /proc --dev /dev --perms 1777 --tmpfs /tmp --dir /etc --ro-bind /etc/ld.so.cache /etc/ld.so.cache
  --ro-bind "$src" /upstream --bind "$build" /build --setenv PATH /usr/bin:/bin --setenv LANG C.UTF-8 --setenv HOME /tmp
  --chdir /build)
# CMake generates bindings/javascript/package.json in its source tree.
# Keep the pinned checkout read-only; configure and compile in the same
# namespace using a disposable writable copy of public upstream source.
timeout 260 "${sandbox[@]}" /usr/bin/bash -euc '
  mkdir /tmp/whisper-src
  cp -R --no-preserve=ownership,mode /upstream/. /tmp/whisper-src/
  chmod -R u+rwX /tmp/whisper-src
  /usr/bin/cmake -S /tmp/whisper-src -B /build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DGGML_CCACHE=OFF
  /usr/bin/cmake --build /build --target whisper-cli --parallel 2
'
binary="$(realpath "$build/bin/whisper-cli")"
case "$binary" in "$build/"*) ;; *) exit 1;; esac
test -f "$binary"
curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --max-time 45 --max-filesize 80000000 \
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/fb5ed9369c26eaf08392504d8446da431e0fffb9/ggml-tiny.bin' -o "$root/model.bin"
echo 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21  model.bin' | (cd "$root" && sha256sum --check --status)
install -m 755 "$binary" "$dest/whisper-cli"
install -m 644 "$root/model.bin" "$dest/model.bin"
