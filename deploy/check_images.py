"""Check that no image holds a ``.env`` file, which could have secrets in it.

    docker save -o images.tar <image> <image>
    python deploy/check_images.py images.tar

It looks into every layer: a file that a later layer deletes isn't in a container any more, but
whoever downloads the image still gets it. Files like ``.env.local`` and ``.envrc`` count too. CI runs this on the
images that it uploads.

Needs Python 3.14, for layers compressed with zstd. Standard library only.
"""

import argparse
import json
import sys
import tarfile
from pathlib import Path, PurePosixPath


def files_in_layer(images: tarfile.TarFile, layer: str) -> list[str]:
    """The paths of everything in a layer that isn't a folder."""
    with tarfile.open(fileobj=images.extractfile(layer)) as content:
        return [member.name for member in content if not member.isdir()]


def is_env_file(path: str) -> bool:
    return PurePosixPath(path).name.startswith(".env")


def main() -> int:
    parser = argparse.ArgumentParser(description="Check that no image holds a .env file.")
    parser.add_argument("archive", type=Path, help="the output of docker save, with one or more images")
    archive = parser.parse_args().archive

    failed = False
    with tarfile.open(archive) as images:
        for image in json.load(images.extractfile("manifest.json")):
            name = ", ".join(image["RepoTags"] or [image["Config"]])
            files = [path for layer in image["Layers"] for path in files_in_layer(images, layer)]
            found = sorted({path for path in files if is_env_file(path)})
            # An image without files would mean that this script no longer understands the format.
            if found or not files:
                failed = True
                print(f"FAIL {name}: {', '.join(found) or 'no files found in it'}")
            else:
                print(f"ok   {name}: no .env among {len(files)} files in {len(image['Layers'])} layers")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
