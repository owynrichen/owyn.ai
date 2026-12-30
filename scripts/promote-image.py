#!/usr/bin/env python3
"""Update only the application image pin, without reserializing the kustomization."""

import re
import sys
from pathlib import Path

IMAGE = "ghcr.io/owynrichen/owyn.ai"


def update(path: Path, tag: str, digest: str) -> None:
    if not re.fullmatch(r"[A-Za-z0-9._-]+", tag) or not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
        raise ValueError("invalid image tag or digest")

    # Bytes avoid newline or encoding normalization in the rest of the file.
    text = path.read_bytes()
    sections = list(re.finditer(rb"(?m)^images:\n(.*?)(?=^[A-Za-z][A-Za-z0-9]*:|\Z)", text, re.S))
    if len(sections) != 1:
        raise ValueError("expected exactly one images section")
    section = sections[0]
    entries = list(re.finditer(rb"(?m)^- [^\n]*\n(?:^(?!- |[A-Za-z][A-Za-z0-9]*:)[^\n]*\n)*", section.group(1)))
    names = [e for e in entries if re.search(rb"(?m)^  name: " + re.escape(IMAGE.encode()) + rb"$", e.group())]
    if len(names) != 1:
        raise ValueError("expected exactly one application image")
    entry = names[0]
    pattern = rb"(?m)^- digest: sha256:[0-9a-f]{64}\n  name: " + re.escape(IMAGE.encode()) + rb"\n  newTag: (?:\"[A-Za-z0-9._-]+\"|[A-Za-z0-9._-]+)\n"
    match = re.match(pattern, entry.group())
    if not match or re.search(rb"(?m)^(?!\s*(?:#|$))", entry.group()[match.end():]):
        raise ValueError("unexpected application image format")

    # Quoted: an all-digit short sha would otherwise be a YAML number, which kustomize rejects.
    replacement = f'- digest: {digest}\n  name: {IMAGE}\n  newTag: "{tag}"\n'.encode()
    start = section.start(1) + entry.start()
    end = start + match.end()
    updated = text[:start] + replacement + text[end:]
    if updated != text:
        path.write_bytes(updated)


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("usage: promote-image.py <kustomization.yaml> <tag> <digest>")
    try:
        update(Path(sys.argv[1]), sys.argv[2], sys.argv[3])
    except (OSError, ValueError) as error:
        sys.exit(f"promote-image: {error}")
