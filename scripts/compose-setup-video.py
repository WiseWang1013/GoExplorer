# -*- coding: utf-8 -*-
"""把安装向导演示帧合成为 MP4（保持原始宽高比 + 光标圆环 + 底部字幕 + 下载段自动压缩时长）"""
import json, os, subprocess, sys
from PIL import Image, ImageDraw, ImageFont

FRAMES = sys.argv[1]
OUT = sys.argv[2]
FFMPEG = r"D:/app/video-watch/tools/ffmpeg.exe"
FPS = 10
SLOT = 1000 // FPS
COMPRESS_PREFIX = "④"
COMPRESS_TARGET_MS = 11000

meta = json.load(open(os.path.join(FRAMES, "meta.json"), encoding="utf-8"))
frames = meta["frames"]
if not frames:
    raise SystemExit("no frames")
ui_w = meta["sizes"]["ui"]["width"]
ui_h = meta["sizes"]["ui"]["height"]
css = meta["sizes"].get("css") or {"w": ui_w, "h": ui_h}
W = 1280
H = int(round(W * ui_h / ui_w))
SCALE = W / css["w"]

# ---- 时间轴重映射：把下载等待段压缩到 COMPRESS_TARGET_MS ----
ta = tb = None
for f in frames:
    cap = f.get("caption", "")
    if cap.startswith(COMPRESS_PREFIX):
        if ta is None:
            ta = f["t"]
        tb = f["t"]
k = 1.0
if ta is not None and tb is not None and tb - ta > COMPRESS_TARGET_MS:
    k = COMPRESS_TARGET_MS / float(tb - ta)
print("frames:", len(frames), "raw dur: %.1fs" % (frames[-1]["t"] / 1000.0), "compress k=%.3f" % k)


def mapped(t):
    if ta is None or tb is None or t < ta:
        return t
    if t <= tb:
        return ta + (t - ta) * k
    return ta + (tb - ta) * k + (t - tb)


mf = [(mapped(f["t"]), f) for f in frames]
total = mf[-1][0]
slots = int(total // SLOT) + 1
print("output dur: %.1fs" % (slots / float(FPS)))

FONT = ImageFont.truetype(r"C:/Windows/Fonts/msyh.ttc", 21)


def wrap_text(draw, text, font, max_w):
    lines, cur = [], ""
    for ch in text:
        if ch == "\n":
            lines.append(cur); cur = ""; continue
        if draw.textlength(cur + ch, font=font) > max_w and cur:
            lines.append(cur); cur = ch
        else:
            cur += ch
    if cur:
        lines.append(cur)
    return lines


cmd = [FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
       "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
       "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
       "-movflags", "+faststart", OUT]
proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
cache = {}


def load(fid):
    if fid not in cache:
        im = Image.open(os.path.join(FRAMES, f"u_{fid:05d}.png")).convert("RGB")
        if im.size != (W, H):
            im = im.resize((W, H), Image.LANCZOS)
        cache[fid] = im
        if len(cache) > 30:
            for key in list(cache.keys())[:-3]:
                cache.pop(key, None)
    return cache[fid]


ptr = 0
for s in range(slots):
    T = s * SLOT
    while ptr + 1 < len(mf) and mf[ptr + 1][0] <= T + 15:
        ptr += 1
    f = mf[ptr][1]
    frame = load(f["i"]).copy()
    d = ImageDraw.Draw(frame, "RGBA")
    cx, cy = f.get("cursor", [0, 0])
    cx = max(6, min(W - 6, int(cx * SCALE)))
    cy = max(6, min(H - 6, int(cy * SCALE)))
    d.ellipse([cx - 12, cy - 12, cx + 12, cy + 12], fill=(26, 115, 232, 95), outline=(255, 255, 255, 240), width=3)
    d.ellipse([cx - 4, cy - 4, cx + 4, cy + 4], fill=(26, 115, 232, 255))
    cap = (f.get("caption") or "").strip()
    if cap:
        lines = wrap_text(d, cap, FONT, W - 110)
        line_h = 30
        bw = max(d.textlength(ln, font=FONT) for ln in lines) + 44
        bh = line_h * len(lines) + 20
        x0 = int((W - bw) / 2)
        y0 = int(H - bh - 22)
        d.rounded_rectangle([x0, y0, x0 + bw, y0 + bh], radius=16, fill=(32, 33, 36, 228))
        for i, ln in enumerate(lines):
            lw = d.textlength(ln, font=FONT)
            d.text((int((W - lw) / 2), y0 + 10 + i * line_h), ln, font=FONT, fill=(255, 255, 255, 255))
    proc.stdin.write(frame.tobytes())

proc.stdin.close()
rc = proc.wait()
print("ffmpeg exit:", rc, "output:", OUT, os.path.getsize(OUT) if os.path.exists(OUT) else 0)
