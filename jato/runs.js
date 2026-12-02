/* ---------- RUN LAB ----------
   Import run logs (.xlsx/.xls/.csv/.tsv, several at once; Traxxas Link exports load straight in), map columns, flag and repair speed spikes,
   chart the run (speed/temp/voltage + any extra channels, shared crosshair), launch report (0-30/50/60 with interpolated times and distance),
   animated replay of a session or a single launch, lifetime bests across recordings (original and repaired copies counted once),
   setup picker, expected vs actual, what-if gearing and Claude feedback. Storage: 'jato-runs-v1' (last 20 runs), 'jato-life-v1' (every recording's summary). */
(function(){
const RK='jato-runs-v1',LK='jato-life-v1',MAXPTS=1500,MAXRUNS=20,TARGETS=[30,50,60],FPS=1.46667;/* mph -> ft/s */
const C1='#1BA8E8',C2='#D9820A'; /* validated pair (dark surface): this run / compared run */
const TIRES=[['stock','Response Pro S1 (stock, 9074-WHT)'],['sledge-belt','Sledgehammer belted (9071-GRAY)'],['sledge','Sledgehammer (9073)'],['badlands','Badlands MX (1/8 buggy)'],['other','Other tyres']];
const SURF=['Asphalt','Concrete','Packed dirt','Loose dirt','Grass','Gravel','Mixed'];
const FIELDS=[['t','Time'],['spd','Speed'],['tmp','Motor / ESC temp'],['v','Battery voltage'],['rpm','RPM'],['amp','Current (A)'],['dist','Distance']];
const PATS={t:/^(t|time|sec|secs|seconds|elapsed|timestamp|clock|date ?time)\b|time|elapsed/i,spd:/speed|mph|km\/?h|kph|velocity|gps ?spd/i,tmp:/temp|°|deg ?f|deg ?c/i,
  v:/volt|batt|pack ?v|^v$|\(v\)|vbat|cell/i,rpm:/rpm|erpm/i,amp:/\bamps?\b|ampere|current|\(a\)|^a$/i,dist:/dist|odo|\bmiles?\b|\bfeet\b|\b(meters|metres)\b/i};
const CH={spd:['Speed','mph',1],tmp:['Motor temperature','°F',0],v:['Battery voltage','V',2],rpm:['RPM','rpm',0],amp:['Current','A',1]};
let runs=[];try{runs=JSON.parse(localStorage.getItem(RK)||'[]');}catch(e){runs=[];}
let life=[];try{life=JSON.parse(localStorage.getItem(LK)||'[]');}catch(e){life=[];}
let cur=null,cmp=null,pend=null,queue=[],hoverT=null,ctl=null,view='run';
const W={pin:14,sp:50,cells:4};
const RP={mode:'full',t:0,playing:false,rate:4,raf:0,last:0};
const keep=(k,v)=>k==='full'&&v&&v.t&&v.t.length>2000?undefined:v;/* full-resolution copy only for short logs */
function persist(){for(;;){try{localStorage.setItem(RK,JSON.stringify(runs.slice(0,MAXRUNS),keep));return;}catch(e){if(runs.length<=1)return;runs.pop();}}}
function persistLife(){try{localStorage.setItem(LK,JSON.stringify(life));}catch(e){}}
const r1=(x,d=1)=>x==null||!isFinite(x)?'–':(+x).toFixed(d);
const fmtT=s=>{s=Math.max(0,Math.round(s));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');};
const fmtT1=s=>{s=Math.max(0,s);const m=Math.floor(s/60);return m+':'+(s-m*60).toFixed(1).padStart(4,'0');};
const fin=a=>a?a.filter(isFinite):[];

/* ---------- parsing ---------- */
function parseCSV(txt){txt=txt.replace(/^\uFEFF/,'');const first=txt.split(/\r?\n/).find(l=>l.trim())||'';const d=[',',';','\t'].map(c=>[c,first.split(c).length]).sort((a,b)=>b[1]-a[1])[0][0];
  const rows=[];let row=[],f='',q=false;
  for(let i=0;i<txt.length;i++){const c=txt[i];
    if(q){if(c==='"'){if(txt[i+1]==='"'){f+='"';i++;}else q=false;}else f+=c;}
    else if(c==='"')q=true;else if(c==='('){const e=txt.indexOf(')',i);if(e>i&&!txt.slice(i,e).includes('\n')){f+=txt.slice(i,e+1);i=e;}else f+=c;}/* Traxxas Link "(x,y)" pairs stay in one field */
    else if(c===d){row.push(f);f='';}else if(c==='\n'||c==='\r'){if(c==='\r'&&txt[i+1]==='\n')i++;row.push(f);rows.push(row);row=[];f='';}else f+=c;}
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
const isNumCol=(body,j)=>{let n=0,k=0;for(const r of body.slice(0,60)){if(r[j]==null||String(r[j]).trim()==='')continue;k++;if(isFinite(num(r[j]))&&!/^\(/.test(String(r[j])))n++;}return k>0&&n/k>0.8;};
function guessMap(head,body){const used=new Set(),m={};
  const pref=(re,un,k)=>{const i=head.findIndex(h=>re.test(h)&&un.test(h));if(i>=0){m[k]=i;used.add(i);}};
  pref(PATS.spd,/mph/i,'spd');pref(PATS.tmp,/fahrenheit|°f|\(f\)|deg ?f/i,'tmp');
  ['rpm','amp','spd','tmp','v','dist','t'].forEach(k=>{if(m[k]!==undefined)return;const i=head.findIndex((h,j)=>!used.has(j)&&PATS[k].test(h)&&isNumCol(body,j));if(i>=0){m[k]=i;used.add(i);}else m[k]=-1;});
  const hs=i=>i>=0?head[i]:'';
  m.spdU=/mph/i.test(hs(m.spd))?'mph':/km|kph/i.test(hs(m.spd))?'kmh':/m\/s/i.test(hs(m.spd))?'ms':'mph';
  m.tmpU=/(°|deg|\()\s*c\b|cel[sc]ius/i.test(hs(m.tmp))?'C':'F';
  m.tU=/\bms\b|millis/i.test(hs(m.t))?'ms':'s';m.hz=10;
  /* Excel clock times are fractions of a day: every value under 1 and rows only ~1e-6 apart. Elapsed seconds (Traxxas Link 'timestamp': 0.000, 0.100…) never look like that. */
  if(m.t>=0){const tv=body.slice(0,200).map(r=>num(r[m.t])).filter(isFinite);const st=tv.slice(1).map((x,i)=>x-tv[i]).filter(d=>d>0).sort((a,b)=>a-b);if(tv.length>=20&&tv.every(x=>x<1)&&st.length&&st[st.length>>1]<0.001)m.tU='xl';}
  m.fpCol=head.findIndex(h=>/^jato_source_id$/i.test(h));
  /* extra channels the owner can switch on: other numeric columns, minus duplicates of mapped ones (the km/h and °C twins in Traxxas exports) */
  m.extra=[];m.extraOn={};head.forEach((h,j)=>{if(used.has(j)||j===m.fpCol||!isNumCol(body,j))return;if(/km\/h|kph|cel[sc]ius|^repaired$/i.test(h))return;m.extra.push(j);});
  m.traxxas=head.some(h=>/SensorInstance\./.test(h));
  return m;}
const confident=m=>m.spd>=0&&m.t>=0;
const nice_=h=>String(h).replace(/SensorInstance\./,'').replace(/\[pos:\d+\]/,'').trim();

/* speed spike filter: a reading is a spike when getting there from the last good reading would need more than 45 mph/s of acceleration
   (70 mph/s braking), or it reads over 100 mph. A jump that settles into a steady new level is accepted as real (e.g. logging resumed).
   Spikes are repaired by straight-line fill when the gap is 2 s or less, otherwise left as a gap. */
function despike(t,s){const n=s.length,flag=new Array(n).fill(false);let g=-1;
  for(let i=0;i<n;i++){const x=s[i];if(!isFinite(x))continue;if(x>100){flag[i]=true;continue;}if(g<0){g=i;continue;}
    const dt=Math.max(0.02,t[i]-t[g]),d=x-s[g];if(d<=45*dt+8&&-d<=70*dt+8){g=i;continue;}
    const need=(x<0.5&&s[g]>10)?2:0.6;let ok=true,seen=0;
    for(let j=i+1;j<n&&t[j]-t[i]<need;j++){if(!isFinite(s[j])||s[j]>100||Math.abs(s[j]-x)>3||(x>=0.5&&s[j]===x)){ok=false;break;}seen++;}
    if(ok&&seen>=3&&t[Math.min(n-1,i+seen)]-t[i]>=need*0.8){g=i;continue;}flag[i]=true;}
  const out=s.slice(),spikes=[];
  for(let i=0;i<n;i++){if(!flag[i])continue;spikes.push({t:t[i],v:s[i]});let a=i-1;while(a>=0&&(flag[a]||!isFinite(s[a])))a--;let b=i+1;while(b<n&&(flag[b]||!isFinite(s[b])))b++;
    if(a>=0&&b<n&&t[b]-t[a]<=2)out[i]=s[a]+(s[b]-s[a])*(t[i]-t[a])/(t[b]-t[a]);else out[i]=NaN;}
  return {s:out,spikes,flag};}

/* launch finder on full-resolution data: from a standstill (≤0.5 mph) to each target, start and crossing times interpolated between samples */
function launches(t,s){const L=[],n=s.length;
  for(let j=0;j<n-1;j++){if(!(s[j]<=0.5&&isFinite(s[j+1])&&s[j+1]>0.5))continue;
    const t0=t[j]+(0.5-s[j])/(s[j+1]-s[j])*(t[j+1]-t[j]);const sp={};let peak=0,pi=j,dist=0,k=j+1,prevT=t0,prevS=0.5;
    for(;k<n&&t[k]-t0<20;k++){const x=s[k];if(!isFinite(x))break;if(x<peak-4||x<=0.5)break;
      TARGETS.forEach(T=>{if(sp[T]==null&&prevS<T&&x>=T){const tc=prevT+(T-prevS)/(x-prevS)*(t[k]-prevT);sp[T]={time:tc-t0,dist:dist+(prevS+T)/2*FPS*(tc-prevT)};}});
      dist+=(prevS+x)/2*FPS*(t[k]-prevT);prevT=t[k];prevS=x;if(x>peak){peak=x;pi=k;}}
    if(peak>=15){const a=Math.max(0,j-10),b=Math.min(n,Math.max(pi+20,k+5));
      L.push({t0,peak,peakT:t[pi]-t0,splits:sp,seg:{t:t.slice(a,b).map(x=>+(x-t0).toFixed(3)),s:s.slice(a,b).map(x=>isFinite(x)?+x.toFixed(2):null)}});}
    j=Math.max(j,k-1);}
  return L;}
function fingerprint(t,s){let h=2166136261;const mix=x=>{h^=x;h=Math.imul(h,16777619)>>>0;};const n=s.length;mix(n);mix(Math.round((t[n-1]-t[0])*10));
  for(let w=0;w*1<=t[n-1]-t[0];w++){let a=0,c=0;for(let i=0;i<n;i++){if(t[i]-t[0]>=w&&t[i]-t[0]<w+1&&isFinite(s[i])){a+=s[i];c++;}if(t[i]-t[0]>=w+1)break;}mix(c?Math.round(a/c):65535);}
  return 'fp-'+h.toString(36);}
function build(head,body,m,name){const col=k=>m[k]>=0?body.map(r=>num(r[m[k]])):null;
  let t=col('t');const N=body.length;
  if(t){if(m.tU==='ms')t=t.map(x=>x/1000);if(m.tU==='xl')t=t.map(x=>x*86400);/* excel time-of-day */
    if(t.some(x=>x>1e9))t=t.map(x=>x>1e12?x/1000:x);/* unix timestamps */
    const t0=t.find(isFinite);t=t.map(x=>x-t0);}
  else t=Array.from({length:N},(_,i)=>i/(m.hz||10));
  let spd=col('spd');if(spd){if(m.spdU==='kmh')spd=spd.map(x=>x*0.621371);if(m.spdU==='ms')spd=spd.map(x=>x*2.23694);}
  let tmp=col('tmp');if(tmp&&m.tmpU==='C')tmp=tmp.map(x=>x*9/5+32);
  /* dropouts: a sensor that reads exactly 0 V or 0 °F has disconnected, not measured */
  let v=col('v');if(v)v=v.map(x=>x>0.5?x:NaN);if(tmp)tmp=tmp.map(x=>x>1?x:NaN);
  const extra=(m.extra||[]).filter(j=>m.extraOn[j]).map(j=>({name:nice_(head[j]).slice(0,40),d:body.map(r=>num(r[j]))}));
  /* sort by time and drop rows without a time */
  let idx=t.map((x,i)=>i).filter(i=>isFinite(t[i])).sort((a,b)=>t[a]-t[b]);const P=a=>a?idx.map(i=>a[i]):null;
  t=P(t);spd=P(spd);tmp=P(tmp);v=P(v);let rpm=P(col('rpm')),amp=P(col('amp')),dist=P(col('dist'));extra.forEach(e=>e.d=P(e.d));
  let spikes=[],flag=null;if(spd){const r=despike(t,spd);spd=r.s;spikes=r.spikes;flag=r.flag;
    if(flag)flag.forEach((f,i)=>{if(f){if(v)v[i]=NaN;if(tmp)tmp[i]=NaN;}});/* a glitching logger freezes every channel on those rows */}
  /* logger stopped: trim the tail where every channel is 0 or missing */
  let end=t.length;const dead=i=>[spd,tmp,v].every(a=>!a||!isFinite(a[i])||a[i]===0);while(end>1&&dead(end-1))end--;
  const cut=a=>a?a.slice(0,end):a;const trimmed=t.length-end;
  t=cut(t);spd=cut(spd);tmp=cut(tmp);v=cut(v);rpm=cut(rpm);amp=cut(amp);dist=cut(dist);extra.forEach(e=>e.d=cut(e.d));spikes=spikes.filter(s=>s.t<=t[t.length-1]);
  const fpIn=m.fpCol>=0?String(body[0][m.fpCol]||'').trim():'';
  const run={id:'r'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),name:name.replace(/\.[^.]+$/,'').slice(0,40)||'Run',date:new Date().toISOString(),src:'file',
    t,spd,tmp,v,rpm,amp,dist,extra,spikes,glitch:spikes.length,trimmed,repairedCopy:/^fp-/.test(fpIn),
    launches:spd?launches(t,spd):[],fp:/^fp-/.test(fpIn)?fpIn:(spd?fingerprint(t,spd):'fp-x'+Date.now().toString(36)),setup:defSetup()};
  run.full={t:t.slice(),spd:spd&&spd.slice(),tmp:tmp&&tmp.slice(),v:v&&v.slice(),rpm:rpm&&rpm.slice(),amp:amp&&amp.slice(),extra:extra.map(e=>({name:e.name,d:e.d.slice()}))};/* kept in memory for the repaired CSV */
  K.forEach(k=>{if(run[k]&&!run[k].some(isFinite))run[k]=null;});run.extra=run.extra.filter(e=>e.d.some(isFinite));
  return down(run);}
const K=['t','spd','tmp','v','rpm','amp','dist'];
function down(run){const N=run.t.length;if(N<=MAXPTS)return run;const step=N/MAXPTS,pick=[];
  for(let b=0;b<MAXPTS;b++){const a=Math.floor(b*step),z=Math.min(N,Math.floor((b+1)*step));let j=a;
    if(run.spd){for(let i=a;i<z;i++)if((run.spd[i]||0)>(run.spd[j]||0))j=i;}pick.push(j);} /* keep the fastest point of each bucket so peaks survive */
  K.forEach(k=>{if(run[k])run[k]=pick.map(i=>run[k][i]);});(run.extra||[]).forEach(e=>e.d=pick.map(i=>e.d[i]));return run;}
function defSetup(){return {tire:'stock',pin:S.gear.pin,sp:S.gear.sp,cells:S.gear.cells,pack:'Traxxas 2889X 5000mAh 4S',preset:(S.tune&&S.tune.preset)||'stock',surface:'Asphalt',air:70,notes:''};}
/* JSON turns NaN into null: put the gaps back */
function revive(r){K.forEach(k=>{if(r[k])r[k]=r[k].map(x=>x==null?NaN:x);});(r.extra||[]).forEach(e=>e.d=e.d.map(x=>x==null?NaN:x));r.extra=r.extra||[];r.spikes=r.spikes||[];r.launches=r.launches||[];
  if(r.full){['spd','tmp','v','rpm','amp'].forEach(k=>{if(r.full[k])r.full[k]=r.full[k].map(x=>x==null?NaN:x);});(r.full.extra||[]).forEach(e=>e.d=e.d.map(x=>x==null?NaN:x));}return r;}
runs.forEach(revive);

/* ---------- sample run (clearly labelled) ---------- */
function sampleRun(){const hz=10,T=400,t=[],spd=[],tmp=[],v=[],rpm=[];let s=0,temp=72,rest=16.7;
  const passes=[[20,48],[55,56],[95,58],[140,61],[190,57],[240,59],[290,52],[335,55]];
  for(let i=0;i<=T*hz;i++){const x=i/hz;let target=8+6*Math.sin(x/9);
    if([55,190].some(a=>x>a-5&&x<=a))target=0; /* two standing starts */
    passes.forEach(([a,top])=>{if(x>a&&x<a+9){target=top*Math.min(1,(x-a)/3.2);}});
    s+=(target-s)*(target>s?0.09:0.05);s=Math.max(0,s+(Math.random()-.5)*0.6);if(target===0&&s<1.2)s=0;if(x>385)s*=0.9;
    const load=Math.max(0,s/60);temp+=(0.0029*load*load*60+0.0004)-(temp-72)*0.00011;rest-=0.0009*(0.25+load);
    t.push(+x.toFixed(1));spd.push(+s.toFixed(2));tmp.push(+(temp+Math.random()*.3).toFixed(1));v.push(+(rest-load*1.15-Math.random()*.05).toFixed(2));rpm.push(Math.round(s*620));}
  [1405,1406].forEach(i=>spd[i]=121.17);/* two fake spikes so the report has something to flag */
  const r=despike(t,spd);
  return down({id:'r'+Date.now().toString(36),name:'Sample run',date:new Date().toISOString(),src:'sample',t,spd:r.s,tmp,v,rpm,amp:null,dist:null,extra:[],spikes:r.spikes,glitch:r.spikes.length,trimmed:0,
    launches:launches(t,r.s),fp:'sample',full:{t:t.slice(),spd:r.s.slice(),tmp:tmp.slice(),v:v.slice(),rpm:rpm.slice(),amp:null,extra:[]},setup:defSetup()});}

/* ---------- stats ---------- */
function best(r){const b={};TARGETS.forEach(T=>{(r.launches||[]).forEach((l,i)=>{const s=l.splits[T];if(s&&(!b[T]||s.time<b[T].time))b[T]={...s,i};});});return b;}
function stats(r){const t=r.t,N=t.length,o={dur:t[N-1]-t[0]};
  if(r.spd){let top=0,ti=0;r.spd.forEach((x,i)=>{if(x>top){top=x;ti=i;}});o.top=top;o.topT=t[ti];
    let st=ti;while(st>0&&!(r.spd[st-1]<=0.5))st--;o.toPeak=t[ti]-t[st];o.toPeakFromStop=st>0;
    let mv=0,mt=0,dist=0;for(let i=1;i<N;i++){const dt=Math.min(5,t[i]-t[i-1]);if(r.spd[i]>3){mv+=r.spd[i]*dt;mt+=dt;}if(isFinite(r.spd[i])&&isFinite(r.spd[i-1]))dist+=(r.spd[i]+r.spd[i-1])/2*dt/3600;}
    o.avg=mt?mv/mt:0;o.moving=mt;o.dist=dist;o.best=best(r);o.z30=o.best[30]?o.best[30].time:null;
    let passes=0,up=false;r.spd.forEach(x=>{if(!up&&x>=top*0.85){passes++;up=true;}else if(up&&x<top*0.6)up=false;});o.passes=top>=25?passes:0;
    const Z=[0,0,0,0];for(let i=1;i<N;i++){const dt=Math.min(5,t[i]-t[i-1]),x=r.spd[i];if(isFinite(x))Z[x<10?0:x<30?1:x<50?2:3]+=dt;}o.zones=Z;}
  if(r.dist&&r.dist.some(isFinite)){const d=fin(r.dist);o.distRaw=d[d.length-1]-d[0];}
  if(r.tmp){const T=fin(r.tmp);if(T.length){o.tMax=Math.max(...T);o.tStart=T[0];o.tEnd=T[T.length-1];}}
  if(r.v){const V=fin(r.v);if(V.length){const head=V.slice(0,Math.max(3,Math.round(V.length*.03))).sort((a,b)=>a-b);o.vStart=head[Math.floor(head.length/2)];o.vMin=Math.min(...V);o.vEnd=V[V.length-1];o.sag=o.vStart-o.vMin;
    const c=r.setup.cells||4;o.cellMin=o.vMin/c;o.cellEnd=o.vEnd/c;}}
  if(r.rpm){o.rpmMax=Math.max(...fin(r.rpm));}
  if(r.amp){o.ampMax=Math.max(...fin(r.amp));}
  return o;}
function badges(o){const b=[];if(o.moving!=null&&o.moving<20)return [['warn','Short log','Only '+Math.round(o.moving)+' s of driving']];
  if(o.top>=60)b.push(['ok','60+ club','Topped '+r1(o.top)+' mph']);else if(o.top>=50)b.push(['blue','Fifty up','Broke 50 mph']);
  if(o.z30!=null&&o.z30<2)b.push(['ok','Launch pad','0–30 in '+r1(o.z30,2)+' s']);
  if(o.best&&o.best[60])b.push(['ok','Sixty sprint','0–60 in '+r1(o.best[60].time,2)+' s']);
  if(o.passes>=5)b.push(['blue','Pass master',o.passes+' full-speed passes']);
  if(o.dur>=600)b.push(['blue','Marathon',fmtT(o.dur)+' on one pack']);
  if(o.tMax!=null&&o.tMax<140)b.push(['ok','Cool runner','Peaked at '+Math.round(o.tMax)+'°F']);
  if(o.tMax>=160)b.push(['bad','Running hot','Hit '+Math.round(o.tMax)+'°F']);
  if(o.cellMin!=null&&o.cellMin>=3.6)b.push(['ok','Iron pack','Held '+r1(o.cellMin,2)+' V/cell']);
  if(o.cellMin!=null&&o.cellMin<3.3)b.push(['warn','Pack dipped','Sagged to '+r1(o.cellMin,2)+' V/cell']);
  if(o.cellEnd!=null&&o.cellEnd<3.5)b.push(['warn','Ran it low','Ended at '+r1(o.cellEnd,2)+' V/cell']);
  return b;}
const heatOf=g=>Math.pow(g.cells/4,1.6)*((50/14)/(g.sp/g.pin));

/* ---------- lifetime ledger: one entry per recording (fingerprint), kept after the run list fills up ---------- */
function lifeEntry(r){const o=stats(r),b=o.best||{};return {fp:r.fp,name:r.name,date:r.date,top:o.top,avg:o.avg,dist:o.dist,dur:o.dur,launches:(r.launches||[]).length,
  splits:Object.fromEntries(TARGETS.map(T=>[T,b[T]?{time:b[T].time,dist:b[T].dist}:null])),copies:1};}
function lifeAdd(r){if(r.src==='sample'||!r.spd)return;const i=life.findIndex(e=>e.fp===r.fp);
  if(i>=0){life[i].copies=(life[i].copies||1)+(r.repairedCopy?1:0);}else life.unshift(lifeEntry(r));persistLife();}
function lifeTable(){if(!life.length)return `<div class="card pad rlempty"><svg class="i"><use href="#i-chart"/></svg><h2>No lifetime history yet</h2><p class="fine">Every recording you import is added here, so you can track averages and all-time bests. Sample runs don't count. History lives in this browser.</p></div>`;
  const rows=[['Top speed','mph',e=>e.top,1,true],['Avg moving speed','mph',e=>e.avg,1,true]];
  TARGETS.forEach(T=>rows.push(['0–'+T+' mph','s',e=>e.splits&&e.splits[T]&&e.splits[T].time,2,false]));
  TARGETS.forEach(T=>rows.push(['Distance to '+T+' mph','ft',e=>e.splits&&e.splits[T]&&e.splits[T].dist,1,false]));
  rows.push(['Distance per run','mi',e=>e.dist,2,true]);
  const body=rows.map(([l,u,f,d,hi])=>{const xs=life.map(e=>[f(e),e]).filter(([x])=>x!=null&&isFinite(x));if(!xs.length)return `<tr><th>${esc(l)}</th><td>–</td><td>–</td><td class="nm">–</td><td>0</td></tr>`;
    const bx=xs.reduce((a,b)=>(hi?b[0]>a[0]:b[0]<a[0])?b:a),avg=xs.reduce((a,b)=>a+b[0],0)/xs.length;
    return `<tr><th>${esc(l)}</th><td><b>${r1(bx[0],d)}</b> ${u}</td><td>${r1(avg,d)} ${u}</td><td class="nm">${esc(bx[1].name)}<small>${new Date(bx[1].date).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</small></td><td>${xs.length}</td></tr>`;}).join('');
  const copies=life.reduce((a,e)=>a+((e.copies||1)-1),0);
  return `<div class="card pad rlife"><div class="h2row"><h2>Lifetime</h2><small>${life.length} recording${life.length>1?'s':''}${copies?` · ${copies} repaired cop${copies>1?'ies':'y'} counted once`:''}</small></div>
    <div class="tqiwrap"><table class="tqit rlt"><thead><tr><th>Stat</th><th>Best</th><th>Average</th><th>Best from</th><th>Runs</th></tr></thead><tbody>${body}</tbody></table></div>
    <p class="fine">Lower is better for times and distances to speed. Averages use every recording that has that stat. Importing the same recording again, or its repaired CSV, doesn't double count. History stays in this browser.</p>
    <div class="rbtns" style="margin-top:10px"><button type="button" class="btn sm" id="rlLifeClear">Clear lifetime history</button></div></div>`;}

/* ---------- charts ---------- */
function chart(el,{key,label,unit,color,dec=0,ref,src}){const w=Math.max(260,el.clientWidth||600),h=w<520?150:180,P={l:44,r:12,t:12,b:24};
  const get=r=>src?src(r):r[key];const sets=[[cur,color||C1]];if(cmp&&cmp!==cur&&get(cmp))sets.push([cmp,C2]);
  const vals=sets.flatMap(([r])=>fin(get(r)));if(!vals.length){el.innerHTML='';return;}
  let lo=Math.min(...vals),hi=Math.max(...vals);if(ref!=null)hi=Math.max(hi,ref);const zero=key==='spd'||key==='rpm'||lo>=0&&lo<hi*0.3;const pad=(hi-lo)*0.08||1;lo=zero?Math.min(0,lo):lo-pad;hi+=pad;
  const tMax=Math.max(...sets.map(([r])=>r.t[r.t.length-1]))||1;
  const X=x=>P.l+(x/tMax)*(w-P.l-P.r),Y=y=>P.t+(1-(y-lo)/(hi-lo))*(h-P.t-P.b);
  let g='';nice(lo,hi,4).forEach(v=>{g+=`<line x1="${P.l}" x2="${w-P.r}" y1="${Y(v)}" y2="${Y(v)}" class="gl"/><text x="${P.l-6}" y="${Y(v)+4}" text-anchor="end" class="ax">${Math.abs(v)>=1000?(v/1000)+'k':+v.toFixed(dec?1:0)}</text>`;});
  nice(0,tMax,w<520?4:6).forEach(v=>{if(v<=tMax)g+=`<text x="${X(v)}" y="${h-6}" text-anchor="middle" class="ax">${fmtT(v)}</text>`;});
  if(ref!=null)g+=`<line x1="${P.l}" x2="${w-P.r}" y1="${Y(ref)}" y2="${Y(ref)}" class="ref"/><text x="${w-P.r}" y="${Y(ref)-5}" text-anchor="end" class="ax">${esc(String(ref))+unit} limit</text>`;
  if(key==='spd'&&!cmp)(cur.spikes||[]).forEach(s=>{const x=X(s.t);g+=`<line x1="${x}" x2="${x}" y1="${P.t}" y2="${h-P.b}" class="spk"/>`;});
  sets.slice().reverse().forEach(([r,c])=>{let d='',gap=true;const a=get(r);a.forEach((y,i)=>{if(!isFinite(y)){gap=true;return;}d+=(gap?'M':'L')+X(r.t[i]).toFixed(1)+' '+Y(y).toFixed(1);gap=false;});g+=`<path d="${d}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;});
  if(key==='spd'){const o=stats(cur);const x=X(o.topT),y=Y(o.top);g+=`<circle cx="${x}" cy="${y}" r="5" fill="${C1}" stroke="var(--panel2)" stroke-width="2"/><text x="${Math.min(w-P.r-4,Math.max(P.l+4,x))}" y="${Math.max(12,y-9)}" text-anchor="${x>w-90?'end':x<P.l+60?'start':'middle'}" class="pk">${r1(o.top)} mph</text>`;}
  el.innerHTML=`<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(label)} over the run">${g}<g class="hov"></g></svg><div class="rtip" hidden></div>`;
  el._m={X,Y,tMax,P,w,h,key,unit,dec,sets,get};}
function nice(lo,hi,n){const span=hi-lo||1,raw=span/n,mag=Math.pow(10,Math.floor(Math.log10(raw))),st=[1,2,2.5,5,10].map(x=>x*mag).find(x=>span/x<=n)||mag*10;
  const out=[];for(let v=Math.ceil(lo/st)*st;v<=hi+1e-9;v+=st)out.push(+v.toFixed(6));return out;}
function nearest(tt,t){let a=0,b=tt.length-1;while(b-a>1){const m=(a+b)>>1;if(tt[m]<t)a=m;else b=m;}return Math.abs(tt[a]-t)<Math.abs(tt[b]-t)?a:b;}
function at(tt,ys,t){if(!ys)return NaN;let a=0,b=tt.length-1;if(t<=tt[0])return ys[0];if(t>=tt[b])return ys[b];while(b-a>1){const m=(a+b)>>1;if(tt[m]<t)a=m;else b=m;}
  const ya=ys[a],yb=ys[b];if(!isFinite(ya)||!isFinite(yb))return isFinite(ya)?ya:yb;return ya+(yb-ya)*(t-tt[a])/((tt[b]-tt[a])||1);}
function hover(t){hoverT=t;document.querySelectorAll('#s-runs .rchart').forEach(el=>{const m=el._m;if(!m)return;const hv=el.querySelector('.hov'),tip=el.querySelector('.rtip');
  if(t==null){hv.innerHTML='';tip.hidden=true;return;}const x=m.X(Math.min(t,m.tMax));let s=`<line x1="${x}" x2="${x}" y1="${m.P.t}" y2="${m.h-m.P.b}" class="xh"/>`,rows='';
  m.sets.forEach(([r,c],k)=>{if(t>r.t[r.t.length-1])return;const i=nearest(r.t,t),y=m.get(r)[i];if(!isFinite(y))return;s+=`<circle cx="${m.X(r.t[i])}" cy="${m.Y(y)}" r="4.5" fill="${c}" stroke="var(--panel2)" stroke-width="2"/>`;
    rows+=`<div><i style="background:${c}"></i>${m.sets.length>1?esc(k?'Compare':'This run')+' ':''}<b>${(+y).toFixed(m.dec)}</b> ${esc(m.unit)}</div>`;});
  hv.innerHTML=s;tip.innerHTML=`<small>${fmtT1(t)}</small>${rows}`;tip.hidden=!rows;const left=x/m.w*100;tip.style.left=left+'%';tip.style.transform=left>60?'translate(calc(-100% - 10px),0)':'translate(10px,0)';});}
function wireHover(el){const pos=e=>{const m=el._m;if(!m)return null;const b=el.getBoundingClientRect(),sx=(e.clientX-b.left)*(m.w/b.width);return Math.max(0,Math.min(m.tMax,(sx-m.P.l)/(m.w-m.P.l-m.P.r)*m.tMax));};
  el.addEventListener('pointermove',e=>{if(RP.playing)return;const t=pos(e);if(t!=null)hover(t);});
  el.addEventListener('pointerdown',e=>{const t=pos(e);if(t==null)return;if(RP.mode==='full'){pause();RP.t=t;replayDraw();}else hover(t);});
  el.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'&&!RP.playing&&!(RP.mode==='full'&&RP.t>0))hover(null);});}
function chartAll(){document.querySelectorAll('#s-runs .rchart').forEach(c=>{const k=c.dataset.k;
  if(k.startsWith('x')){const i=+k.slice(1),e=cur.extra[i];chart(c,{key:k,label:e.name,unit:'',dec:1,src:r=>r.extra&&r.extra.find(x=>x.name===e.name)&&r.extra.find(x=>x.name===e.name).d});}
  else chart(c,{key:k,label:CH[k][0],unit:CH[k][1],dec:CH[k][2],ref:k==='tmp'?160:null});});}

/* ---------- launch report ---------- */
function launchChart(l){const w=Math.max(260,($('#rlLaunchC')||{}).clientWidth||560),h=w<520?170:200,P={l:40,r:14,t:14,b:26};const tt=l.seg.t,ss=l.seg.s;
  const tMin=Math.min(0,tt[0]),tMax=Math.max(...tt),hi=Math.max(l.peak,60)*1.08;const X=x=>P.l+(x-tMin)/(tMax-tMin)*(w-P.l-P.r),Y=y=>P.t+(1-y/hi)*(h-P.t-P.b);
  let g='';nice(0,hi,4).forEach(v=>g+=`<line x1="${P.l}" x2="${w-P.r}" y1="${Y(v)}" y2="${Y(v)}" class="gl"/><text x="${P.l-6}" y="${Y(v)+4}" text-anchor="end" class="ax">${v}</text>`);
  nice(tMin,tMax,w<520?4:7).forEach(v=>g+=`<text x="${X(v)}" y="${h-7}" text-anchor="middle" class="ax">${v}s</text>`);
  TARGETS.forEach(T=>{const s=l.splits[T];if(!s)return;const x=X(s.time),y=Y(T);g+=`<line x1="${P.l}" x2="${x}" y1="${y}" y2="${y}" class="lt"/><line x1="${x}" x2="${x}" y1="${y}" y2="${h-P.b}" class="lt"/><circle cx="${x}" cy="${y}" r="4" fill="var(--panel2)" stroke="#5fd3ff" stroke-width="2"/><text x="${x+7}" y="${y+15}" class="pk">0–${T} ${s.time.toFixed(2)}s</text>`;});
  let d='',gap=true;tt.forEach((x,i)=>{const y=ss[i];if(y==null){gap=true;return;}d+=(gap?'M':'L')+X(x).toFixed(1)+' '+Y(y).toFixed(1);gap=false;});
  g+=`<path d="${d}" fill="none" stroke="${C1}" stroke-width="2.2" stroke-linejoin="round"/>`;
  return {svg:`<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Speed through the launch, with 0 to 30, 50 and 60 marks">${g}<g class="hov"></g></svg>`,X,Y,h,P};}
function maint(r,o){const M=[],L=r.launches||[],wet=/rain|wet|puddle|snow|water/i.test(r.name+' '+(r.setup.notes||''))||/Grass|Loose dirt/.test(r.setup.surface);
  if(wet)M.push(['Wet run','Dry it out: pop the tyres off, blow water out of the bearings and motor, and leave the receiver box lid open. Re-oil bearings within a day so they don\'t rust.']);
  if(L.length>=3)M.push([L.length+' hard launches','Check pinion and spur mesh and the pinion set screw (blue thread lock). Look at the centre drive and the CVD pins for play.']);
  if(o.top>=50)M.push(['High-speed passes','Check tyres for ballooning or glue coming loose, and make sure the wheel nuts are tight.']);
  if(o.tMax>=150)M.push(['Motor ran warm ('+Math.round(o.tMax)+'°F)','Let it cool before the next pack. If it keeps happening, drop a pinion tooth and check the drivetrain spins freely.']);
  if(o.cellEnd!=null&&o.cellEnd<3.6)M.push(['Pack ended at '+r1(o.cellEnd,2)+' V/cell','Charge it back to storage (about 3.8 V/cell) if you\'re done for the day. Don\'t store a LiPo flat.']);
  else M.push(['Battery','Balance-charge before the next session. Store at about 3.8 V/cell if it will sit for more than a couple of days.']);
  if((r.spikes||[]).length)M.push([r.spikes.length+' speed spike'+(r.spikes.length>1?'s':''),'The speed sensor dropped out or read wildly. Check the sensor magnet is clean and tight, and that the sensor lead isn\'t pinched or wet.']);
  M.push(['Every few runs','Clean and re-oil bearings, check shock oil levels, and look over the suspension pins and arms for cracks.']);
  return M;}
function report(){const o=stats(cur),L=cur.launches||[],b=o.best||{};
  const sel=Math.min(RP.mode==='full'?(b[30]?b[30].i:0):RP.mode,L.length-1);
  const spk=cur.spikes||[];const groups=[];spk.forEach(s=>{const g=groups[groups.length-1];if(g&&Math.abs(g.v-s.v)<0.01&&s.t-g.t1<0.25){g.t1=s.t;g.n++;}else groups.push({t0:s.t,t1:s.t,v:s.v,n:1});});
  return `<div class="card pad rrep" id="rlReport"><div class="h2row"><h2>Run report</h2><small>launches from a standstill, times interpolated to 0.01 s</small>
    <div class="rbtns"><button type="button" class="btn sm" id="rlPrint">Print</button><button type="button" class="btn sm" id="rlSaveRep">${I('save')}Save report</button><button type="button" class="btn sm" id="rlCsv" ${cur.full?'':'disabled title="Re-import the file to rebuild the full-resolution data"'}>${I('save')}Repaired CSV</button></div></div>
    <div class="rsplits">${TARGETS.map(T=>`<div class="${b[T]?'':'none'}"><small>Best 0–${T}</small><b>${b[T]?b[T].time.toFixed(2):'–'}<em>${b[T]?'s':''}</em></b><span>${b[T]?r1(b[T].dist,1)+' ft to get there':'not reached from a stop'}</span></div>`).join('')}
      <div><small>Time to peak</small><b>${r1(o.toPeak,2)}<em>s</em></b><span>${o.toPeakFromStop?'from a stop to '+r1(o.top)+' mph':'from the start of the log'}</span></div></div>
    ${L.length?`<div class="tqiwrap"><table class="tqit rlt"><thead><tr><th>Launch</th><th>At</th>${TARGETS.map(T=>`<th>0–${T}</th>`).join('')}<th>Peak</th><th></th></tr></thead><tbody>
      ${L.map((l,i)=>`<tr${i===sel?' class="on"':''}><th>#${i+1}</th><td>${fmtT1(l.t0)}</td>${TARGETS.map(T=>{const s=l.splits[T];return `<td>${s?`<b${b[T]&&b[T].i===i?' class="bst"':''}>${s.time.toFixed(2)} s</b><small>${s.dist.toFixed(1)} ft</small>`:'–'}</td>`;}).join('')}<td>${r1(l.peak)} mph</td><td><button type="button" class="btn sm" data-launch="${i}">Replay</button></td></tr>`).join('')}</tbody></table></div>
      <div class="rlaunch"><h3 class="rh">Launch #${sel+1} <small>speed from the moment it moved</small></h3><div id="rlLaunchC" class="rchart2"></div></div>`
    :`<p class="fine">No launches from a standstill in this log. Stop fully (under 0.5 mph) before each full-throttle pull and they'll show up here.</p>`}
    ${groups.length?`<div class="rspk"><b>${I('shield')}${spk.length} suspected spike${spk.length>1?'s':''} ignored</b><ul>${groups.slice(0,6).map(g=>`<li>${r1(g.v,2)} mph at ${fmtT1(g.t0)}${g.n>1?` (${g.n} readings, frozen)`:''}</li>`).join('')}${groups.length>6?`<li>…and ${groups.length-6} more</li>`:''}</ul><p class="fine">These readings need faster acceleration than the Jato can make, so they're left out of top speed and launches. Gaps up to 2 s are filled with a straight line between the good readings around them.</p></div>`:''}
    <details class="rmaint"${L.length||groups.length?' open':''}><summary>Maintenance pointers for this run</summary><ul>${maint(cur,o).map(([h,t])=>`<li><b>${esc(h)}.</b> ${esc(t)}</li>`).join('')}</ul></details>
  </div>`;}

/* ---------- replay ---------- */
function replayUI(){const L=cur.launches||[];return `<div class="card pad rplay"><div class="h2row"><h2>Replay</h2><small>play, pause or drag through the run</small>
    <select id="rlRpMode" aria-label="What to replay"><option value="full"${RP.mode==='full'?' selected':''}>Whole session</option>${L.map((l,i)=>`<option value="${i}"${RP.mode===i?' selected':''}>Launch #${i+1}${l.splits[30]?' · 0–30 '+l.splits[30].time.toFixed(2)+' s':''}</option>`).join('')}</select></div>
  <div class="rpread"><div class="rpspd"><b id="rpSpd">0.0</b><span>mph</span></div>
    <div class="rpgauge" aria-hidden="true"><i id="rpFill"></i><em style="left:${30/80*100}%">30</em><em style="left:${50/80*100}%">50</em><em style="left:${60/80*100}%">60</em></div>
    <dl class="rpstats"><div><dt>Time</dt><dd id="rpT">0:00.0</dd></div><div><dt>Distance</dt><dd id="rpD">0 ft</dd></div>${cur.tmp?'<div><dt>Motor</dt><dd id="rpTmp">–</dd></div>':''}${cur.v?'<div><dt>Battery</dt><dd id="rpV">–</dd></div>':''}<div><dt>Split</dt><dd id="rpSplit">–</dd></div></dl></div>
  <div class="rpctl"><button type="button" class="btn pri" id="rlPlay" aria-label="Play">${playIcon(false)}</button>
    <input type="range" id="rlScrub" min="0" max="1000" value="0" aria-label="Position in the replay">
    <div class="seg" role="radiogroup" aria-label="Replay speed">${[[0.25,'¼×'],[1,'1×'],[4,'4×'],[16,'16×']].map(([x,l])=>`<button type="button" role="radio" aria-checked="${RP.rate===x}" data-rate="${x}">${l}</button>`).join('')}</div></div></div>`;}
const playIcon=p=>p?'<svg class="i" viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>':'<svg class="i" viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z"/></svg>';
function rpSrc(){if(RP.mode==='full'){const f=cur.full&&cur.full.t.length?cur.full:cur;return {t:f.t,s:f.spd||cur.spd,tmp:f.tmp,v:f.v,t0:0,t1:cur.t[cur.t.length-1]};}
  const l=cur.launches[RP.mode];return {t:l.seg.t,s:l.seg.s.map(x=>x==null?NaN:x),t0:Math.min(0,l.seg.t[0]),t1:l.seg.t[l.seg.t.length-1],l};}
function distTo(src,t){const T=src.t,V=src.s,from=RP.mode==='full'?T[0]:0;let d=0;for(let i=1;i<T.length&&T[i-1]<t;i++){const a=Math.max(T[i-1],from),b=Math.min(T[i],t);if(b<=a)continue;const sa=at(T,V,a),sb=at(T,V,b);if(isFinite(sa)&&isFinite(sb))d+=(sa+sb)/2*FPS*(b-a);}return d;}
function replayDraw(){if(!cur||!$('#rpSpd'))return;const src=rpSrc();const t=Math.max(src.t0,Math.min(src.t1,RP.t));const sp=Math.max(0,at(src.t,src.s,t));
  $('#rpSpd').textContent=isFinite(sp)?sp.toFixed(1):'–';$('#rpFill').style.width=Math.min(100,(isFinite(sp)?sp:0)/80*100)+'%';
  $('#rpT').textContent=RP.mode==='full'?fmtT1(t):(t<0?'−':'')+Math.abs(t).toFixed(2)+' s';
  const d=distTo(src,t);$('#rpD').textContent=d>=528?(d/5280).toFixed(2)+' mi':Math.round(d)+' ft';
  if($('#rpTmp')){const x=RP.mode==='full'?at(src.t,src.tmp,t):at(cur.t,cur.tmp,cur.launches[RP.mode].t0+t);$('#rpTmp').textContent=isFinite(x)?Math.round(x)+'°F':'–';}
  if($('#rpV')){const x=RP.mode==='full'?at(src.t,src.v,t):at(cur.t,cur.v,cur.launches[RP.mode].t0+t);$('#rpV').textContent=isFinite(x)?x.toFixed(2)+' V':'–';}
  let split='–';if(RP.mode!=='full'){const l=src.l;const done=TARGETS.filter(T=>l.splits[T]&&l.splits[T].time<=t);if(done.length){const T=done[done.length-1];split='0–'+T+' '+l.splits[T].time.toFixed(2)+' s';}}
  else{const L=(cur.launches||[]).filter(l=>l.t0<=t);const l=L[L.length-1];if(l){const done=TARGETS.filter(T=>l.splits[T]&&l.t0+l.splits[T].time<=t);if(done.length){const T=done[done.length-1];split='0–'+T+' '+l.splits[T].time.toFixed(2)+' s';}}}
  $('#rpSplit').textContent=split;$('#rlScrub').value=Math.round((t-src.t0)/((src.t1-src.t0)||1)*1000);
  if(RP.mode==='full'){if(RP.playing||t>src.t0+1e-6)hover(t);else hover(null);}else{const c=$('#rlLaunchC');if(c&&c._m){const m=c._m,x=m.X(t),y=m.Y(isFinite(sp)?sp:0);c.querySelector('.hov').innerHTML=`<line x1="${x}" x2="${x}" y1="${m.P.t}" y2="${m.h-m.P.b}" class="xh"/><circle cx="${x}" cy="${y}" r="5.5" fill="${C1}" stroke="var(--panel2)" stroke-width="2"/>`;}}}
function tick(now){if(!RP.playing)return;const dt=Math.min(0.1,(now-RP.last)/1000);RP.last=now;const src=rpSrc();RP.t+=dt*RP.rate;
  if(RP.t>=src.t1){RP.t=src.t1;pause();}replayDraw();if(RP.playing)RP.raf=requestAnimationFrame(tick);}
function play(){if(!cur)return;const src=rpSrc();if(RP.t>=src.t1-1e-6||RP.t<src.t0)RP.t=src.t0;RP.playing=true;RP.last=performance.now();const b=$('#rlPlay');if(b){b.innerHTML=playIcon(true);b.setAttribute('aria-label','Pause');}RP.raf=requestAnimationFrame(tick);}
function pause(){RP.playing=false;cancelAnimationFrame(RP.raf);const b=$('#rlPlay');if(b){b.innerHTML=playIcon(false);b.setAttribute('aria-label','Play');}}
function setMode(m){pause();RP.mode=m;const src=rpSrc();RP.t=src.t0;if(m==='full')hover(null);const rep=$('#rlReport');if(rep){rep.outerHTML=report();drawLaunch();}replayDraw();}
function drawLaunch(){const c=$('#rlLaunchC');if(!c||!cur.launches.length)return;const b=stats(cur).best||{};const i=Math.min(RP.mode==='full'?(b[30]?b[30].i:0):RP.mode,cur.launches.length-1);const r=launchChart(cur.launches[i]);c.innerHTML=r.svg;c._m=r;}

/* ---------- render ---------- */
function opt(list,v){return list.map(([k,l])=>`<option value="${esc(k)}"${String(k)===String(v)?' selected':''}>${esc(l)}</option>`).join('');}
function rlOpen(){if(!cur&&runs.length)cur=runs[0];render();}
function render(){const el=$('#rlBody');if(!el)return;pause();
  $('#rlSaved').innerHTML=(runs.length?runs.map(r=>`<button type="button" class="rchip${view==='run'&&cur&&cur.id===r.id?' on':''}" data-rid="${r.id}">${esc(r.name)}<small>${new Date(r.date).toLocaleDateString(undefined,{month:'short',day:'numeric'})}${r.src==='sample'?' · sample':r.repairedCopy?' · repaired':''}</small></button>`).join(''):'<p class="fine">No runs yet. Upload a sheet or try the sample.</p>');
  $('#rlViewRun').setAttribute('aria-pressed',String(view==='run'));$('#rlViewLife').setAttribute('aria-pressed',String(view==='life'));$('#rlViewLife').querySelector('small').textContent=life.length?String(life.length):'';
  if(pend){el.innerHTML=mapUI();return;}
  if(view==='life'){el.innerHTML=lifeTable();return;}
  if(!cur){el.innerHTML=`<div class="card pad rlempty"><svg class="i"><use href="#i-chart"/></svg><h2>Drop in a run</h2><p class="fine">Upload Traxxas Link exports, Excel or CSV/TSV sheets, one or several at a time. Traxxas Link files load straight in. For other sheets you pick which column is time and speed, plus any extra channels to chart.</p></div>`;return;}
  const o=stats(cur),su=cur.setup;const others=runs.filter(r=>r.id!==cur.id);
  el.innerHTML=`
  <div class="card pad rlhead2"><div class="h2row" style="margin:0"><h2>${esc(cur.name)} ${cur.src==='sample'?'<span class="tag vi">Sample data</span>':''}${cur.repairedCopy?'<span class="tag blue">Repaired copy</span>':''}</h2>
    <button type="button" class="btn sm" id="rlRename">Rename</button><button type="button" class="btn sm" id="rlDel">Delete</button></div>
    <p class="fine">${new Date(cur.date).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})} · ${cur.t.length} points${cur.glitch?' · '+cur.glitch+' suspected spike'+(cur.glitch>1?'s':'')+' ignored':''}${cur.trimmed?' · trimmed '+cur.trimmed+' empty rows at the end':''}${cur.src==='sample'?' · made-up run so you can see how it works':''}</p></div>
  <div class="rtiles">${tile('Top speed',r1(o.top),'mph',o.top!=null?'at '+fmtT(o.topT):'no speed column')}${tile('Avg moving',r1(o.avg),'mph','while above 3 mph')}${tile('Time to peak',r1(o.toPeak,2),'s',o.toPeakFromStop?'from a standstill':'from the log start')}${tile('Run time',fmtT(o.dur),'',o.moving!=null?fmtT(o.moving)+' moving':'')}
    ${tile('Distance',o.distRaw!=null?r1(o.distRaw,2):(o.dist!=null&&o.dist<0.1?Math.round(o.dist*5280):r1(o.dist,2)),o.distRaw!=null?'':(o.dist!=null&&o.dist<0.1?'ft':'mi'),o.distRaw!=null?'from your distance column':'estimated from speed')}${tile('Max temp',o.tMax!=null?Math.round(o.tMax):'–','°F',o.tMax!=null?(o.tMax>=160?'too hot: let it cool':o.tMax>=150?'getting warm':'healthy'):'no temp column',o.tMax>=160?'bad':o.tMax>=150?'warn':'')}
    ${tile('Voltage sag',r1(o.sag,2),'V',o.cellMin!=null?'low point '+r1(o.cellMin,2)+' V/cell':'no voltage column',o.cellMin<3.3?'warn':'')}</div>
  ${badges(o).length?`<div class="rbadges">${badges(o).map(([c,n,d])=>`<div class="rbadge ${c}"><b>${esc(n)}</b><small>${esc(d)}</small></div>`).join('')}</div>`:''}
  ${cur.spd?report()+replayUI():''}
  <div class="rgrid">
   <div class="rcol">
    <div class="card pad"><div class="h2row"><h2>The run</h2><small>tap or hover any chart</small>
      ${others.length?`<label class="rcmp">Compare with <select id="rlCmp"><option value="">None</option>${others.map(r=>`<option value="${r.id}"${cmp&&cmp.id===r.id?' selected':''}>${esc(r.name)}</option>`).join('')}</select></label>`:''}</div>
      ${cmp?`<div class="rlegend"><span><i style="background:${C1}"></i>${esc(cur.name)}</span><span><i style="background:${C2};border-radius:0"></i>${esc(cmp.name)}</span></div>`:''}
      ${['spd','tmp','v','rpm','amp'].filter(k=>cur[k]).map(k=>`<h3 class="rh">${CH[k][0]} <small>${CH[k][1]}</small></h3><div class="rchart" data-k="${k}"></div>`).join('')}
      ${(cur.extra||[]).map((e,i)=>`<h3 class="rh">${esc(e.name)} <small>extra channel</small></h3><div class="rchart" data-k="x${i}"></div>`).join('')}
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
  chartAll();el.querySelectorAll('.rchart').forEach(wireHover);drawLaunch();
  const src=cur.spd?rpSrc():null;if(src&&(RP.t<src.t0||RP.t>src.t1))RP.t=src.t0;if(src)replayDraw();
  if(hoverT!=null&&RP.mode!=='full')hover(hoverT);
  live();fbShow();}
function tile(l,v,u,s,c){if(v==='–')u='';return `<div class="rtile ${c||''}"><small>${esc(l)}</small><b>${esc(String(v))}<em>${esc(u)}</em></b><span>${esc(s||'')}</span></div>`;}
function zoneBar(Z){const tot=Z.reduce((a,b)=>a+b,0)||1,cols=['#7FD0F2','#3DB6EA','#1A8FC7','#0D6A99'],names=['Under 10','10–30','30–50','50+'];
  return `<h3 class="rh">Time at speed <small>mph</small></h3><div class="rzone" role="img" aria-label="${names.map((n,i)=>n+' mph '+Math.round(Z[i]/tot*100)+'%').join(', ')}">${Z.map((z,i)=>z/tot>0.004?`<i style="flex:${z};background:${cols[i]}" title="${names[i]} mph: ${fmtT(z)}"></i>`:'').join('')}</div>
  <div class="rzl">${Z.map((z,i)=>`<span><i style="background:${cols[i]}"></i>${names[i]} <b>${Math.round(z/tot*100)}%</b></span>`).join('')}</div>`;}
function dataTable(){const KK=[['t','Time'],['spd','Speed (mph)'],['tmp','Temp (°F)'],['v','Voltage'],['rpm','RPM'],['amp','Amps']].filter(([k])=>cur[k]);
  const N=cur.t.length,step=Math.max(1,Math.ceil(N/60));let h='<div class="tqiwrap"><table class="tqit"><thead><tr>'+KK.map(([,l])=>'<th>'+l+'</th>').join('')+'</tr></thead><tbody>';
  for(let i=0;i<N;i+=step)h+='<tr>'+KK.map(([k])=>'<td>'+(k==='t'?fmtT1(cur.t[i]):r1(cur[k][i],k==='v'?2:k==='rpm'||k==='amp'?0:1))+'</td>').join('')+'</tr>';return h+'</tbody></table></div>';}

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
    <p class="fine">${tPred>=160?'<b style="color:var(--bad)">Too hot.</b> Above 160°F the motor and ESC wear fast and the ESC may cut out. Gear down or run shorter.':tPred>=150?'Warm: check the motor after every couple of passes.':'Should run cool enough.'} Prediction = estimate for this gearing × your ${pct}% efficiency. Temp scales the rise above air temperature by the gearing's load.${W.sp===54?' A 54T spur needs part 3956X.':''}${W.pin>=18?' 18T and up: use hardened-steel pinions (5644/5646).':''}</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn sm pri" id="rlUse">Use this gearing in Tune</button><button type="button" class="btn sm" id="rlReset">Back to this run's setup</button></div>`;}
function step(k,l,v){return `<div class="step"><span>${l}</span><button type="button" data-w="${k}" data-d="-1" aria-label="Less ${l}">−</button><b>${v}</b><button type="button" data-w="${k}" data-d="1" aria-label="More ${l}">+</button></div>`;}

/* ---------- repaired CSV + printable report ---------- */
function repairedCSV(){const f=cur.full;const cols=[['timestamp',f.t,3],['speed_mph',f.spd,3],['motor_temp_f',f.tmp,2],['voltage',f.v,3],['rpm',f.rpm,0],['current_a',f.amp,2]].filter(c=>c[1]);
  (f.extra||[]).forEach(e=>cols.push([e.name.replace(/[",\n]/g,' '),e.d,3]));
  const spk=new Set((cur.spikes||[]).map(s=>s.t.toFixed(3)));
  let out=cols.map(c=>c[0]).join(',')+',repaired,jato_source_id\n';
  for(let i=0;i<f.t.length;i++){out+=cols.map(([,a,d])=>isFinite(a[i])?(+a[i]).toFixed(d):'').join(',')+','+(spk.has((+f.t[i]).toFixed(3))?1:0)+','+(i===0?cur.fp:'')+'\n';}
  return out;}
async function saveFile(name,data){let d=null;try{d=window.claude&&await window.claude.use('downloads');}catch(e){}
  if(!d||!d.save){toast('Saving files isn\'t available in this view');return false;}
  try{await d.save({filename:name,data});toast('Saved '+name);return true;}catch(e){if(e&&e.code!=='declined')toast(e.code==='rate_limited'?'A save is already open: finish that one first':'Couldn\'t save the file');return false;}}
function reportHTML(){const o=stats(cur),b=o.best||{},L=cur.launches||[],su=cur.setup;const c=$('#rlLaunchC');const sv=c?c.innerHTML.replace(/<g class="hov">[\s\S]*?<\/g>/,''):'';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(cur.name)} · Jato run report</title><style>body{font:14px/1.45 system-ui,sans-serif;color:#111;margin:24px;max-width:860px}h1{font-size:22px;margin:0}h2{font-size:16px;margin:18px 0 6px}
  table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ddd;padding:5px 6px;text-align:left;font-variant-numeric:tabular-nums}.g{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.g div{border:1px solid #ccc;border-radius:8px;padding:8px}.g b{font-size:20px;display:block}
  small,.m{color:#555}svg{width:100%;height:auto}svg text{fill:#333;font:10px monospace}svg .gl{stroke:#ddd}svg .lt{stroke:#999;stroke-dasharray:3 3}svg path{stroke:#0a6fa8}</style></head><body>
  <h1>${esc(cur.name)} — Jato 4X4 run report</h1><p class="m">${new Date(cur.date).toLocaleString()} · ${su.pin}T/${su.sp}T on ${su.cells}S · ${esc(su.surface)} · ${(TIRES.find(t=>t[0]===su.tire)||['',''])[1]}</p>
  <div class="g"><div><small>Top speed</small><b>${r1(o.top)} mph</b></div><div><small>Avg moving</small><b>${r1(o.avg)} mph</b></div><div><small>Time to peak</small><b>${r1(o.toPeak,2)} s</b></div><div><small>Distance</small><b>${o.dist<0.1?Math.round(o.dist*5280)+' ft':r1(o.dist,2)+' mi'}</b></div>
  ${TARGETS.map(T=>`<div><small>Best 0–${T}</small><b>${b[T]?b[T].time.toFixed(2)+' s':'–'}</b><small>${b[T]?b[T].dist.toFixed(1)+' ft':''}</small></div>`).join('')}<div><small>Max motor temp</small><b>${o.tMax!=null?Math.round(o.tMax)+'°F':'–'}</b></div></div>
  ${L.length?`<h2>Launches</h2><table><tr><th>#</th><th>At</th>${TARGETS.map(T=>`<th>0–${T}</th>`).join('')}<th>Peak</th></tr>${L.map((l,i)=>`<tr><td>${i+1}</td><td>${fmtT1(l.t0)}</td>${TARGETS.map(T=>`<td>${l.splits[T]?l.splits[T].time.toFixed(2)+' s · '+l.splits[T].dist.toFixed(1)+' ft':'–'}</td>`).join('')}<td>${r1(l.peak)} mph</td></tr>`).join('')}</table>${sv?'<h2>Best launch</h2>'+sv:''}`:''}
  ${(cur.spikes||[]).length?`<h2>Suspected spikes (ignored)</h2><p>${cur.spikes.slice(0,12).map(s=>r1(s.v,2)+' mph at '+fmtT1(s.t)).join(' · ')}${cur.spikes.length>12?' …':''}</p>`:''}
  <h2>Maintenance pointers</h2><ul>${maint(cur,o).map(([h,t])=>`<li><b>${esc(h)}.</b> ${esc(t)}</li>`).join('')}</ul>
  ${cur.fb?`<h2>Feedback</h2>${fmt(cur.fb)}`:''}<p class="m">Times are interpolated between samples and measured from the moment the speed rose above 0.5 mph.</p></body></html>`;}
function saveReport(){saveFile(cur.name.replace(/[^\w-]+/g,'_')+'-report.html',reportHTML());}
function printReport(){const html=reportHTML();let fr=$('#rlPrintF');if(fr)fr.remove();fr=document.createElement('iframe');fr.id='rlPrintF';fr.setAttribute('aria-hidden','true');fr.style.cssText='position:fixed;width:0;height:0;border:0;right:0;bottom:0';document.body.appendChild(fr);
  try{fr.contentDocument.open();fr.contentDocument.write(html);fr.contentDocument.close();setTimeout(()=>{try{fr.contentWindow.focus();fr.contentWindow.print();}catch(e){toast('Printing is blocked here: use Save report instead');}},250);}
  catch(e){toast('Printing is blocked here: use Save report instead');}}

/* ---------- feedback ---------- */
function brief(){const o=stats(cur),su=cur.setup;const N=cur.t.length,st=Math.max(1,Math.ceil(N/80)),series=[];
  for(let i=0;i<N;i+=st)series.push([+cur.t[i].toFixed(1),cur.spd?+(+cur.spd[i]).toFixed(1):null,cur.tmp?Math.round(cur.tmp[i]):null,cur.v?+(+cur.v[i]).toFixed(2):null]);
  const g={pin:+su.pin,sp:+su.sp,cells:+su.cells},b=o.best||{};
  return JSON.stringify({setup:{tyres:(TIRES.find(t=>t[0]===su.tire)||[])[1],pinion:g.pin,spur:g.sp,battery:g.cells+'S '+(su.pack||''),tune:su.preset==='custom'?'owner custom':TPRE[su.preset]&&TPRE[su.preset][0],surface:su.surface,air_temp_f:su.air,notes:su.notes},
    estimate_mph:+mph(g).toFixed(1),stats:{top_mph:o.top&&+o.top.toFixed(1),avg_moving_mph:o.avg&&+o.avg.toFixed(1),time_to_peak_s:o.toPeak&&+o.toPeak.toFixed(2),duration_s:Math.round(o.dur),distance_mi:o.dist&&+o.dist.toFixed(2),full_speed_passes:o.passes,
    best_launches:Object.fromEntries(TARGETS.map(T=>['0_'+T,b[T]?{s:+b[T].time.toFixed(2),ft:+b[T].dist.toFixed(1)}:null])),launch_count:(cur.launches||[]).length,
    max_temp_f:o.tMax&&Math.round(o.tMax),start_temp_f:o.tStart&&Math.round(o.tStart),v_start:o.vStart,v_min:o.vMin,v_end:o.vEnd,cell_min:o.cellMin&&+o.cellMin.toFixed(2),cell_end:o.cellEnd&&+o.cellEnd.toFixed(2),max_rpm:o.rpmMax,max_amps:o.ampMax,
    time_in_zones_s:o.zones&&{'<10':Math.round(o.zones[0]),'10-30':Math.round(o.zones[1]),'30-50':Math.round(o.zones[2]),'50+':Math.round(o.zones[3])}},series_t_speed_temp_volt:series,
    lifetime_bests:life.length>1?{top_mph:Math.max(...life.map(e=>e.top||0)),best_0_30:Math.min(...life.map(e=>e.splits&&e.splits[30]?e.splits[30].time:99))}:null,
    sample_data:cur.src==='sample',data_notes:{suspected_spikes_ignored:(cur.spikes||[]).length,spike_values_mph:[...new Set((cur.spikes||[]).map(s=>+s.v.toFixed(2)))].slice(0,5),trimmed_empty_rows_at_end:cur.trimmed||0,source_file:cur.name}});}
function prompt(){return `You're the owner's RC race engineer. They just ran their Traxxas Jato 4X4 VXL 4S and uploaded the log. Read the run below and talk to them like a friend texting back after looking at their data.

Format:
- First line: a one-sentence verdict on the run, with the headline number.
- Then 3-5 "- " bullets on what the data shows, each with a real number from the run (top speed vs the estimate, launch times and distance, heat, voltage sag, consistency across passes, how it compares with their lifetime bests if given).
- Then "Try next:" and 1-3 "- " bullets of specific changes (pinion/spur teeth, tyres, tune, battery, driving), with Traxxas part numbers when they help.
- Flag safety only when it matters: motor or ESC over 160°F, LiPo under 3.3 V/cell under load or ending under 3.5 V/cell. If spikes were ignored, mention the speed sensor in a few words.
- Plain words, no headings, no tables. Under 170 words.${cur.src==='sample'?' This is made-up sample data; say so in a few words.':''}

TRUCK FILE: ${truckFile()}

RUN: ${brief()}`;}
function offlineFb(){const o=stats(cur),su=cur.setup,g={pin:+su.pin,sp:+su.sp,cells:+su.cells},m=mph(g),L=[],N=[],b=o.best||{};
  if(o.moving!=null&&o.moving<20){L.push(`This log only caught about ${Math.max(1,Math.round(o.moving))} s of driving${o.top?`, topping out at ${r1(o.top)} mph`:''}, so it's too short to judge speed or gearing.`);
    if(o.tMax!=null)L.push(`- Motor sat around ${Math.round(o.tMax)}°F, which is fine.`);if(o.cellMin!=null)L.push(`- Pack held ${r1(o.cellMin,2)} V per cell or better, so it barely worked.`);
    if(cur.glitch)L.push(`- ${cur.glitch} speed readings were impossible and were ignored. That's usually the speed sensor losing its signal for a moment.`);
    return L.join('\n')+'\n\nTry next:\n- Start logging before you set off, then do 3-5 full-throttle passes on a long straight.\n- Check the speed sensor magnet and cable if the glitches keep showing up.';}
  if(o.top!=null)L.push(`${o.top>=60?'Strong run':'Good run'}: you topped out at ${r1(o.top)} mph, ${Math.round(o.top/m*100)}% of the ${r1(m)} mph estimate for ${g.pin}T/${g.sp}T on ${g.cells}S.`);else L.push('No speed column, so this is a heat and battery check only.');
  if(b[30])L.push(`- Best launch was 0–30 in ${b[30].time.toFixed(2)} s over ${b[30].dist.toFixed(1)} ft${b[30].time<2?', which is quick':''}${b[60]?`, and 0–60 in ${b[60].time.toFixed(2)} s`:''}.`);
  if(o.passes)L.push(`- ${o.passes} full-speed pass${o.passes>1?'es':''} in ${fmtT(o.dur)}.`);
  if(o.tMax!=null)L.push(`- Motor peaked at ${Math.round(o.tMax)}°F${o.tMax>=160?': that is too hot, give it a break and gear down a tooth or two':o.tMax>=150?', on the warm side':', nice and cool'}.`);
  if(o.cellMin!=null)L.push(`- Pack sagged ${r1(o.sag,2)} V, down to ${r1(o.cellMin,2)} V per cell at worst${o.cellMin<3.3?', which is low: the pack is tired or the punch is too much':''}.`);
  if(cur.glitch)L.push(`- ${cur.glitch} speed spike${cur.glitch>1?'s were':' was'} ignored. Check the speed sensor magnet and lead.`);
  if(o.tMax!=null&&o.tMax<140&&g.pin<20)N.push(`- You have heat headroom: try ${g.pin+1}T or ${g.pin+2}T and recheck the temp after 2–3 passes.`);
  if(o.tMax>=155)N.push(`- Drop to ${g.pin-1}T (or a 54T spur, 3956X) to bring temps down.`);
  if(o.top!=null&&o.top/m<0.85)N.push('- Speed is short of the estimate: give it a longer run-up and check for tyre ballooning. Belted Sledgehammers (9071-GRAY) stay round at speed.');
  if(b[30]&&b[30].time>2.3)N.push('- Launches are soft: roll on the throttle for the first few feet so the tyres don\'t spin, and try the Track tune for more front grip.');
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
  try{const r=await QA.sample([{role:'user',content:prompt()}],{cache:false,signal:ctl.signal,onText:({text})=>{if(text&&cur===run&&$('#rlFb'))$('#rlFb').innerHTML=fmt(text);}});
    const txt=(r&&(r.text||(r.content&&r.content.map&&r.content.map(c=>c.text||'').join(''))))||'';run.fb=(txt||'').trim()||offlineFb();}
  catch(e){if(e&&(e.name==='AbortError'||e.code==='cancelled'||e.code==='aborted')){btn.disabled=false;return;}run.fb=offlineFb();toast('Claude is unavailable, so this is the built-in read');}
  run.fbSig=sig();persist();if($('#rlAsk'))$('#rlAsk').disabled=false;if(cur===run)fbShow();}

/* ---------- column matching ---------- */
function stepHint(p){const m=p.m;if(m.t<0)return 'No time column: rows are spaced by Rows per second';const tv=p.body.slice(0,200).map(r=>num(r[m.t])).filter(isFinite);const st=tv.slice(1).map((x,i)=>x-tv[i]).filter(d=>d>0).sort((a,b)=>a-b);if(!st.length)return '';
  const s=st[st.length>>1]*(m.tU==='ms'?0.001:m.tU==='xl'?86400:1);return 'Rows are '+(s<1?s.toFixed(2)+' s':s.toFixed(1)+' s')+' apart'+(s>5?': check the units, that looks too slow for a run log':s<0.005?': check the units, that looks too fast':'');}
function mapUI(){const {head,body,m,name}=pend;const sel=k=>`<select data-map="${k}"><option value="-1">Not in this sheet</option>${head.map((h,i)=>`<option value="${i}"${m[k]===i?' selected':''}>${esc(nice_(h))}</option>`).join('')}</select>`;
  const prev=body.slice(0,4);
  return `<div class="card pad rmap"><div class="h2row"><h2>Match your columns</h2><small>${esc(name)} · ${body.length} rows${queue.length?` · ${queue.length} more file${queue.length>1?'s':''} waiting`:''}</small></div>
   <p class="fine">${m.traxxas?'Traxxas Link export recognised. ':''}Pick the time and speed columns (the two that matter most), check the rest, then load the run.</p>
   <div class="rform">${FIELDS.map(([k,l])=>`<label${k==='t'||k==='spd'?' class="key"':''}>${l}${sel(k)}</label>`).join('')}
    <label>Speed units<select data-mu="spdU">${opt([['mph','mph'],['kmh','km/h'],['ms','m/s']],m.spdU)}</select></label>
    <label>Temp units<select data-mu="tmpU">${opt([['F','°F'],['C','°C']],m.tmpU)}</select></label>
    <label>Time units<select data-mu="tU">${opt([['s','Seconds (Traxxas timestamp, mm:ss)'],['ms','Milliseconds'],['xl','Excel clock (time of day)']],m.tU)}</select><small class="rhint">${stepHint(pend)}</small></label>
    ${m.t<0?`<label>Rows per second<input data-mu="hz" type="number" inputmode="decimal" value="${m.hz}"></label>`:''}</div>
   ${m.extra.length?`<fieldset class="rextra"><legend>Extra channels to chart</legend>${m.extra.map(j=>`<label><input type="checkbox" data-extra="${j}"${m.extraOn[j]?' checked':''}> ${esc(nice_(head[j]))}</label>`).join('')}</fieldset>`:''}
   <div class="tqiwrap"><table class="tqit"><thead><tr>${head.map(h=>'<th>'+esc(nice_(h))+'</th>').join('')}</tr></thead><tbody>${prev.map(r=>'<tr>'+head.map((_,i)=>'<td>'+esc(String(r[i]??''))+'</td>').join('')+'</tr>').join('')}</tbody></table></div>
   <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button type="button" class="btn pri" id="rlLoad"${m.spd<0?' disabled':''}>Load this run</button><button type="button" class="btn" id="rlCancel">${queue.length?'Skip this file':'Cancel'}</button></div>
   ${m.spd<0?'<p class="fine" style="margin-top:6px">Pick a speed column to load the run.</p>':''}</div>`;}
function addRun(r,quiet){const dupe=runs.find(x=>x.fp===r.fp&&x.repairedCopy===r.repairedCopy&&r.src!=='sample');
  if(dupe){cur=dupe;if(!quiet)toast('Already in your runs as "'+dupe.name+'"');view='run';render();return false;}
  lifeAdd(r);runs.unshift(r);runs=runs.slice(0,MAXRUNS);cur=r;cmp=null;hoverT=null;RP.mode='full';RP.t=0;view='run';persist();
  if(!quiet){render();if(QA.sample)ask();window.scrollTo(0,0);}return true;}
async function importFiles(files){files=[...files];if(!files.length)return;let added=0,dup=0,mapped=[];const errs=[];
  for(const f of files){try{const rows=await readFile(f);const {head,body}=tableFrom(rows);if(body.length<5){errs.push(f.name+': fewer than 5 rows of numbers');continue;}
    const m=guessMap(head,body);const item={head,body,m,name:f.name};
    if(files.length>1&&confident(m)){const r=build(head,body,m,f.name);if(r.t.length>=5){if(addRun(r,true))added++;else dup++;}}else mapped.push(item);}
  catch(e){errs.push(f.name+': '+(e.message||'could not read'));}}
  if(errs.length)toast(errs[0]);
  if(added||dup)toast((added?added+' run'+(added>1?'s':'')+' imported':'Nothing new')+(dup?' · '+dup+' already in your runs':'')+(mapped.length?' · '+mapped.length+' need column matching':''));
  if(mapped.length){pend=mapped.shift();queue=mapped;}view='run';render();window.scrollTo(0,0);}

/* ---------- events ---------- */
document.addEventListener('change',e=>{const t=e.target;
  if(t.id==='rlFile'&&t.files.length){const fs=[...t.files];t.value='';importFiles(fs);return;}
  if(t.dataset.map&&pend){pend.m[t.dataset.map]=+t.value;render();return;}
  if(t.dataset.mu&&pend){pend.m[t.dataset.mu]=t.dataset.mu==='hz'?(+t.value||10):t.value;if(t.dataset.mu==='tU')render();return;}
  if(t.dataset.extra&&pend){pend.m.extraOn[t.dataset.extra]=t.checked;return;}
  if(t.id==='rlCmp'){cmp=runs.find(r=>r.id===t.value)||null;render();return;}
  if(t.id==='rlRpMode'){setMode(t.value==='full'?'full':+t.value);return;}
  if(t.dataset.su&&cur){const k=t.dataset.su;cur.setup[k]=['pin','sp','cells','air'].includes(k)?+t.value:t.value;if(['pin','sp','cells'].includes(k))W._for=null;persist();live();fbShow();
    if(['cells'].includes(k)){render();}}});
document.addEventListener('input',e=>{const t=e.target;if(t.id==='rlScrub'&&cur){pause();const src=rpSrc();RP.t=src.t0+(+t.value/1000)*(src.t1-src.t0);replayDraw();return;}
  if(t.dataset&&t.dataset.su&&cur&&(t.tagName==='TEXTAREA'||t.type!=='number')){cur.setup[t.dataset.su]=t.value;persist();}});
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||!b.closest('#s-runs'))return;
  if(b.dataset.rid){cur=runs.find(r=>r.id===b.dataset.rid);pend=null;queue=[];view='run';if(cmp&&cmp.id===cur.id)cmp=null;hoverT=null;RP.mode='full';RP.t=0;render();return;}
  if(b.dataset.w){const k=b.dataset.w,d=+b.dataset.d;if(k==='pin')W.pin=Math.max(11,Math.min(20,W.pin+d));if(k==='sp')W.sp=d>0?54:50;if(k==='cells')W.cells=Math.max(2,Math.min(4,W.cells+d));live();return;}
  if(b.dataset.rate){RP.rate=+b.dataset.rate;b.parentElement.querySelectorAll('button').forEach(x=>x.setAttribute('aria-checked',String(x===b)));return;}
  if(b.dataset.launch){const i=+b.dataset.launch;setMode(i);const s=$('#rlRpMode');if(s)s.value=String(i);const p=$('.rplay');if(p)p.scrollIntoView({behavior:'smooth',block:'center'});play();return;}
  switch(b.id){
    case 'rlSample':pend=null;queue=[];addRun(sampleRun());break;
    case 'rlLoad':{const r=build(pend.head,pend.body,pend.m,pend.name);if(r.t.length<5){toast('Could not find enough rows with a time');break;}pend=queue.shift()||null;if(!pend){addRun(r);}else{addRun(r,true);toast('Loaded '+r.name);render();}break;}
    case 'rlCancel':pend=queue.shift()||null;render();break;
    case 'rlAsk':ask();break;
    case 'rlPlay':RP.playing?pause():play();break;
    case 'rlPrint':printReport();break;
    case 'rlSaveRep':saveReport();break;
    case 'rlCsv':saveFile(cur.name.replace(/[^\w-]+/g,'_').replace(/-repaired$/,'')+'-repaired.csv',repairedCSV());break;
    case 'rlViewRun':view='run';pend=null;render();break;
    case 'rlViewLife':view='life';pend=null;render();break;
    case 'rlLifeClear':if(confirm('Clear lifetime history? Your saved runs stay.')){life=[];persistLife();render();}break;
    case 'rlDel':if(confirm('Delete "'+cur.name+'"? It also comes out of lifetime history.')){const fp=cur.fp;runs=runs.filter(r=>r!==cur);if(!runs.some(r=>r.fp===fp)){life=life.filter(x=>x.fp!==fp);persistLife();}else{const le=life.find(x=>x.fp===fp);if(le&&cur.repairedCopy)le.copies=Math.max(1,(le.copies||1)-1);persistLife();}
      if(cmp===cur)cmp=null;cur=runs[0]||null;persist();render();}break;
    case 'rlRename':{const n=window.prompt('Name this run',cur.name);if(n){cur.name=n.slice(0,40);const le=life.find(x=>x.fp===cur.fp);if(le&&!cur.repairedCopy)le.name=cur.name;persist();persistLife();render();}break;}
    case 'rlUse':S.gear={pin:W.pin,sp:W.sp,cells:W.cells};save();toast('Gearing set to '+W.pin+'T/'+W.sp+'T on '+W.cells+'S');break;
    case 'rlReset':W._for=null;live();break;
    case 'rlTpl':saveFile('jato-run-template.csv','Time (s),Speed (mph),Motor Temp (F),Voltage (V),RPM\n0,0,75,16.6,0\n0.1,1.2,75,16.5,740\n0.2,3.1,75,16.3,1920\n');break;}});
document.addEventListener('keydown',e=>{if(S.screen!=='runs'||!cur||e.target.closest('input,textarea,select')||!$('#rlPlay'))return;if(e.code==='Space'&&e.target.closest('#s-runs')){e.preventDefault();RP.playing?pause():play();}});
let rz;window.addEventListener('resize',()=>{clearTimeout(rz);rz=setTimeout(()=>{if(S.screen==='runs'&&cur&&!pend&&view==='run'){chartAll();drawLaunch();replayDraw();}},150);});
/* drag and drop onto the upload box */
const dz=$('#rlDrop');if(dz){['dragover','dragenter'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.add('over');}));['dragleave','drop'].forEach(ev=>dz.addEventListener(ev,()=>dz.classList.remove('over')));
  dz.addEventListener('drop',e=>{e.preventDefault();importFiles(e.dataTransfer.files);});}
/* the lifetime ledger starts from runs already saved */
runs.forEach(r=>{if(r.spd&&r.src!=='sample'&&!r.fp)r.fp=fingerprint(r.t,r.spd);if(r.spd&&!r.launches.length&&r.src!=='sample')r.launches=launches(r.t,r.spd);if(r.src!=='sample'&&r.spd&&!life.some(e=>e.fp===r.fp))life.push(lifeEntry(r));});persistLife();
if(location.hash==='#runs')S.screen='runs';
const _goRuns=go;go=function(s){_goRuns(s);if(s==='runs')rlOpen();else pause();};
window.RUNLAB={stats,parseCSV,tableFrom,guessMap,build,sampleRun,despike,launches,fingerprint,importFiles,repairedCSV:()=>repairedCSV(),life:()=>life,runs:()=>runs,cur:()=>cur};
})();
