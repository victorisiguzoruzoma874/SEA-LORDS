#!/usr/bin/env python3
"""Turns the picked files of the RPG Sound Pack into small mono Ogg files in packages/client/public/audio.
Usage: python3 scripts/build-sounds.py "<unzipped RPG Sound Pack dir>" ["<dir with boots-leather-step-01.wav (tinysized.zip sfx-cc0)>"]
Each clip is trimmed of leading/trailing silence, faded out, and peak-matched to -3 dBFS so the in-game gains stay comparable."""
import sys, os, numpy as np, soundfile as sf
src = sys.argv[1]; dst = os.path.join(os.path.dirname(__file__), '..', 'packages', 'client', 'public', 'audio')
os.makedirs(dst, exist_ok=True)
PICK = {  # out name -> (pack file, max seconds)
 'swing1': 'battle/swing.wav', 'swing2': 'battle/swing2.wav', 'swing3': 'battle/swing3.wav',
 'unsheathe': 'battle/sword-unsheathe2.wav',
 'magic': 'battle/magic1.wav', 'spell': ('battle/spell.wav', 2.4),
 'metal1': 'inventory/metal-small1.wav', 'metal2': 'inventory/metal-small2.wav', 'metal3': 'inventory/metal-small3.wav',
 'ring': 'inventory/metal-ringing.wav', 'wood': 'inventory/wood-small.wav', 'armor': 'inventory/armor-light.wav',
 'chain': 'inventory/chainmail2.wav',
 'coin1': 'inventory/coin.wav', 'coin2': 'inventory/coin2.wav', 'coin3': 'inventory/coin3.wav',
 'bite1': 'NPC/beetle/bite-small.wav', 'bite2': 'NPC/beetle/bite-small2.wav', 'bite3': 'NPC/beetle/bite-small3.wav',
 'growl1': 'NPC/gutteral beast/mnstr1.wav', 'growl2': 'NPC/gutteral beast/mnstr3.wav', 'growl3': 'NPC/gutteral beast/mnstr7.wav', 'growl4': 'NPC/gutteral beast/mnstr12.wav',
 'roar1': 'NPC/ogre/ogre1.wav', 'roar2': 'NPC/ogre/ogre3.wav', 'roar3': 'NPC/giant/giant2.wav', 'roar4': 'NPC/giant/giant4.wav',
 'wail1': 'NPC/shade/shade1.wav', 'wail2': 'NPC/shade/shade4.wav', 'wail3': 'NPC/shade/shade12.wav', 'ghost1': 'NPC/shade/shade2.wav',
 'squelch1': 'NPC/slime/slime5.wav', 'squelch2': 'NPC/slime/slime6.wav',
 'ui1': 'interface/interface1.wav', 'ui2': 'interface/interface2.wav', 'ui3': 'interface/interface3.wav',
}
if len(sys.argv) > 2: PICK['step'] = (os.path.join(os.path.abspath(sys.argv[2]), 'boots-leather-step-01.wav'), 0.45)
total = 0
for name, spec in PICK.items():
    f, cap = (spec, 3.0) if isinstance(spec, str) else spec
    a, sr = sf.read(os.path.join(src, f), always_2d=True); a = a.mean(1)
    pk = np.abs(a).max(); idx = np.where(np.abs(a) > pk * 0.012)[0]
    s, e = max(0, idx[0] - int(0.002 * sr)), min(len(a), idx[-1] + int(0.03 * sr), int(cap * sr) + idx[0])
    a = a[s:e].copy(); n = min(len(a), int(0.04 * sr)); a[-n:] *= np.linspace(1, 0, n)
    a *= 0.708 / np.abs(a).max()
    out = os.path.join(dst, name + '.ogg'); sf.write(out, a, sr, format='OGG', subtype='VORBIS')
    total += os.path.getsize(out); print(f'{name:10s} {len(a)/sr:5.2f}s {sr}Hz {os.path.getsize(out)/1024:5.1f}KB')
print('total KB', total // 1024)
