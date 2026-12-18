#!/usr/bin/env python3
"""生成桌面应用图标：依赖 rsvg-convert、Pillow、iconutil（macOS）。
用法：python3 scripts/make-icons.py
源文件：src-tauri/icons/app-icon.svg（1024×1024）
产物：src-tauri/icons/{32x32.png,128x128.png,128x128@2x.png,icon.png,icon.ico,icon.icns}
"""
import os, shutil, subprocess, tempfile, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ICON_DIR = ROOT / "src-tauri" / "icons"
SRC_SVG = ICON_DIR / "app-icon.svg"

def render(svg: Path, out_png: Path, size: int):
    subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(size), str(svg), "-o", str(out_png)], check=True)

def main():
    if shutil.which("rsvg-convert") is None:
        sys.exit("缺少 rsvg-convert（macOS: brew install librsvg）")
    from PIL import Image
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        # 直接产物
        for name, size in [("32x32.png", 32), ("128x128.png", 128), ("128x128@2x.png", 256), ("icon.png", 512)]:
            render(SRC_SVG, ICON_DIR / name, size)
        # ICO（Windows）
        ico_sizes = [16, 24, 32, 48, 64, 128, 256]
        frames = []
        for s in ico_sizes:
            p = tmp / f"ico_{s}.png"
            render(SRC_SVG, p, s)
            frames.append(Image.open(p).convert("RGBA"))
        frames[-1].save(ICON_DIR / "icon.ico", format="ICO", sizes=[(s, s) for s in ico_sizes])
        # ICNS（macOS，iconutil 需要 iconset 目录）
        iconset = tmp / "app.iconset"
        iconset.mkdir()
        icns_map = {
            "icon_16x16.png": 16, "icon_16x16@2x.png": 32,
            "icon_32x32.png": 32, "icon_32x32@2x.png": 64,
            "icon_128x128.png": 128, "icon_128x128@2x.png": 256,
            "icon_256x256.png": 256, "icon_256x256@2x.png": 512,
            "icon_512x512.png": 512, "icon_512x512@2x.png": 1024,
        }
        for name, size in icns_map.items():
            render(SRC_SVG, iconset / name, size)
        if shutil.which("iconutil"):
            subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(ICON_DIR / "icon.icns")], check=True)
        else:
            print("未找到 iconutil，跳过 icon.icns（仅 macOS 打包需要）")
    print("图标已生成到", ICON_DIR)

if __name__ == "__main__":
    main()
