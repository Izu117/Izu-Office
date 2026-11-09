import argparse
import json
from pathlib import Path

from .contracts import registry


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["rooms"])
    parser.add_argument("--registry", type=Path, default=Path("fixtures/rooms.json"))
    args = parser.parse_args()
    print(json.dumps(sorted(registry(args.registry))))


if __name__ == "__main__":
    main()
