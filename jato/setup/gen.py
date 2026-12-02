import math
SET=[("Top-speed passes","Stiffest and flattest · steady at 50+ mph",(3,5,"1½"),(2,4,"2"),"Speed run tune · 60 wt front / 70 wt rear"),
     ("Launches (0–30 / 0–60)","Rear squats and plants · front stays down",(3,4,"1½"),(2,3,"2½"),"Speed run tune · 60 wt front / 70 wt rear"),
     ("All-round pavement","Balanced · turns in and stays stable",(2,4,"2"),(2,4,"2"),"Track tune")]
def corner(label,tw,arm,pre):
    px,py=40,215; ax2,ay2=262,229; hub=(300,226); tx=[118,146,174]; ty=58
    s=f'<text x="180" y="22" class="h">{label}</text>'
    s+='<rect x="8" y="196" width="40" height="44" rx="6" class="ch"/><text x="28" y="258" class="sm" text-anchor="middle">chassis</text>'
    s+='<path d="M30 196 L96 44 L196 44 L200 70 L104 70 L48 196 Z" class="tw"/>'
    for i,x in enumerate(tx):
        on=(i+1)==tw
        s+=f'<circle cx="{x}" cy="{ty}" r="{8 if on else 5.5}" class="{"hon" if on else "hole"}"/><text x="{x}" y="{ty-14}" class="n{" on" if on else ""}" text-anchor="middle">{i+1}</text>'
    s+='<text x="210" y="62" class="sm">tower</text>'
    s+=f'<circle cx="{hub[0]}" cy="{hub[1]}" r="52" class="tyre"/><circle cx="{hub[0]}" cy="{hub[1]}" r="28" class="rim"/>'
    s+=f'<path d="M{px} {py-9} L{ax2} {ay2-9} L{ax2} {ay2+9} L{px} {py+9} Z" class="arm"/><circle cx="{px}" cy="{py}" r="5" class="piv"/>'
    holes=[]
    for i in range(5):
        f=0.40+i*0.12; x=px+(ax2-px)*f; y=py+(ay2-py)*f; holes.append((x,y)); on=(i+1)==arm
        s+=f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{7 if on else 4.5}" class="{"hon" if on else "hole"}"/><text x="{x:.1f}" y="{y+26:.1f}" class="n{" on" if on else ""}" text-anchor="middle">{i+1}</text>'
    s+=f'<text x="{px+40}" y="{py+48}" class="sm">arm (1 inner → 5 outer)</text>'
    x1,y1=tx[tw-1],ty; x2,y2=holes[arm-1]; dx,dy=x2-x1,y2-y1; L=math.hypot(dx,dy); ux,uy=dx/L,dy/L; nx,ny=-uy,ux
    P=lambda t,o=0:(x1+ux*t+nx*o,y1+uy*t+ny*o)
    a=P(6);b=P(L*0.55);d=P(L-6)
    s+=f'<line x1="{a[0]:.1f}" y1="{a[1]:.1f}" x2="{b[0]:.1f}" y2="{b[1]:.1f}" class="body"/>'
    s+=f'<line x1="{b[0]:.1f}" y1="{b[1]:.1f}" x2="{d[0]:.1f}" y2="{d[1]:.1f}" class="shaft"/>'
    c1,c2=P(L*0.30,-11),P(L*0.30,11); s+=f'<line x1="{c1[0]:.1f}" y1="{c1[1]:.1f}" x2="{c2[0]:.1f}" y2="{c2[1]:.1f}" class="collar"/>'
    pts=[];n=12;t0,t1=L*0.31,L*0.9
    for k in range(n+1):
        t=t0+(t1-t0)*k/n; o=(10 if k%2 else -10) if 0<k<n else 0; pts.append(P(t,o))
    s+=f'<polyline points="{" ".join(f"{x:.1f},{y:.1f}" for x,y in pts)}" class="spring"/>'
    e1,e2=P(L*0.9,-10),P(L*0.9,10); s+=f'<line x1="{e1[0]:.1f}" y1="{e1[1]:.1f}" x2="{e2[0]:.1f}" y2="{e2[1]:.1f}" class="cup"/>'
    cx,cy=c1
    s+=f'<line x1="{cx:.1f}" y1="{cy:.1f}" x2="{cx-58:.1f}" y2="{cy+6:.1f}" class="lead"/><text x="{cx-62:.1f}" y="{cy+2:.1f}" class="pre" text-anchor="end">{pre} turns</text><text x="{cx-62:.1f}" y="{cy+17:.1f}" class="sm" text-anchor="end">preload</text>'
    s+=f'<text x="180" y="300" class="sum" text-anchor="middle">Tower {tw} · Arm {arm} · {pre} turns · both sides</text>'
    return s
W=780;rows=''
for i,(name,feel,F,R,tune) in enumerate(SET):
    y=i*400
    rows+=f'<g transform="translate(0,{y})"><rect x="0.5" y="0.5" width="{W-1}" height="384" rx="18" class="card"/><text x="24" y="40" class="t">{name}</text><text x="24" y="62" class="sub">{feel}</text><text x="{W-24}" y="40" class="tune" text-anchor="end">{tune}</text>'
    rows+=f'<g transform="translate(20,72)">{corner("FRONT",*F)}</g><g transform="translate(400,72)">{corner("REAR",*R)}</g></g>'
foot=["Front view of one corner; left and right sides match. Hole 1 is closest to the centre of the truck.","Preload = turns down from where the collar just touches the spring. It sets ride height, not stiffness.","Starting points, not Traxxas figures. Check the shock doesn't bind at arm hole 5, and set the arms just below level."]
H=3*400+80
svg=f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}"><style>
.card{{fill:#111927;stroke:rgba(148,178,220,.18)}} .t{{font:700 24px Rajdhani,sans-serif;fill:#F3F6FC}} .sub{{font:500 13px Inter,sans-serif;fill:#8C9AB3}}
.tune{{font:600 12.5px Inter,sans-serif;fill:#5fd3ff}} .h{{font:700 14px Inter,sans-serif;fill:#c9d4e4;letter-spacing:.14em;text-anchor:middle}}
.ch{{fill:#1b2536;stroke:#3a4a63}} .tw{{fill:#1c2430;stroke:#4a5870;stroke-width:1.5}} .arm{{fill:#202a3a;stroke:#4a5870;stroke-width:1.5}} .piv{{fill:#8C9AB3}}
.hole{{fill:#080D16;stroke:#5a6a84;stroke-width:1.5}} .hon{{fill:#00B8FF;stroke:#bfefff;stroke-width:2}}
.n{{font:600 11px JetBrains Mono,monospace;fill:#6b7a93}} .n.on{{fill:#5fd3ff;font-weight:700;font-size:13px}}
.tyre{{fill:#0b0f16;stroke:#2a3342;stroke-width:13;stroke-dasharray:6 5}} .rim{{fill:#e9edf2;opacity:.9}}
.body{{stroke:#ff6a1a;stroke-width:13;stroke-linecap:round}} .shaft{{stroke:#d7dde6;stroke-width:4}} .spring{{fill:none;stroke:#e9edf2;stroke-width:2.4;stroke-linejoin:round}}
.collar,.cup{{stroke:#ffb020;stroke-width:5;stroke-linecap:round}} .lead{{stroke:#ffb020;stroke-width:1}}
.pre{{font:700 15px JetBrains Mono,monospace;fill:#ffb020}} .sm{{font:500 11px Inter,sans-serif;fill:#8C9AB3}} .sum{{font:700 13.5px Inter,sans-serif;fill:#F3F6FC}} .foot{{font:500 12px Inter,sans-serif;fill:#8C9AB3}}
</style><rect width="{W}" height="{H}" fill="#080D16"/>{rows}{"".join(f'<text x="20" y="{1222+i*19}" class="foot">{t}</text>' for i,t in enumerate(foot))}</svg>'''
open('pavement-shocks.svg','w').write(svg)
open('pavement-shocks.html','w').write('<!doctype html><html><head><meta charset=utf-8><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@500;600;700&family=Rajdhani:wght@700&family=JetBrains+Mono:wght@600;700&display=swap"><style>body{margin:0;background:#080D16}</style></head><body>'+svg+'</body></html>')
