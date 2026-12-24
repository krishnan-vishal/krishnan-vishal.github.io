#!/usr/bin/env python3
"""GitHub sealed box using platform LibSodium. Input/output are private pipes."""
import base64
import ctypes
import ctypes.util
import json
import sys

def main():
    value = json.loads(sys.stdin.buffer.read(4096))
    token = value["token"].encode("ascii")
    key = base64.b64decode(value["key"], validate=True)
    if not 0 < len(token) <= 256 or len(key) != 32:
        raise ValueError
    library = ctypes.util.find_library("sodium")
    if library is None:
        raise RuntimeError
    sodium = ctypes.cdll.LoadLibrary(library)
    if sodium.sodium_init() < 0:
        raise RuntimeError
    sodium.crypto_box_seal.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_ulonglong, ctypes.c_void_p]
    sodium.crypto_box_seal.restype = ctypes.c_int
    output = ctypes.create_string_buffer(len(token) + 48)
    source = ctypes.create_string_buffer(token)
    public = ctypes.create_string_buffer(key)
    try:
        if sodium.crypto_box_seal(output, source, len(token), public) != 0:
            raise RuntimeError
        sys.stdout.buffer.write(output.raw)
    finally:
        ctypes.memset(source, 0, len(token))
if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit(1)
