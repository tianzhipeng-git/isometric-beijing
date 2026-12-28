"""Command line utilities for offline DZI pyramid export."""
import argparse
import json

from .releases import export_pyramid


def main():
    parser = argparse.ArgumentParser(description="北京像素地图离线金字塔导出工具")
    commands = parser.add_subparsers(dest="command", required=True)
    export = commands.add_parser("export", help="导出 256px 无损 PNG DZI 金字塔")
    export.add_argument("image")
    export.add_argument("output", help="不含 .dzi 后缀的输出路径")
    export.add_argument("--engine", choices=["auto", "vips", "pillow"], default="auto")
    args = parser.parse_args()
    result = export_pyramid(args.image, args.output, engine=args.engine)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
