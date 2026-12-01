/* ---------- RUN LAB ----------
   Upload a run log (.xlsx/.xls/.csv), auto-map its columns, chart it (speed, temp, voltage as small multiples with a shared crosshair),
   score it, let the owner pick the setup used, compare expected vs actual speed, predict other gearing from the real result,
   and get Claude's feedback (offline rules fallback). Runs are kept in localStorage 'jato-runs-v1'. */
(function(){
const RK='jato-runs-v1',MAXPTS=1500,MAXRUNS=20;
const C1='#1BA8E8',C2='#D9820A'; /* validated pair (dark surface): this run / compared run */
const TIRES=[['stock','Response Pro S1 (stock, 9074-WHT)'],['sledge-belt','Sledgehammer belted (9071-GRAY)'],['sledge','Sledgehammer (9073)'],['badlands','Badlands MX (1/8 buggy)'],['other','Other tyres']];
const SURF=['Asphalt','Concrete','Packed dirt','Loose dirt','Grass','Gravel','Mixed'];
const FIELDS=[['t','Time'],['spd','Speed'],['tmp','Motor / ESC temp'],['v','Battery voltage'],['rpm','RPM'],['amp','Current (A)'],['dist','Distance']];
const PATS={t:/^(t|time|sec|secs|seconds|elapsed|timestamp|clock|date ?time)\b|time|elapsed/i,spd:/speed|mph|km\/?h|kph|velocity|gps ?spd/i,tmp:/temp|°|deg ?f|deg ?c/i,
  v:/volt|batt|pack ?v|^v$|\(v\)|vbat|cell/i,rpm:/rpm|erpm/i,amp:/\bamps?\b|ampere|current|\(a\)|^a$/i,dist:/dist|odo|\bmiles?\b|\bfeet\b|\b(meters|metres)\b/i};
let runs=[];try{runs=JSON.parse(localStorage.getItem(RK)||'[]');}catch(e){runs=[];}
let cur=null,cmp=null,pend=null,hoverT=null,ctl=null;
const W={pin:14,sp:50,cells:4};
function persist(){for(;;){try{localStorage.setItem(RK,JSON.stringify(runs.slice(0,MAXRUNS)));return;}catch(e){if(runs.length<=1)return;runs.pop();}}}
const r1=(x,d=1)=>x==null||!isFinite(x)?'–':(+x).toFixed(d);
const fmtT=s=>{s=Math.max(0,Math.round(s));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');};

/* ---------- parsing ---------- */
function parseCSV(txt){const first=txt.split(/\r?\n/).find(l=>l.trim())||'';const d=[',',';','\t'].map(c=>[c,first.split(c).length]).sort((a,b)=>b[1]-a[1])[0][0];
  const rows=[];let row=[],f='',q=false;
  for(let i=0;i<txt.length;i++){const c=txt[i];
    if(q){if(c==='"'){if(txt[i+1]==='"'){f+='"';i++;}else q=false;}else f+=c;}
    else if(c==='"')q=true;else if(c==='('){const e=txt.indexOf(')',i);if(e>i&&!txt.slice(i,e).includes('\n')){f+=txt.slice(i,e+1);i=e;}else f+=c;}else if(c===d){row.push(f);f='';}else if(c==='\n'||c==='\r'){if(c==='\r'&&txt[i+1]==='\n')i++;row.push(f);rows.push(row);row=[];f='';}else f+=c;}
  if(f||row.length){row.push(f);rows.push(row);}return rows.filter(r=>r.some(x=>String(x).trim()!==''));}
function loadXLSX(){if(window.XLSX)return Promise.resolve(window.XLSX);return new Promise((ok,no)=>{const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
  s.onload=()=>ok(window.XLSX);s.onerror=()=>no(new Error('Could not load the Excel reader. Save the sheet as CSV and try again.'));document.head.appendChild(s);});}
async function readFile(file){const name=file.name||'run';
  if(/\.(xlsx|xlsm|xls|ods)$/i.test(name)){const X=await loadXLSX();const wb=X.read(await file.arrayBuffer(),{type:'array'});
    let best=null;wb.SheetNames.forEach(n=>{const rows=X.utils.sheet_to_json(wb.Sheets[n],{header:1,raw:true,blankrows:false});if(!best||rows.length>best.length)best=rows;});return best||[];}
  return parseCSV(await file.text());}
const num=x=>{if(typeof x==='number')return x;if(x==null)return NaN;const s=String(x).trim().replace(/[^\d.:\-eE+]/g,'');if(s.includes(':')){const p=s.split(':').map(Number);return p.reduce((a,b)=>a*60+b,0);}return s===''?NaN:+s;};
function tableFrom(rows){/* header row = first row with mostly text followed by a mostly-numeric row */
  let h=0;for(let i=0;i<Math.min(rows.length-1,15);i++){const r=rows[i],n=rows[i+1];const txt=r.filter(x=>x!=null&&String(x).trim()&&isNaN(num(x))).length;const nn=n.filter(x=>isFinite(num(x))).length;if(txt>=2&&nn>=2){h=i;break;}}
  const head=rows[h].map((x,i)=>String(x==null||x===''?'Column '+(i+1):x).trim());const body=rows.slice(h+1).filter(r=>r.some(x=>isFinite(num(x))));return {head,body};}
function guessMap(head,body){const used=new Set(),m={};
  const pref=(re,un)=>{const i=head.findIndex(h=>re.test(h)&&un.test(h));if(i>=0){m[re===PATS.spd?'spd':'tmp']=i;used.add(i);}};
  pref(PATS.spd,/mph/i);pref(PATS.tmp,/fahrenheit|°f|\(f\)|deg ?f/i);
  ['rpm','amp','spd','tmp','v','dist','t'].forEach(k=>{if(m[k]!==undefined)return;const i=head.findIndex((h,j)=>!used.has(j)&&PATS[k].test(h)&&body.slice(0,50).some(r=>isFinite(num(r[j]))));if(i>=0){m[k]=i;used.add(i);}else m[k]=-1;});
  const hs=i=>i>=0?head[i]:'';
  m.spdU=/mph/i.test(hs(m.spd))?'mph':/km|kph/i.test(hs(m.spd))?'kmh':/m\/s/i.test(hs(m.spd))?'ms':'mph';
  m.tmpU=/(°|deg|\()\s*c\b|cel[sc]ius/i.test(hs(m.tmp))?'C':'F';
  m.tU=/\bms\b|millis/i.test(hs(m.t))?'ms':'s';m.hz=10;return m;}
function build(head,body,m,name){const col=k=>m[k]>=0?body.map(r=>num(r[m[k]])):null;
  let t=col('t');const N=body.length;
  if(t){if(m.tU==='ms')t=t.map(x=>x/1000);if(t.every(x=>!isFinite(x)||x<1)&&t.some(x=>x>0))t=t.map(x=>x*86400);/* excel time-of-day */
    if(t.some(x=>x>1e9))t=t.map(x=>x>1e12?x/1000:x);/* unix timestamps */
    const t0=t.find(isFinite);t=t.map(x=>x-t0);}
  else t=Array.from({length:N},(_,i)=>i/(m.hz||10));
  let spd=col('spd');if(spd){if(m.spdU==='kmh')spd=spd.map(x=>x*0.621371);if(m.spdU==='ms')spd=spd.map(x=>x*2.23694);}
  let tmp=col('tmp');if(tmp&&m.tmpU==='C')tmp=tmp.map(x=>x*9/5+32);
  /* dropouts: a sensor that reads exactly 0 V or 0 °F has disconnected, not measured */
  let v=col('v');if(v)v=v.map(x=>x>0.5?x:NaN);if(tmp)tmp=tmp.map(x=>x>1?x:NaN);
  /* glitches: speed a Jato can't reach, or a jump faster than any launch (over 60 mph per second); repeats of a glitch value count too */
  let glitch=0;if(spd){let bad=null;for(let i=0;i<spd.length;i++){const x=spd[i],p=i?spd[i-1]:x,dt=i?Math.max(0.05,t[i]-t[i-1]):1;
    if(x===bad||x>110||(i&&isFinite(p)&&x-p>60*dt&&x>20)){bad=x;spd[i]=NaN;if(v)v[i]=NaN;if(tmp)tmp[i]=NaN;glitch++;}else bad=null;}}
  /* logger stopped: trim the tail where every channel is 0 or missing */
  let end=N;const dead=i=>[spd,tmp,v].every(a=>!a||!isFinite(a[i])||a[i]===0);while(end>1&&dead(end-1))end--;
  const cut=a=>a?a.slice(0,end):a;
  const run={glitch,trimmed:N-end,id:'r'+Date.now().toString(36),name:name.replace(/\.[^.]+$/,'').slice(0,40)||'Run',date:new Date().toISOString(),src:'file',
    t:cut(t),spd:cut(spd),tmp:cut(tmp),v:cut(v),rpm:cut(col('rpm')),amp:cut(col('amp')),dist:cut(col('dist')),setup:defSetup()};
  return clean(run);}
function clean(run){const K=['t','spd','tmp','v','rpm','amp','dist'];const keep=run.t.map((x,i)=>isFinite(x));
  K.forEach(k=>{if(run[k])run[k]=run[k].filter((_,i)=>keep[i]);});
  /* sort by time */const idx=run.t.map((x,i)=>i).sort((a,b)=>run.t[a]-run.t[b]);K.forEach(k=>{if(run[k])run[k]=idx.map(i=>run[k][i]);});
  K.forEach(k=>{if(run[k]&&!run[k].some(isFinite))run[k]=null;});
  return down(run);}
function down(run){const N=run.t.length;if(N<=MAXPTS)return run;const step=N/MAXPTS,K=['t','spd','tmp','v','rpm','amp','dist'],pick=[];
  for(let b=0;b<MAXPTS;b++){const a=Math.floor(b*step),z=Math.min(N,Math.floor((b+1)*step));let j=a;
    if(run.spd){for(let i=a;i<z;i++)if((run.spd[i]||0)>(run.spd[j]||0))j=i;}pick.push(j);} /* keep the fastest point of each bucket so peaks survive */
  K.forEach(k=>{if(run[k])run[k]=pick.map(i=>run[k][i]);});return run;}
function defSetup(){return {tire:'stock',pin:S.gear.pin,sp:S.gear.sp,cells:S.gear.cells,pack:'Traxxas 2889X 5000mAh 4S',preset:(S.tune&&S.tune.preset)||'stock',surface:'Asphalt',air:70,notes:''};}

/* ---------- sample run (clearly labelled) ---------- */
function sampleRun(){const hz=10,T=400,t=[],spd=[],tmp=[],v=[],rpm=[];let s=0,temp=72,rest=16.7;
  const passes=[[20,48],[55,56],[95,58],[140,61],[190,57],[240,59],[290,52],[335,55]];
  for(let i=0;i<=T*hz;i++){const x=i/hz;let target=8+6*Math.sin(x/9);
    if([55,190].some(a=>x>a-5&&x<=a))target=0; /* two standing starts */
    passes.forEach(([a,top])=>{if(x>a&&x<a+9){target=top*Math.min(1,(x-a)/3.2);}});
    s+=(target-s)*(target>s?0.09:0.05);s=Math.max(0,s+(Math.random()-.5)*0.6);if(x>385)s*=0.9;
    const load=Math.max(0,s/60);temp+=(0.0029*load*load*60+0.0004)-(temp-72)*0.00011;rest-=0.0009*(0.25+load);
    t.push(+x.toFixed(1));spd.push(+s.toFixed(2));tmp.push(+(temp+Math.random()*.3).toFixed(1));v.push(+(rest-load*1.15-Math.random()*.05).toFixed(2));rpm.push(Math.round(s*620));}
  return down({id:'r'+Date.now().toString(36),name:'Sample run',date:new Date().toISOString(),src:'sample',t,spd,tmp,v,rpm,amp:null,dist:null,setup:defSetup()});}

/* ---------- stats ---------- */
function stats(r){const t=r.t,N=t.length,o={dur:t[N-1]-t[0]};
  if(r.spd){let top=0,ti=0;r.spd.forEach((x,i)=>{if(x>top){top=x;ti=i;}});o.top=top;o.topT=t[ti];
    let mv=0,mt=0,dist=0;for(let i=1;i<N;i++){const dt=Math.min(5,t[i]-t[i-1]);if(r.spd[i]>3){mv+=r.spd[i]*dt;mt+=dt;}if(isFinite(r.spd[i])&&isFinite(r.spd[i-1]))dist+=(r.spd[i]+r.spd[i-1])/2*dt/3600;}
    o.avg=mt?mv/mt:0;o.moving=mt;o.dist=dist;
    /* best 0-30: each upward crossing of 30 mph, walked back along the continuous rise to where it started; counts only if that start was near a standstill */
    let best=null;for(let i=1;i<N;i++){if(r.spd[i-1]<30&&r.spd[i]>=30){let j=i;while(j>0&&r.spd[j-1]<=r.spd[j]+0.5&&t[i]-t[j-1]<15)j--;if(r.spd[j]<3){const d=t[i]-t[j];if(d>0.3&&(best==null||d<best))best=d;}}}o.z30=best;
    let passes=0,up=false;r.spd.forEach(x=>{if(!up&&x>=top*0.85){passes++;up=true;}else if(up&&x<top*0.6)up=false;});o.passes=top>=25?passes:0;
    const Z=[0,0,0,0];for(let i=1;i<N;i++){const dt=Math.min(5,t[i]-t[i-1]),x=r.spd[i];if(isFinite(x))Z[x<10?0:x<30?1:x<50?2:3]+=dt;}o.zones=Z;}
  if(r.dist&&r.dist.some(isFinite)){const d=r.dist.filter(isFinite);o.distRaw=d[d.length-1]-d[0];}
  if(r.tmp){const T=r.tmp.filter(isFinite);o.tMax=Math.max(...T);o.tStart=T[0];o.tEnd=T[T.length-1];}
  if(r.v){const V=r.v.filter(isFinite);const head=V.slice(0,Math.max(3,Math.round(V.length*.03))).sort((a,b)=>a-b);o.vStart=head[Math.floor(head.length/2)];o.vMin=Math.min(...V);o.vEnd=V[V.length-1];o.sag=o.vStart-o.vMin;
    const c=r.setup.cells||4;o.cellMin=o.vMin/c;o.cellEnd=o.vEnd/c;}
  if(r.rpm){o.rpmMax=Math.max(...r.rpm.filter(isFinite));}
  if(r.amp){o.ampMax=Math.max(...r.amp.filter(isFinite));}
  return o;}
function badges(o){const b=[];if(o.moving!=null&&o.moving<20)return [['warn','Short log','Only '+Math.round(o.moving)+' s of driving']];
  if(o.top>=60)b.push(['ok','60+ club','Topped '+r1(o.top)+' mph']);else if(o.top>=50)b.push(['blue','Fifty up','Broke 50 mph']);
  if(o.z30!=null&&o.z30<2)b.push(['ok','Launch pad','0–30 in '+r1(o.z30,2)+' s']);
  if(o.passes>=5)b.push(['blue','Pass master',o.passes+' full-speed passes']);
  if(o.dur>=600)b.push(['blue','Marathon',fmtT(o.dur)+' on one pack']);
  if(o.tMax!=null&&o.tMax<140)b.push(['ok','Cool runner','Peaked at '+Math.round(o.tMax)+'°F']);
  if(o.tMax>=160)b.push(['bad','Running hot','Hit '+Math.round(o.tMax)+'°F']);
  if(o.cellMin!=null&&o.cellMin>=3.6)b.push(['ok','Iron pack','Held '+r1(o.cellMin,2)+' V/cell']);
  if(o.cellMin!=null&&o.cellMin<3.3)b.push(['warn','Pack dipped','Sagged to '+r1(o.cellMin,2)+' V/cell']);
  if(o.cellEnd!=null&&o.cellEnd<3.5)b.push(['warn','Ran it low','Ended at '+r1(o.cellEnd,2)+' V/cell']);
  return b;}
const heatOf=g=>Math.pow(g.cells/4,1.6)*((50/14)/(g.sp/g.pin));

/* ---------- charts ---------- */
function chart(el,{key,label,unit,color,dec=0,ref}){const w=Math.max(260,el.clientWidth||600),h=w<520?150:180,P={l:40,r:12,t:12,b:24};
  const sets=[[cur,color||C1]];if(cmp&&cmp!==cur&&cmp[key])sets.push([cmp,C2]);
  const vals=sets.flatMap(([r])=>r[key].filter(isFinite));if(!vals.length){el.innerHTML='';return;}
  let lo=Math.min(...vals),hi=Math.max(...vals);if(ref!=null)hi=Math.max(hi,ref);if(key==='spd'||key==='rpm')lo=0;const pad=(hi-lo)*0.08||1;lo=key==='spd'||key==='rpm'?0:lo-pad;hi+=pad;
  const tMax=Math.max(...sets.map(([r])=>r.t[r.t.length-1]));
  const X=x=>P.l+(x/tMax)*(w-P.l-P.r),Y=y=>P.t+(1-(y-lo)/(hi-lo))*(h-P.t-P.b);
  const ticks=nice(lo,hi,4);let g='';
  ticks.forEach(v=>{g+=`<line x1="${P.l}" x2="${w-P.r}" y1="${Y(v)}" y2="${Y(v)}" class="gl"/><text x="${P.l-6}" y="${Y(v)+4}" text-anchor="end" class="ax">${+v.toFixed(dec?1:0)}</text>`;});
  nice(0,tMax,w<520?4:6).forEach(v=>{if(v<=tMax)g+=`<text x="${X(v)}" y="${h-6}" text-anchor="middle" class="ax">${fmtT(v)}</text>`;});
  if(ref!=null)g+=`<line x1="${P.l}" x2="${w-P.r}" y1="${Y(ref)}" y2="${Y(ref)}" class="ref"/><text x="${w-P.r}" y="${Y(ref)-5}" text-anchor="end" class="ax">${esc(String(ref))+unit} limit</text>`;
  sets.slice().reverse().forEach(([r,c])=>{let d='';let gap=true;r[key].forEach((y,i)=>{if(!isFinite(y)){gap=true;return;}d+=(gap?'M':'L')+(gap=false,'')+X(r.t[i]).toFixed(1)+' '+Y(y).toFixed(1);});g+=`<path d="${d}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;});
  if(key==='spd'){const o=stats(cur);const x=X(o.topT),y=Y(o.top);g+=`<circle cx="${x}" cy="${y}" r="5" fill="${C1}" stroke="var(--panel2)" stroke-width="2"/><text x="${Math.min(w-P.r-4,Math.max(P.l+4,x))}" y="${Math.max(12,y-9)}" text-anchor="${x>w-90?'end':x<P.l+60?'start':'middle'}" class="pk">${r1(o.top)} mph</text>`;}
  el.innerHTML=`<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(label)} over the run">${g}<g class="hov"></g></svg><div class="rtip" hidden></div>`;
  el._m={X,Y,tMax,P,w,h,key,unit,dec,sets};}
function nice(lo,hi,n){const span=hi-lo||1,raw=span/n,mag=Math.pow(10,Math.floor(Math.log10(raw))),st=[1,2,2.5,5,10].map(x=>x*mag).find(x=>span/x<=n)||mag*10;
  const out=[];for(let v=Math.ceil(lo/st)*st;v<=hi+1e-9;v+=st)out.push(+v.toFixed(6));return out;}
function nearest(r,t){let a=0,b=r.t.length-1;while(b-a>1){const m=(a+b)>>1;if(r.t[m]<t)a=m;else b=m;}return Math.abs(r.t[a]-t)<Math.abs(r.t[b]-t)?a:b;}
function hover(t){hoverT=t;document.querySelectorAll('.rchart').forEach(el=>{const m=el._m;if(!m)return;const hv=el.querySelector('.hov'),tip=el.querySelector('.rtip');
  if(t==null){hv.innerHTML='';tip.hidden=true;return;}const x=m.X(Math.min(t,m.tMax));let s=`<line x1="${x}" x2="${x}" y1="${m.P.t}" y2="${m.h-m.P.b}" class="xh"/>`,rows='';
  m.sets.forEach(([r,c],k)=>{if(t>r.t[r.t.length-1])return;const i=nearest(r,t),y=r[m.key][i];if(!isFinite(y))return;s+=`<circle cx="${m.X(r.t[i])}" cy="${m.Y(y)}" r="4.5" fill="${c}" stroke="var(--panel2)" stroke-width="2"/>`;
    rows+=`<div><i style="background:${c}"></i>${m.sets.length>1?esc(k?'Compare':'This run')+' ':''}<b>${(+y).toFixed(m.dec)}</b> ${esc(m.unit)}</div>`;});
  hv.innerHTML=s;tip.innerHTML=`<small>${fmtT(t)}</small>${rows}`;tip.hidden=!rows;const left=x/m.w*100;tip.style.left=left+'%';tip.style.transform=left>60?'translate(calc(-100% - 10px),0)':'translate(10px,0)';});}
function wireHover(el){const at=e=>{const m=el._m;if(!m)return;const b=el.getBoundingClientRect(),sx=(e.clientX-b.left)*(m.w/b.width);hover(Math.max(0,Math.min(m.tMax,(sx-m.P.l)/(m.w-m.P.l-m.P.r)*m.tMax)));};
  el.addEventListener('pointermove',at);el.addEventListener('pointerdown',at);el.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse')hover(null);});}

/* ---------- render ---------- */
function opt(list,v){return list.map(([k,l])=>`<option value="${esc(k)}"${String(k)===String(v)?' selected':''}>${esc(l)}</option>`).join('');}
function rlOpen(){if(!cur&&runs.length)cur=runs[0];render();}
function render(){const el=$('#rlBody');if(!el)return;
  $('#rlSaved').innerHTML=runs.length?runs.map(r=>`<button type="button" class="rchip${cur&&cur.id===r.id?' on':''}" data-rid="${r.id}">${esc(r.name)}<small>${new Date(r.date).toLocaleDateString(undefined,{month:'short',day:'numeric'})}${r.src==='sample'?' · sample':''}</small></button>`).join(''):'<p class="fine">No runs yet. Upload a sheet or try the sample.</p>';
  if(pend){el.innerHTML=mapUI();return;}
  if(!cur){el.innerHTML=`<div class="card pad rlempty"><svg class="i"><use href="#i-chart"/></svg><h2>Drop in a run</h2><p class="fine">Export your log as Excel or CSV with a row for each moment of the run. Speed, motor temperature and battery voltage are the most useful columns. Time, RPM, current and distance help too. Column names don't need to be exact: you can fix the matching after upload.</p></div>`;return;}
  const o=stats(cur),su=cur.setup;const others=runs.filter(r=>r.id!==cur.id);
  el.innerHTML=`
  <div class="card pad rlhead2"><div class="h2row" style="margin:0"><h2>${esc(cur.name)} ${cur.src==='sample'?'<span class="tag vi">Sample data</span>':''}</h2>
    <button type="button" class="btn sm" id="rlRename">Rename</button><button type="button" class="btn sm" id="rlDel">Delete</button></div>
    <p class="fine">${new Date(cur.date).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})} · ${cur.t.length} points${cur.glitch?' · ignored '+cur.glitch+' sensor glitch'+(cur.glitch>1?'es':'')+' (impossible speed jumps)':''}${cur.trimmed?' · trimmed '+cur.trimmed+' empty rows at the end':''}${cur.src==='sample'?' · made-up run so you can see how it works':''}</p></div>
  <div class="rtiles">${tile('Top speed',r1(o.top),'mph',o.top!=null?'at '+fmtT(o.topT):'no speed column')}${tile('Avg moving',r1(o.avg),'mph','while above 3 mph')}${tile('Run time',fmtT(o.dur),'',o.moving!=null?fmtT(o.moving)+' moving':'')}
    ${tile('Distance',o.distRaw!=null?r1(o.distRaw,2):r1(o.dist,2),o.distRaw!=null?'':'mi',o.distRaw!=null?'from your distance column':'worked out from speed')}${tile('Max temp',o.tMax!=null?Math.round(o.tMax):'–','°F',o.tMax!=null?(o.tMax>=160?'too hot: let it cool':o.tMax>=150?'getting warm':'healthy'):'no temp column',o.tMax>=160?'bad':o.tMax>=150?'warn':'')}
    ${tile('Voltage sag',r1(o.sag,2),'V',o.cellMin!=null?'low point '+r1(o.cellMin,2)+' V/cell':'no voltage column',o.cellMin<3.3?'warn':'')}${tile('Best 0–30',o.z30!=null?r1(o.z30,2):'–','s',o.z30!=null?'from a standstill':'no clean launch found')}</div>
  ${badges(o).length?`<div class="rbadges">${badges(o).map(([c,n,d])=>`<div class="rbadge ${c}"><b>${esc(n)}</b><small>${esc(d)}</small></div>`).join('')}</div>`:''}
  <div class="rgrid">
   <div class="rcol">
    <div class="card pad"><div class="h2row"><h2>The run</h2><small>tap or hover any chart</small>
      ${others.length?`<label class="rcmp">Compare with <select id="rlCmp"><option value="">None</option>${others.map(r=>`<option value="${r.id}"${cmp&&cmp.id===r.id?' selected':''}>${esc(r.name)}</option>`).join('')}</select></label>`:''}</div>
      ${cmp?`<div class="rlegend"><span><i style="background:${C1}"></i>${esc(cur.name)}</span><span><i style="background:${C2};border-radius:0"></i>${esc(cmp.name)}</span></div>`:''}
      ${cur.spd?'<h3 class="rh">Speed <small>mph</small></h3><div class="rchart" data-k="spd"></div>':''}
      ${cur.tmp?'<h3 class="rh">Motor temperature <small>°F</small></h3><div class="rchart" data-k="tmp"></div>':''}
      ${cur.v?'<h3 class="rh">Battery voltage <small>V</small></h3><div class="rchart" data-k="v"></div>':''}
      ${cur.rpm?'<h3 class="rh">RPM</h3><div class="rchart" data-k="rpm"></div>':''}
      ${cur.amp?'<h3 class="rh">Current <small>A</small></h3><div class="rchart" data-k="amp"></div>':''}
      ${o.zones?zoneBar(o.zones):''}
      <details class="rtable"><summary>Show the numbers as a table</summary>${dataTable()}</details></div>
   </div>
   <div class="rcol">
    <div class="card pad rsetup"><div class="h2row"><h2>Setup for this run</h2><small>changes update everything live</small></div>
      <div class="rform">
       <label class="wide">Tyres<select data-su="tire">${opt(TIRES,su.tire)}</select></label>
       <label>Pinion<select data-su="pin">${opt([11,12,13,14,15,16,17,18,19,20].map(x=>[x,x+'T'+(x===14?' (stock)':'')]),su.pin)}</select></label>
       <label>Spur<select data-su="sp">${opt([[50,'50T (stock)'],[54,'54T']],su.sp)}</select></label>
       <label>Battery<select data-su="cells">${opt([[2,'2S'],[3,'3S'],[4,'4S']],su.cells)}</select></label>
       <label>Pack<input data-su="pack" value="${esc(su.pack||'')}" placeholder="e.g. 2889X 5000mAh"></label>
       <label>Tune<select data-su="preset">${opt(Object.entries(TPRE).map(([k,v])=>[k,v[0]]).concat([['custom','My own tune']]),su.preset)}</select></label>
       <label>Surface<select data-su="surface">${opt(SURF.map(x=>[x,x]),su.surface)}</select></label>
       <label>Air temp °F<input data-su="air" type="number" inputmode="numeric" value="${esc(String(su.air??''))}"></label>
       <label class="wide">Notes<textarea data-su="notes" rows="2" placeholder="Wind, track, anything odd…">${esc(su.notes||'')}</textarea></label>
      </div></div>
    <div class="card pad" id="rlExp"></div>
    <div class="card pad" id="rlWhat"></div>
    <div class="card pad rfb"><div class="h2row"><h2>Feedback</h2><small id="rlMode"></small><button type="button" class="btn sm ai" id="rlAsk">Get feedback</button></div><div id="rlFb" aria-live="polite"></div></div>
   </div>
  </div>`;
  el.querySelectorAll('.rchart').forEach(c=>{const k=c.dataset.k;chart(c,{key:k,label:{spd:'Speed',tmp:'Motor temperature',v:'Battery voltage',rpm:'RPM',amp:'Current'}[k],unit:{spd:'mph',tmp:'°F',v:'V',rpm:'rpm',amp:'A'}[k],dec:k==='v'?2:k==='spd'?1:0,ref:k==='tmp'?160:null});wireHover(c);});
  if(hoverT!=null)hover(hoverT);
  live();fbShow();}
function tile(l,v,u,s,c){if(v==='–')u='';return `<div class="rtile ${c||''}"><small>${esc(l)}</small><b>${esc(String(v))}<em>${esc(u)}</em></b><span>${esc(s||'')}</span></div>`;}
function zoneBar(Z){const tot=Z.reduce((a,b)=>a+b,0)||1,cols=['#7FD0F2','#3DB6EA','#1A8FC7','#0D6A99'],names=['Under 10','10–30','30–50','50+'];
  return `<h3 class="rh">Time at speed <small>mph</small></h3><div class="rzone" role="img" aria-label="${names.map((n,i)=>n+' mph '+Math.round(Z[i]/tot*100)+'%').join(', ')}">${Z.map((z,i)=>z/tot>0.004?`<i style="flex:${z};background:${cols[i]}" title="${names[i]} mph: ${fmtT(z)}"></i>`:'').join('')}</div>
  <div class="rzl">${Z.map((z,i)=>`<span><i style="background:${cols[i]}"></i>${names[i]} <b>${Math.round(z/tot*100)}%</b></span>`).join('')}</div>`;}
function dataTable(){const K=[['t','Time'],['spd','Speed (mph)'],['tmp','Temp (°F)'],['v','Voltage'],['rpm','RPM'],['amp','Amps']].filter(([k])=>cur[k]);
  const N=cur.t.length,step=Math.max(1,Math.ceil(N/60));let h='<div class="tqiwrap"><table class="tqit"><thead><tr>'+K.map(([,l])=>'<th>'+l+'</th>').join('')+'</tr></thead><tbody>';
  for(let i=0;i<N;i+=step)h+='<tr>'+K.map(([k])=>'<td>'+(k==='t'?fmtT(cur.t[i]):r1(cur[k][i],k==='v'?2:k==='rpm'||k==='amp'?0:1))+'</td>').join('')+'</tr>';return h+'</tbody></table></div>';}

/* expected vs actual + what-if: re-rendered on every setup change */
function live(){const o=stats(cur),su=cur.setup,g={pin:+su.pin,sp:+su.sp,cells:+su.cells};const model=mph(g);const ex=$('#rlExp'),wh=$('#rlWhat');if(!ex)return;
  if(o.top==null){ex.innerHTML='<div class="h2row"><h2>Expected vs actual</h2></div><p class="fine">Add a speed column to compare against the estimate.</p>';wh.innerHTML='';return;}
  if(o.moving!=null&&o.moving<20){ex.innerHTML=`<div class="h2row"><h2>Expected vs actual</h2><small>${g.pin}T/${g.sp}T on ${g.cells}S</small></div><p class="fine">This log only has about ${Math.max(1,Math.round(o.moving))} s of driving, so comparing it to the ${r1(model)} mph estimate wouldn't be fair. Log a few full-throttle passes and this will show how close you get.</p>`;
    wh.innerHTML=`<div class="h2row"><h2>What if…</h2><small>needs a longer run</small></div><p class="fine">Predictions use your real top speed, so they need a run with some full-throttle passes. Until then, the Tune screen gives estimates for any gearing.</p>`;return;}
  const k=o.top/model,pct=Math.round(k*100);
  ex.innerHTML=`<div class="h2row"><h2>Expected vs actual</h2><small>${g.pin}T/${g.sp}T on ${g.cells}S</small></div>
    <div class="rvs"><div><small>Estimate</small><b>${r1(model)}</b><span>mph</span></div><div><small>You hit</small><b style="color:var(--blue2)">${r1(o.top)}</b><span>mph</span></div><div><small>Efficiency</small><b>${pct}%</b><span>of estimate</span></div></div>
    <div class="rmeter"><i style="width:${Math.min(100,pct)}%"></i></div>
    <p class="fine">${pct>=95?'Right on the estimate: gearing, tyres and pack are all pulling their weight.':pct>=85?'Close to the estimate. Wind, a short run-up or tyre ballooning usually explain the gap.':pct>=70?'Well under the estimate. Check the run-up length, the pack charge, and that the ESC is set to full throttle with no Training mode.':'Far below the estimate. Either this run never went full throttle, or the speed column is in different units: check the column matching.'} The estimate is scaled from Traxxas's "60+ mph on 4S" claim at 14T/50T.</p>`;
  Object.assign(W,W._for===cur.id?{}:{pin:g.pin,sp:g.sp,cells:g.cells,_for:cur.id});
  const pred=mph(W)*k,air=isFinite(+su.air)?+su.air:70,hr=heatOf(W)/heatOf(g),tPred=o.tMax!=null?air+(o.tMax-air)*hr:null;
  wh.innerHTML=`<div class="h2row"><h2>What if…</h2><small>predicted from your real run</small></div>
    <div class="rwhat">${step('pin','Pinion',W.pin+'T')}${step('sp','Spur',W.sp+'T')}${step('cells','Battery',W.cells+'S')}</div>
    <div class="rvs"><div><small>Predicted top</small><b style="color:var(--blue2)">${r1(pred)}</b><span>mph (${pred>=o.top?'+':''}${r1(pred-o.top)})</span></div>
      <div><small>Predicted max temp</small><b style="color:${tPred>=160?'var(--bad)':tPred>=150?'var(--warn)':'var(--ink)'}">${tPred!=null?Math.round(tPred):'–'}</b><span>°F</span></div></div>
    <p class="fine">${tPred>=160?'<b style="color:var(--bad)">Too hot.</b> Above 160°F the motor and ESC wear fast and the ESC may cut out. Gear down or run shorter.':tPred>=150?'Warm: check the motor after every couple of passes.':'Should run cool enough.'} Prediction = estimate for this gearing × your ${pct}% efficiency. Temp scales the rise above air temperature by the gearing's load.${W.sp===54?'':' A 54T spur needs part 3956X.'}${W.pin>=18?' 18T and up: use hardened-steel pinions (5644/5646).':''}</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn sm pri" id="rlUse">Use this gearing in Tune</button><button type="button" class="btn sm" id="rlReset">Back to this run's setup</button></div>`;}
function step(k,l,v){return `<div class="step"><span>${l}</span><button type="button" data-w="${k}" data-d="-1" aria-label="Less ${l}">−</button><b>${v}</b><button type="button" data-w="${k}" data-d="1" aria-label="More ${l}">+</button></div>`;}

/* ---------- feedback ---------- */
function brief(){const o=stats(cur),su=cur.setup;const N=cur.t.length,st=Math.max(1,Math.ceil(N/80)),series=[];
  for(let i=0;i<N;i+=st)series.push([+cur.t[i].toFixed(1),cur.spd?+(+cur.spd[i]).toFixed(1):null,cur.tmp?Math.round(cur.tmp[i]):null,cur.v?+(+cur.v[i]).toFixed(2):null]);
  const g={pin:+su.pin,sp:+su.sp,cells:+su.cells};
  return JSON.stringify({setup:{tyres:(TIRES.find(t=>t[0]===su.tire)||[])[1],pinion:g.pin,spur:g.sp,battery:g.cells+'S '+(su.pack||''),tune:su.preset==='custom'?'owner custom':TPRE[su.preset]&&TPRE[su.preset][0],surface:su.surface,air_temp_f:su.air,notes:su.notes},
    estimate_mph:+mph(g).toFixed(1),stats:{top_mph:o.top&&+o.top.toFixed(1),avg_moving_mph:o.avg&&+o.avg.toFixed(1),duration_s:Math.round(o.dur),distance_mi:o.dist&&+o.dist.toFixed(2),best_0_30_s:o.z30&&+o.z30.toFixed(2),full_speed_passes:o.passes,
    max_temp_f:o.tMax&&Math.round(o.tMax),start_temp_f:o.tStart&&Math.round(o.tStart),v_start:o.vStart,v_min:o.vMin,v_end:o.vEnd,cell_min:o.cellMin&&+o.cellMin.toFixed(2),cell_end:o.cellEnd&&+o.cellEnd.toFixed(2),max_rpm:o.rpmMax,max_amps:o.ampMax,
    time_in_zones_s:o.zones&&{'<10':Math.round(o.zones[0]),'10-30':Math.round(o.zones[1]),'30-50':Math.round(o.zones[2]),'50+':Math.round(o.zones[3])}},series_t_speed_temp_volt:series,
    sample_data:cur.src==='sample',data_notes:{ignored_speed_glitches:cur.glitch||0,trimmed_empty_rows_at_end:cur.trimmed||0,source_file:cur.name}});}
function prompt(){return `You're the owner's RC race engineer. They just ran their Traxxas Jato 4X4 VXL 4S and uploaded the log. Read the run below and talk to them like a friend texting back after looking at their data.

Format:
- First line: a one-sentence verdict on the run, with the headline number.
- Then 3-5 "- " bullets on what the data shows, each with a real number from the run (top speed vs the estimate, launches, heat, voltage sag, consistency across passes).
- Then "Try next:" and 1-3 "- " bullets of specific changes (pinion/spur teeth, tyres, tune, battery, driving), with Traxxas part numbers when they help.
- Flag safety only when it matters: motor or ESC over 160°F, LiPo under 3.3 V/cell under load or ending under 3.5 V/cell.
- Plain words, no headings, no tables. Under 170 words.${cur.src==='sample'?' This is made-up sample data; say so in a few words.':''}

TRUCK FILE: ${truckFile()}

RUN: ${brief()}`;}
function offlineFb(){const o=stats(cur),su=cur.setup,g={pin:+su.pin,sp:+su.sp,cells:+su.cells},m=mph(g),L=[],N=[];
  if(o.moving!=null&&o.moving<20){L.push(`This log only caught about ${Math.max(1,Math.round(o.moving))} s of driving${o.top?`, topping out at ${r1(o.top)} mph`:''}, so it's too short to judge speed or gearing.`);
    if(o.tMax!=null)L.push(`- Motor sat around ${Math.round(o.tMax)}°F, which is fine.`);if(o.cellMin!=null)L.push(`- Pack held ${r1(o.cellMin,2)} V per cell or better, so it barely worked.`);
    if(cur.glitch)L.push(`- ${cur.glitch} speed readings were impossible (a jump to ${'over 100'} mph) and were ignored. That's usually the speed sensor losing its signal for a moment.`);
    return L.join('\n')+'\n\nTry next:\n- Start logging before you set off, then do 3-5 full-throttle passes on a long straight.\n- Check the speed sensor magnet and cable if the glitches keep showing up.';}
  if(o.top!=null)L.push(`${o.top>=60?'Strong run':'Good run'}: you topped out at ${r1(o.top)} mph, ${Math.round(o.top/m*100)}% of the ${r1(m)} mph estimate for ${g.pin}T/${g.sp}T on ${g.cells}S.`);else L.push('No speed column, so this is a heat and battery check only.');
  if(o.z30!=null)L.push(`- Best launch was 0–30 in ${r1(o.z30,2)} s${o.z30<2?', which is quick':''}.`);
  if(o.passes)L.push(`- ${o.passes} full-speed pass${o.passes>1?'es':''} in ${fmtT(o.dur)}.`);
  if(o.tMax!=null)L.push(`- Motor peaked at ${Math.round(o.tMax)}°F${o.tMax>=160?': that is too hot, give it a break and gear down a tooth or two':o.tMax>=150?', on the warm side':', nice and cool'}.`);
  if(o.cellMin!=null)L.push(`- Pack sagged ${r1(o.sag,2)} V, down to ${r1(o.cellMin,2)} V per cell at worst${o.cellMin<3.3?', which is low: the pack is tired or the punch is too much':''}.`);
  if(o.tMax!=null&&o.tMax<140&&g.pin<20)N.push(`- You have heat headroom: try ${g.pin+1}T or ${g.pin+2}T and recheck the temp after 2–3 passes.`);
  if(o.tMax>=155)N.push(`- Drop to ${g.pin-1}T (or a 54T spur, 3956X) to bring temps down.`);
  if(o.top!=null&&o.top/m<0.85)N.push('- Speed is short of the estimate: give it a longer run-up and check for tyre ballooning. Belted Sledgehammers (9071-GRAY) stay round at speed.');
  if(o.cellMin!=null&&o.cellMin<3.4)N.push('- Charge fully before speed passes and stop when the pack is around 3.5 V per cell.');
  if(!N.length)N.push('- Log another run with one change, then use Compare to see what it did.');
  return L.join('\n')+'\n\nTry next:\n'+N.join('\n')+(cur.src==='sample'?'\n\n(This is the made-up sample run.)':'');}
function sig(){return JSON.stringify(cur.setup);}
function fbShow(){const b=$('#rlFb');if(!b)return;const live=!!QA.sample;$('#rlMode').textContent=live?'Live · Claude':'Offline · built-in checks';
  if(cur.fb){b.innerHTML=fmt(cur.fb)+(cur.fbSig!==sig()?'<p class="fine">You changed the setup since this feedback. Tap Get feedback to update it.</p>':'');$('#rlAsk').textContent='Refresh feedback';}
  else{b.innerHTML='<p class="fine">Get a read on this run: what went well, what the numbers say, and what to try next.</p>';$('#rlAsk').textContent='Get feedback';}}
async function ask(){if(!cur)return;const b=$('#rlFb'),btn=$('#rlAsk');const run=cur;
  if(!QA.sample){run.fb=offlineFb();run.fbSig=sig();persist();fbShow();return;}
  if(ctl)ctl.abort();ctl=new AbortController();btn.disabled=true;b.innerHTML='<p class="wait">Reading your run…</p>';
  try{const r=await QA.sample([{role:'user',content:prompt()}],{cache:false,signal:ctl.signal,onText:({text})=>{if(text&&cur===run)b.innerHTML=fmt(text);}});
    const txt=(r&&(r.text||(r.content&&r.content.map&&r.content.map(c=>c.text||'').join(''))))||'';run.fb=(txt||'').trim()||offlineFb();}
  catch(e){if(e&&(e.name==='AbortError'||e.code==='cancelled'||e.code==='aborted')){btn.disabled=false;return;}run.fb=offlineFb();toast('Claude is unavailable, so this is the built-in read');}
  run.fbSig=sig();persist();btn.disabled=false;if(cur===run)fbShow();}

/* ---------- column matching ---------- */
function mapUI(){const {head,body,m,name}=pend;const sel=k=>`<select data-map="${k}"><option value="-1">Not in this sheet</option>${head.map((h,i)=>`<option value="${i}"${m[k]===i?' selected':''}>${esc(h)}</option>`).join('')}</select>`;
  const prev=body.slice(0,4);
  return `<div class="card pad rmap"><div class="h2row"><h2>Match your columns</h2><small>${esc(name)} · ${body.length} rows</small></div>
   <p class="fine">I guessed which column is which. Fix any that are wrong, then load the run.</p>
   <div class="rform">${FIELDS.map(([k,l])=>`<label>${l}${sel(k)}</label>`).join('')}
    <label>Speed units<select data-mu="spdU">${opt([['mph','mph'],['kmh','km/h'],['ms','m/s']],m.spdU)}</select></label>
    <label>Temp units<select data-mu="tmpU">${opt([['F','°F'],['C','°C']],m.tmpU)}</select></label>
    <label>Time units<select data-mu="tU">${opt([['s','seconds or mm:ss'],['ms','milliseconds']],m.tU)}</select></label>
    ${m.t<0?`<label>Rows per second<input data-mu="hz" type="number" inputmode="decimal" value="${m.hz}"></label>`:''}</div>
   <div class="tqiwrap"><table class="tqit"><thead><tr>${head.map(h=>'<th>'+esc(h)+'</th>').join('')}</tr></thead><tbody>${prev.map(r=>'<tr>'+head.map((_,i)=>'<td>'+esc(String(r[i]??''))+'</td>').join('')+'</tr>').join('')}</tbody></table></div>
   <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button type="button" class="btn pri" id="rlLoad">Load this run</button><button type="button" class="btn" id="rlCancel">Cancel</button></div></div>`;}
function addRun(r){runs.unshift(r);runs=runs.slice(0,MAXRUNS);cur=r;cmp=null;hoverT=null;persist();render();
  if(QA.sample)ask();window.scrollTo(0,0);}

/* ---------- events ---------- */
document.addEventListener('change',e=>{const t=e.target;
  if(t.id==='rlFile'&&t.files[0]){const f=t.files[0];t.value='';readFile(f).then(rows=>{const {head,body}=tableFrom(rows);if(body.length<5){toast('That sheet has fewer than 5 rows of numbers');return;}
    pend={head,body,m:guessMap(head,body),name:f.name};render();}).catch(err=>toast(err.message||'Could not read that file'));return;}
  if(t.dataset.map&&pend){pend.m[t.dataset.map]=+t.value;render();return;}
  if(t.dataset.mu&&pend){pend.m[t.dataset.mu]=t.dataset.mu==='hz'?(+t.value||10):t.value;return;}
  if(t.id==='rlCmp'){cmp=runs.find(r=>r.id===t.value)||null;render();return;}
  if(t.dataset.su&&cur){const k=t.dataset.su;cur.setup[k]=['pin','sp','cells','air'].includes(k)?+t.value:t.value;if(['pin','sp','cells'].includes(k))W._for=null;persist();live();fbShow();
    if(['cells'].includes(k)){render();}}});
document.addEventListener('input',e=>{const t=e.target;if(t.dataset&&t.dataset.su&&cur&&(t.tagName==='TEXTAREA'||t.type!=='number')){cur.setup[t.dataset.su]=t.value;persist();}});
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||!b.closest('#s-runs'))return;
  if(b.dataset.rid){cur=runs.find(r=>r.id===b.dataset.rid);pend=null;if(cmp&&cmp.id===cur.id)cmp=null;hoverT=null;render();return;}
  if(b.dataset.w){const k=b.dataset.w,d=+b.dataset.d;if(k==='pin')W.pin=Math.max(11,Math.min(20,W.pin+d));if(k==='sp')W.sp=d>0?54:50;if(k==='cells')W.cells=Math.max(2,Math.min(4,W.cells+d));live();return;}
  switch(b.id){
    case 'rlSample':pend=null;addRun(sampleRun());break;
    case 'rlLoad':{const r=build(pend.head,pend.body,pend.m,pend.name);if(r.t.length<5){toast('Could not find enough rows with a time');break;}pend=null;addRun(r);break;}
    case 'rlCancel':pend=null;render();break;
    case 'rlAsk':ask();break;
    case 'rlDel':if(confirm('Delete "'+cur.name+'"?')){runs=runs.filter(r=>r!==cur);if(cmp===cur)cmp=null;cur=runs[0]||null;persist();render();}break;
    case 'rlRename':{const n=prompt_('Name this run',cur.name);if(n){cur.name=n.slice(0,40);persist();render();}break;}
    case 'rlUse':S.gear={pin:W.pin,sp:W.sp,cells:W.cells};save();toast('Gearing set to '+W.pin+'T/'+W.sp+'T on '+W.cells+'S');break;
    case 'rlReset':W._for=null;live();break;
    case 'rlTpl':tpl();break;}});
const prompt_=(a,b)=>window.prompt(a,b);
async function tpl(){const csv='Time (s),Speed (mph),Motor Temp (F),Voltage (V),RPM\n0,0,75,16.6,0\n0.1,1.2,75,16.5,740\n0.2,3.1,75,16.3,1920\n';
  try{const d=window.claude&&await window.claude.use('downloads');if(d&&d.save){await d.save({filename:'jato-run-template.csv',data:csv,mimeType:'text/csv'});toast('Template saved');return;}}catch(e){}
  try{await navigator.clipboard.writeText(csv);toast('Template copied: paste it into a new sheet');}catch(e){toast('Columns: Time (s), Speed (mph), Motor Temp (F), Voltage (V), RPM');}}
let rz;window.addEventListener('resize',()=>{clearTimeout(rz);rz=setTimeout(()=>{if(S.screen==='runs'&&cur&&!pend)document.querySelectorAll('.rchart').forEach(c=>{chart(c,{key:c.dataset.k,label:c.dataset.k,unit:{spd:'mph',tmp:'°F',v:'V',rpm:'rpm',amp:'A'}[c.dataset.k],dec:c.dataset.k==='v'?2:c.dataset.k==='spd'?1:0,ref:c.dataset.k==='tmp'?160:null});});},150);});
/* drag and drop onto the upload box */
const dz=$('#rlDrop');if(dz){['dragover','dragenter'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.add('over');}));['dragleave','drop'].forEach(ev=>dz.addEventListener(ev,()=>dz.classList.remove('over')));
  dz.addEventListener('drop',e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(!f)return;readFile(f).then(rows=>{const {head,body}=tableFrom(rows);if(body.length<5){toast('That sheet has fewer than 5 rows of numbers');return;}pend={head,body,m:guessMap(head,body),name:f.name};render();}).catch(err=>toast(err.message||'Could not read that file'));});}

const _goRuns=go;go=function(s){_goRuns(s);if(s==='runs')rlOpen();};
window.RUNLAB={stats,parseCSV,tableFrom,guessMap,build,sampleRun};
})();
