---
name: quantumult-icon-assets
description: 为 Icon 仓库新增或刷新 Quantumult 图标，从 SVG 渲染透明 PNG，并同步 README 预览和直链。根目录头像、普通图片和 Clash 规则不适用。
---

# Quantumult 图标

交付 `quantumult/<name>.png` 和 README「Quantumult 图标」表中对应的一行。文件名只用小写英文字母、数字、连字符和下划线，刷新时沿用原路径。先核对目标已有改动，保留无关条目。

优先采用用户提供、品牌官方或维护中的图标库的 SVG 原图。选取方形画布，非方形图案按原比例居中留白，避免拉伸。缺少矢量源时说明位图质量限制，未经用户要求不放大小图。

在仓库根目录使用 [渲染脚本](scripts/render_svg_icon.py)。将示例中的源文件和名称换成实际目标，`--source` 也接受 HTTP(S) 直链。

```bash
conda run -n py312 python skills/quantumult-icon-assets/scripts/render_svg_icon.py \
  --source /path/to/service.svg --out quantumult/service.png
sips -g pixelWidth -g pixelHeight -g hasAlpha quantumult/service.png
file quantumult/service.png
```

脚本依赖 macOS `sips`，按比例缩放并居中补透明边，默认输出 144×144。校验尺寸和 Alpha 通道后替换目标。还需查看成图，确认背景透明、主体清晰且无裁切、变形或角落缩图。失败时先检查原图、画布和 `viewBox`。

README 预览使用相对路径 `![service](quantumult/service.png)`，直链使用 `https://raw.githubusercontent.com/NathanDai/Icon/main/quantumult/service.png`。新增时避免重复行，刷新时仅修正不一致的条目。交付说明来源、实际文件和验证结果，本地完成不代表远程已更新。
