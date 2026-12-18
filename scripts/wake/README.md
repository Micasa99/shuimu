# 圆柱绕流专题

网页直接使用已生成的 MP4 和 WebP。以下只用于复算。两段视频共用同一速度场，雷诺数 140 是演示输入。颜色和帧速率用于显示，不能直接读作流速和物理时间。

1. `wake.cpp` 在 384 × 160 网格上求解二维格子玻尔兹曼方程。圆柱直径 20 格，入口速度每步 0.068 格。横向速度在下游三个直径处向上过零时记录相位。当前取一个 1534 步的周期，每八步保存一次速度场。
2. `tracers.cpp` 在 192 个快照间插值，以中点法跟踪粒子。最后一个快照距周期结束还有六步。改变模拟参数或浮点实现后，先核对实际周期，再调整插值与帧数。
3. `draw.py` 叠加纸面、金属圆柱和标尺，复用征题页纸纹。重新合成需要 Clang、Python 3、NumPy、OpenCV、Pillow、FFmpeg（libx264）、cwebp 和品牌字体。轨迹计算约需 2.4 GB 内存。

在仓库根目录执行，两种配色依次生成。缓存和编译产物写到 `.dev/wake/`。视频通过检查后才会替换对应的网页成品。

```sh
export FONTS=/path/to/fonts  # 包含 GoogleSansCode-400.ttf
bash scripts/wake/make.sh paper
bash scripts/wake/make.sh dark
```

只检查已提交的影片时，运行 `python3 scripts/wake/verify.py`，需要 NumPy 和 OpenCV。检查包括 192 帧、24 fps、1920 × 720 像素、相邻帧变化、循环接缝与封面首帧差异。
