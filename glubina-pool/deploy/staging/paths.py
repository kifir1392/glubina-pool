"""Generate the private Nginx map only from a verified staging bundle."""
import argparse
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from static_bundle import verify


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("checksum")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    files = verify(args.bundle, args.checksum)["files"]
    paths = {"/" + name for name in files}
    for name in files:
        if name == "index.html" or name.endswith("/index.html"):
            directory = "/" + name.removesuffix("index.html")
            paths.add(directory)
            if directory != "/":
                paths.add(directory.rstrip("/"))
    with args.output.open("x", encoding="ascii", newline="\n") as output:
        for path in sorted(paths):
            output.write(f'"{path}" 1;\n')


if __name__ == "__main__":
    main()
