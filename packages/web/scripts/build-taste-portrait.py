"""Bake the TSUGI particle portrait from MediaPipe's Apache-2.0 canonical face OBJ.

Run from packages/web: python scripts/build-taste-portrait.py canonical_face_model.obj
See public/licenses/mediapipe-face.txt for the pinned upstream and license.
"""
import base64
import json
import math
from pathlib import Path
import random
import struct
import sys

source = Path(sys.argv[1]).read_text().splitlines()
vertices = [tuple(map(float, s.split()[1:])) for s in source if s.startswith('v ')]
faces = [tuple(int(h.split('/')[0])-1 for h in s.split()[1:]) for s in source if s.startswith('f ')]
outline = [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,
           148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109]
random.seed(924)
points = []

def mix(a, b, t):
    return a+(b-a)*t

def gaussian(x, y, rx, ry):
    return math.exp(-((x/rx)**2+(y/ry)**2))

def add(x, y, z, intensity):
    points.append((x*.113, (y+2.4)*.121, (z-1.2)*.105, min(1,max(.02,intensity))))

# Lift the mouth corners without changing the jaw or opening the lips.
vertices = [
    (x, y + .75 * gaussian(abs(x)-2.46, y+4.34, 1.15, 1.06), z)
    for x, y, z in vertices
]

weights = []
for face in faces:
    a,b,c = (vertices[i] for i in face)
    ab, ac = ([q[i]-a[i] for i in range(3)] for q in (b,c))
    normal = [ab[(i+1)%3]*ac[(i+2)%3]-ab[(i+2)%3]*ac[(i+1)%3] for i in range(3)]
    weights.append(math.hypot(*normal))
for face in random.choices(faces,weights,k=3450):
    a,b,c = (vertices[i] for i in face)
    u=math.sqrt(random.random())
    v=random.random()
    x,y,z = [a[i]*(1-u)+b[i]*u*(1-v)+c[i]*u*v for i in range(3)]
    # The geometry already defines nose and lips. Edge lighting and the dim eye sockets
    # keep the portrait legible at sidebar scale without painting a solid skin layer.
    socket = gaussian(abs(x)-3.2,y-2.60,1.58,.85)
    lips = gaussian(x,y+4.68,2.52,.47)
    bridge = gaussian(x,y+.04,1.13,3.6)
    cheeks = gaussian(abs(x)-4.5,y+.2,2.7,2.26)
    intensity = .29 + .23*(x+7.7)/15.4 + .24*bridge + .21*cheeks - .40*socket - .16*lips
    add(x,y,z,intensity+random.uniform(-.075,.095))

def trace(ids, strength):
    for start,end in zip(ids,ids[1:]):
        a,b=vertices[start],vertices[end]
        for j in range(10):
            t=(j+.5)/10
            x,y,z=[mix(a[i],b[i],t) for i in range(3)]
            add(x+random.uniform(-.055,.055),y+random.uniform(-.09,.09),z+.025,strength+random.uniform(-.075,.075))

# Eyelids, brows and the lips read as anatomy, not as two UI lights.
for contour in [[33,160,159,158,133],[362,385,386,387,263]]:
    trace(contour,.60)
for contour in [[33,144,145,153,154,133],[362,380,374,373,263]]:
    trace(contour,.32)
for contour in [[70,63,105,66,107],[336,296,334,293,300]]:
    trace(contour,.52)
trace([61,78,191,80,81,82,13,312,311,310,415,308,291],.43)

# A swept, closed cranium behind the face rim. Deliberately no portrait hair
# texture: the material is formed by grains, silhouettes and silver highlights.
for _ in range(2350):
    index=random.randrange(len(outline))
    a,b=(vertices[outline[i%len(outline)]] for i in (index,index+1))
    u=random.random(); v=random.random()
    ox,oy,oz=[mix(a[i],b[i],v) for i in range(3)]
    inflate=math.sin(math.pi*u)**.7
    taper=math.cos(u*math.pi/2)
    crown=max(0,(oy-2.6)/5.7)
    x=ox*taper*(1+.14*inflate)-2.15*crown*inflate
    y=(oy+1.6*(max(0,oy)/8.3)**2*inflate)*taper
    y+=3.8*inflate*max(0,oy/8.3)
    y+=.70*inflate
    z=mix(oz,-8.8,u)-.88*inflate
    add(x,y,z,.10+.48*crown+.19*max(0,x/7.7)-.24*u+random.uniform(-.045,.085))

# Tapered neck and shoulder mantle: a single loft, with its bottom fading into the page.
profiles=[(-16,11.8,2.55),(-14.8,11.1,2.8),(-13.0,8.0,2.8),(-11.1,4.0,2.37),(-8.1,3.54,2.36)]
for _ in range(1550):
    y=random.uniform(-16,-8.1)
    column=next(i for i in range(1,len(profiles)) if profiles[i][0]>=y)
    a,b=profiles[column-1],profiles[column]
    t=(y-a[0])/(b[0]-a[0])
    angle=random.uniform(0,math.tau)
    x=math.cos(angle)*mix(a[1],b[1],t)
    z=math.sin(angle)*mix(a[2],b[2],t)-1.9
    fade=((y+16)/7.9)**.67
    add(x,y,z,fade*(.22+.15*max(0,z/2)+.18*max(0,x/12)+random.uniform(-.07,.15)))

# Small, higher-density iris clusters set back inside the eye sockets.
for side in [-1,1]:
    for _ in range(75):
        angle=random.uniform(0,math.tau)
        r=random.random()**.5
        add(side*3.1+math.cos(angle)*r*.38,2.61+math.sin(angle)*r*.29,3.87+r*.13,.09+r*.26)
    add(side*3.1+.13,2.71,4.0,.82)

dest=Path(__file__).resolve().parents[1]/'src/components/shell'
packed=b''.join(struct.pack('<hhhB',round(x*10000),round(y*10000),round(z*10000),round(intensity*255)) for x,y,z,intensity in points)
(dest/'watch-taste-portrait.json').write_text(json.dumps({'points':base64.b64encode(packed).decode()},separators=(',',':'))+'\n')
# Static LOD uses the same geometry in a fixed three-quarter pose, not a different symbol.
rng=random.Random(741)
still=[[],[],[]]
for x,y,z,energy in points:
    x,y,z=x*.98+z*.18,y,z*.98-x*.18
    projected=7.3/(7.3-z)
    if rng.random()>.26 or energy<.19:continue
    index=0 if energy>.52 else (1 if energy>.32 else 2)
    px=round((80+x*39*projected)*2)/2
    py=round((87-y*39*projected)*2)/2
    still[index].append(f'M{px:g} {py:g}h.04')
(dest/'watch-taste-portrait-still.json').write_text(json.dumps([''.join(path) for path in still],separators=(',',':'))+'\n')
