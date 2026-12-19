/**
 * 生成应用图标：把 PNG 转成包含多个尺寸的 ICO（Windows 标准图标格式）
 * 用法：node scripts/make-icon.js <输入PNG路径> <输出ICO路径>
 * 需要 Pillow（python -m pip install pillow）
 */
const { execFileSync } = require('child_process');
const path = require('path');

const input = process.argv[2] || 'D:/GoExplorer.png';
const output = process.argv[3] || path.join(__dirname, '..', 'assets', 'app.ico');

const py = `
import sys
from PIL import Image
src, dst = sys.argv[1], sys.argv[2]
img = Image.open(src).convert('RGBA')
# electron-builder 要求至少 256x256 且为正方形：以最大边为基准居中铺透明画布
w, h = img.size
side = max(w, h)
canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
canvas.paste(img, ((side - w) // 2, (side - h) // 2), img)
# 生成 Windows 常用的多尺寸
sizes = [(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)]
canvas.save(dst, format='ICO', sizes=sizes)
print('ICO 已生成:', dst, '尺寸:', sizes)
`;

const fs = require('fs');
fs.mkdirSync(path.dirname(output), { recursive: true });
const out = execFileSync('python', ['-c', py, input, output], { encoding: 'utf8' });
console.log(out.trim());
