#!/usr/bin/env python3
"""Adds the second batch of sound effects (swim, splash, cannon tap, death, footstep surfaces, jump / land / dive, player hurt) to packages/client/public/audio.
Usage: python3 scripts/build-sounds-extra.py <dir with swim.wav, cannonball_tap.wav, snd_death1.wav, snd_footsteps1.wav> <unzipped player_movement_samples dir> <unzipped cugzilia sound effects dir>
Same treatment as build-sounds.py: mono, trimmed of silence, short fade-out, peak-matched to -3 dBFS, Ogg Vorbis. Needs numpy and an ffmpeg (PATH or imageio-ffmpeg)."""
import sys, os, shutil, subprocess, numpy as np
try:
    import imageio_ffmpeg; FF = shutil.which('ffmpeg') or imageio_ffmpeg.get_ffmpeg_exe()
except ImportError:
    FF = shutil.which('ffmpeg')
top, mv, cug = (os.path.abspath(p) for p in sys.argv[1:4])
dst = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'packages', 'client', 'public', 'audio'); os.makedirs(dst, exist_ok=True)
SR = 44100
PICK = {  # out name -> (file, max seconds)
 'splash': (f'{cug}/splash2.wav', 1.4), 'cannonhit': (f'{top}/cannonball_tap.wav', 0.6), 'boom': (f'{cug}/explosion.wav', 2.4),
 'death': (f'{top}/snd_death1.wav', 2.4),
 'step2': (f'{top}/snd_footsteps1.wav', 0.5), 'stepgrass': (f'{mv}/03_Step_grass_03.wav', 0.5), 'steprock': (f'{mv}/08_Step_rock_02.wav', 0.5),
 'stepwood': (f'{mv}/12_Step_wood_03.wav', 0.5), 'stepwater': (f'{mv}/14_Step_water_02.wav', 0.7),
 'jump': (f'{mv}/30_Jump_03.wav', 0.8), 'land': (f'{mv}/45_Landing_01.wav', 0.7), 'dive': (f'{mv}/52_Dive_02.wav', 1.2), 'underwater': (f'{mv}/26_Swim_Submerged_02.wav', 1.6),
 'hurt': (f'{mv}/61_Hit_03.wav', 0.8), 'climb': (f'{mv}/42_Cling_climb_03.wav', 0.9),
}
# NOTE: swim.ogg is hand-synthesized (soft-attack filtered-noise stroke + gurgle), not built from swim.wav, whose sharp thud read as a footstep. Don't re-add it here.
total = 0
for name, (f, cap) in PICK.items():
    raw = subprocess.run([FF, '-v', 'error', '-i', f, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    a = np.frombuffer(raw, dtype='<f4').copy(); pk = np.abs(a).max(); idx = np.where(np.abs(a) > pk * 0.012)[0]
    s, e = max(0, idx[0] - int(0.002 * SR)), min(len(a), idx[-1] + int(0.03 * SR), int(cap * SR) + idx[0])
    a = a[s:e].copy(); n = min(len(a), int(0.04 * SR)); a[-n:] *= np.linspace(1, 0, n); a *= 0.708 / np.abs(a).max()
    out = os.path.join(dst, name + '.ogg')
    subprocess.run([FF, '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'libvorbis', '-q:a', '3', out], input=a.astype('<f4').tobytes(), check=True)
    total += os.path.getsize(out); print(f'{name:10s} {len(a)/SR:5.2f}s {os.path.getsize(out)/1024:5.1f}KB')
print('total KB', total // 1024)
