#!/usr/bin/env python3
import os
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

source = Path(sys.argv[1]).resolve(strict=True)
output = Path(sys.argv[2])
with ZipFile(output, "x", compression=ZIP_DEFLATED) as archive:
    for directory, directories, filenames in os.walk(source, followlinks=True):
        root = Path(directory)
        if root == source and "runtime" in directories:
            directories.remove("runtime")
        directories.sort()
        for file in sorted([*(root / name for name in directories), *(root / name for name in filenames)]):
            if not file.resolve(strict=True).is_relative_to(source):
                raise ValueError(f"Path points outside the package: {file.relative_to(source)}")
        for name in sorted(filenames):
            path = root / name
            archive.write(path, Path("stackit-landing-zone-mcp") / path.relative_to(source))
