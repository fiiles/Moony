#!/usr/bin/env python3
"""Encode one recorded take (three clips of JPEG frames) into the hero loop: crop the sidebar off,
speed up 1.3x, 0.5 s crossfades. Usage: encode.py <take-dir>/<lang> <out-dir> <lang>"""
import json, subprocess, sys
from pathlib import Path

take, outdir, lang = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
outdir.mkdir(parents=True, exist_ok=True)
crop = json.loads((take / 'meta.json').read_text())['crop']
w = 1284
h = round(crop['h'] * w / crop['w'] / 2) * 2
clips = ['1-overview', '2-stocks', '3-projection']


def run(*args):
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', *args], check=True)


def dur(p):
    return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(p)], capture_output=True, text=True, check=True).stdout)


for c in clips:
    run('-f', 'concat', '-safe', '0', '-i', str(take / c / 'frames.txt'),
        '-vf', f"setpts=PTS/1.3,fps=30,crop={crop['w']}:{crop['h']}:{crop['x']}:{crop['y']},scale={w}:{h}:flags=lanczos,format=yuv420p",
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '14', '-an', str(take / f'{c}.mp4'))
d = [dur(take / f'{c}.mp4') for c in clips]
o1, o2 = d[0] - 0.5, d[0] + d[1] - 1.0
mp4 = outdir / f'hero-loop-{lang}.mp4'
run('-i', str(take / '1-overview.mp4'), '-i', str(take / '2-stocks.mp4'), '-i', str(take / '3-projection.mp4'),
    '-filter_complex', f"[0][1]xfade=transition=fade:duration=0.5:offset={o1:.3f}[a];[a][2]xfade=transition=fade:duration=0.5:offset={o2:.3f},fade=t=in:st=0:d=0.35:color=0xF4F3EF,format=yuv420p[v]",
    '-map', '[v]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '23', '-movflags', '+faststart', '-an', str(mp4))
run('-ss', f'{d[0] - 1.2:.2f}', '-i', str(mp4), '-frames:v', '1', '-q:v', '3', str(outdir / f'hero-loop-{lang}-poster.jpg'))
# The site shows an animated AVIF, not the MP4: an image plays on its own everywhere, with no play button even where a
# power-saving mode (Safari in Low Power Mode) blocks video autoplay. Copy only the .avif and the poster to the site.
avif = outdir / f'hero-loop-{lang}.avif'
run('-i', str(mp4), '-c:v', 'libsvtav1', '-crf', '34', '-preset', '6', '-pix_fmt', 'yuv420p', '-f', 'avif', '-loop', '0', str(avif))
print(lang, f'{dur(mp4):.1f} s', f'{mp4.stat().st_size / 1e6:.2f} MB mp4', f'{avif.stat().st_size / 1e6:.2f} MB avif', 'clips', [round(x, 1) for x in d])
