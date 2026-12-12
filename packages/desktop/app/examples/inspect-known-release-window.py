"""Summarize already captured synthetic CI frames; no new window interaction."""
import base64
from collections import defaultdict
from io import BytesIO
import json
from math import ceil
from pathlib import Path
import sys
from PIL import Image, ImageDraw

def dark_ratio(image, box):
    w, h = image.size
    crop = image.crop(tuple(round(a * dim) for a, dim in zip(box, (w,h,w,h))))
    return sum(crop.convert("L").histogram()[:8]) / (crop.width * crop.height)

base=Path(sys.argv[1])
output=Path("window-evidence")
output.mkdir(exist_ok=True)
groups=defaultdict(list)
for path in sorted(base.rglob("native-frame-timing.json")):
    folder=path.parent
    order=folder.parent.name.rsplit("known-release-",1)[-1]
    version=folder.name
    rows=json.loads(path.read_text(encoding="utf-8-sig"))
    phase_rows=defaultdict(list)
    for row in rows:
        phase_rows[row["phase"]].append(row)
    flagged=[]
    examples=[]
    for phase, samples in sorted(phase_rows.items()):
        if not (phase.endswith("01-maximize") or phase.endswith("04-restore-windowed")):
            continue
        zero=samples[0]["at"]-samples[0]["elapsed"]
        maximize=phase.endswith("01-maximize")
        screen_sheet=Image.open(folder/(phase+".jpg")).convert("RGB")
        crop_sheet=Image.open(folder/(phase+"-caption.png")).convert("RGB")
        width=screen_sheet.width//4
        cell=screen_sheet.height//ceil(len(samples)/4)
        height=cell-16
        phase_cases=[]
        for i,sample in enumerate(samples):
            lo,hi=sample["grabStart"]-zero,sample["grabEnd"]-zero
            if (hi < 0 or lo > 500 or not sample["valid"] or sample["iconic"]
                    or sample["maximized"] != maximize):
                continue
            x,y=i%4*width,i//4*cell
            frame=screen_sheet.crop((x,y,x+width,y+height))
            cx,cy=i%4*190,i//4*70
            caption=crop_sheet.crop((cx,cy,cx+190,cy+54))
            is_black=dark_ratio(frame,(.76,.12,.94,.61))>.88 and dark_ratio(frame,(.14,.80,.65,.91))>.88
            interior=dark_ratio(frame,(.07,.14,.60,.59))
            edge=is_black and interior<.55
            if edge:
                flagged.append((phase,lo,hi))
            if phase.startswith("movies-home") and maximize:
                phase_cases.append((not edge,abs(220-lo),(phase,lo,hi,frame,caption)))
        if phase_cases:
            examples.append(min(phase_cases,key=lambda x:x[:2]))
    if not examples:
        raise RuntimeError(f"No valid Movies Home visual case: {folder}")
    _,_,example=min(examples,key=lambda x:x[:2])
    groups[order].append((version,example))
    flags_by_phase=set(x[0] for x in flagged)
    counts={mode:sum(p.startswith("movies-home") and p.endswith(mode) for p in flags_by_phase)
            for mode in ("01-maximize","04-restore-windowed")}
    print("TSUGI_WINDOW_FLAGS",json.dumps({"order":order,"version":version,"counts":counts,"frames":flagged}))
    print("TSUGI_WINDOW_SOURCE",order,version,(folder/"baseline-build-info.json").read_text(encoding="utf-8-sig").replace("\n"," "))
if len(groups)!=2 or any(len(group)!=4 for group in groups.values()):
    raise RuntimeError(f"Expected both orders of four exact case captures: {list(groups)}")
for order, examples in sorted(groups.items()):
    panel=Image.new("RGB",(640,548),"#16191d")
    draw=ImageDraw.Draw(panel)
    for i,(version,(phase,lo,hi,frame,caption)) in enumerate(sorted(examples,key=lambda p:p[0])):
        x,y=(i%2)*320,(i//2)*274
        draw.text((x+5,y+5),version+" "+phase.replace("movies-home-","")+" "+str(lo)+"–"+str(hi)+" ms",fill="#ffffff")
        panel.paste(frame,(x,y+26))
        panel.paste(caption,(x+124,y+212))
        draw.text((x+6,y+231),"Top-right crop →",fill="#dbdcdd")
    byte_file=BytesIO()
    panel.save(byte_file,format="JPEG",quality=75,optimize=True)
    data=byte_file.getvalue()
    (output/(order+".jpg")).write_bytes(data)
    encoded=base64.b64encode(data).decode("ascii")
    for start in range(0,len(encoded),3500):
        print(f"TSUGI_WINDOW_PROOF {order} {start:06d} {encoded[start:start+3500]}")
