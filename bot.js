// Cubolino computer opponent. Runs in a worker thread (started by server.js) so a Hard search never pauses other games.
// Board state = 16 orientation indices (0..23), square i = c*4+r, 255 = empty square (placement phase only).
const {parentPort}=require('worker_threads');
const mul=(A,B)=>{const R=[];for(let i=0;i<3;i++)for(let j=0;j<3;j++)R.push(A[3*i]*B[j]+A[3*i+1]*B[3+j]+A[3*i+2]*B[6+j]);return R};
const rot=(a,b,c)=>[a*a,a*b-c,a*c+b,b*a+c,b*b,b*c-a,c*a-b,c*b+a,c*c]; // same maths as server.js
const topIsBlue=m=>m[5]===0&&m[4]!==-1;
// ---- the 24 orientations and lookup tables for every action ----
const O=[],IDX=new Map(),K=m=>m.join(',');
for(const q=[[1,0,0,0,1,0,0,0,1]];q.length;){const m=q.pop();if(IDX.has(K(m)))continue;IDX.set(K(m),O.length);O.push(m);
  for(const r of[rot(1,0,0),rot(0,1,0),rot(0,0,1)])q.push(mul(r,m))}
const tab=r=>Uint8Array.from(O,m=>IDX.get(K(mul(r,m))));
const BLUE=Uint8Array.from(O,m=>topIsBlue(m)?1:0),OWN=[O.map((_,i)=>i).filter(i=>BLUE[i]),O.map((_,i)=>i).filter(i=>!BLUE[i])];
// action types 0..5: rotate dir +1, rotate dir -1, roll towards +c, -c, +r, -r
const DIRS=[[1,0],[-1,0],[0,1],[0,-1]];
const FWD=[tab(rot(0,1,0)),tab(rot(0,-1,0)),...DIRS.map(([dc,dr])=>tab(rot(dr,0,dc)))];
const INV=[FWD[1],FWD[0],FWD[3],FWD[2],FWD[5],FWD[4]];
function apply(s,i,t,T){ // T = FWD to do, INV to undo
  if(t<2){s[i]=T[t][s[i]];return}const[dc,dr]=DIRS[t-2],tb=T[t];
  for(let c=i>>2,r=i&3;c>=0&&c<4&&r>=0&&r<4;c+=dc,r+=dr){const j=c*4+r;if(s[j]===255)break;s[j]=tb[s[j]]}}
const mine=(s,i,side)=>s[i]!==255&&BLUE[s[i]]===(side===0?1:0);
function blues(s){let n=0;for(let i=0;i<16;i++)if(s[i]!==255)n+=BLUE[s[i]];return n}
// score from `side`'s point of view: cubes showing my colour minus theirs; an all-one-colour board ends the game
function score(s,side){let b=0,n=0;for(let i=0;i<16;i++)if(s[i]!==255){n++;b+=BLUE[s[i]]}
  if(n===16&&(b===16||b===0))return(b===16)===(side===0)?1000:-1000;const d=2*b-n;return side===0?d:-d}
const over=s=>{const b=blues(s);return b===16||b===0};
const acts=(s,side)=>{const a=[];for(let i=0;i<16;i++)if(mine(s,i,side))for(let t=0;t<6;t++)a.push(i*6+t);return a};
const rnd=a=>a[Math.random()*a.length|0];
// every distinct result of a turn (pass, one action, two actions), with the actions that reach it
function turns(s,side,max){const seen=new Map([[s.join(),{s:s.slice(),a:[]}]]);
  for(const x of acts(s,side)){apply(s,x/6|0,x%6,FWD);const k=s.join();if(!seen.has(k))seen.set(k,{s:s.slice(),a:[x]});
    if(max>1&&!over(s))for(const y of acts(s,side)){apply(s,y/6|0,y%6,FWD);const k2=s.join();if(!seen.has(k2))seen.set(k2,{s:s.slice(),a:[x,y]});apply(s,y/6|0,y%6,INV)}
    apply(s,x/6|0,x%6,INV)}
  return[...seen.values()]}
// the opponent's best reply (lowest score for `side`); stops early once it is no better than `alpha`
function worstReply(s,side,alpha){const o=side^1;let lo=score(s,side);if(lo<=alpha||Math.abs(lo)===1000)return lo;
  for(const x of acts(s,o)){apply(s,x/6|0,x%6,FWD);let v=score(s,side);
    if(Math.abs(v)!==1000)for(const y of acts(s,o)){apply(s,y/6|0,y%6,FWD);const w=score(s,side);apply(s,y/6|0,y%6,INV);if(w<v)v=w;if(v<=alpha)break}
    apply(s,x/6|0,x%6,INV);if(v<lo)lo=v;if(lo<=alpha)return lo}
  return lo}
function bestBy(list,f){let best=-Infinity,pick=[];for(const t of list){const v=f(t);if(v>best){best=v;pick=[t]}else if(v===best)pick.push(t)}return rnd(pick)}
// ---- play phase ----
function play(s,side,level,max,turnsLeft){
  if(level==='easy'){const out=[];for(let k=0;k<max&&!over(s);k++){const a=acts(s,side);if(!a.length)break; // half the time a random action, otherwise the best single action
      const x=Math.random()<.5?rnd(a):bestBy(a,x=>{apply(s,x/6|0,x%6,FWD);const v=score(s,side);apply(s,x/6|0,x%6,INV);return v});
      apply(s,x/6|0,x%6,FWD);out.push(x)}return out}
  const all=turns(s,side,max);
  if(level==='normal'||turnsLeft<=1)return bestBy(all,t=>score(t.s,side)+Math.random()*.01).a; // Normal: best own turn. Hard on the game's last turn: exact
  // Hard: assume the opponent answers with their best reply. Try the most promising turns first so the rest can be cut short.
  for(const t of all){t.v=score(t.s,side);t.r=Math.random()}all.sort((a,b)=>b.v-a.v||a.r-b.r);
  let best=-Infinity,pick=all[0];const stop=Date.now()+4000;
  for(const t of all){if(t.v===1000)return t.a;const v=worstReply(t.s,side,best);if(v>best){best=v;pick=t}if(Date.now()>stop)break}
  return pick.a}
// ---- placement phase ----
// how much one action can gain for a side, on this board (empty squares stop a chain roll, as on the server)
function gain(s,side){const base=score(s,side);let g=0;for(const x of acts(s,side)){apply(s,x/6|0,x%6,FWD);const v=score(s,side)-base;apply(s,x/6|0,x%6,INV);if(v>g)g=v}return g}
const outlook=(s,side)=>gain(s,side)-gain(s,side^1);
function place(s,side,level,left){ // left = [blue cubes still to place, yellow cubes still to place]
  const empty=[...s.keys()].filter(i=>s[i]===255);
  if(level==='easy'){const i=rnd(empty);return{i,o:rnd(OWN[side])}}
  const cand=[];for(const i of empty)for(const o of OWN[side])cand.push({i,o});
  const tries=level==='hard'?24:0;
  return bestBy(cand,({i,o})=>{const t=s.slice();t[i]=o;
    if(!tries)return outlook(t,side)+Math.random()*.01; // Normal: judge the board as it stands
    let sum=0;for(let k=0;k<tries;k++){const u=t.slice(),L=left.slice();L[side]--;let who=side^1; // Hard: finish the placement at random many times
      for(const j of[...u.keys()].filter(j=>u[j]===255).sort(()=>Math.random()-.5)){if(!L[who])who^=1;u[j]=rnd(OWN[who]);L[who]--;who^=1}
      sum+=outlook(u,side)}return sum/tries+Math.random()*.01})}
// ---- messages from the server ----
parentPort.on('message',({id,g})=>{let out=[];try{
  const s=new Uint8Array(16).fill(255);for(const k of g.cubes)s[k.c*4+k.r]=IDX.get(K(k.m));
  const side=g.seat,code=(i,t)=>t<2?{op:'rot',c:i>>2,r:i&3,dir:t?-1:1}:{op:'roll',c:i>>2,r:i&3,dc:DIRS[t-2][0],dr:DIRS[t-2][1]};
  if(g.status==='place'){const placed=[0,1].map(x=>g.cubes.filter(k=>k.s===x).length),{i,o}=place(s,side,g.level,placed.map(n=>8-n));
    out=[{op:'place',c:i>>2,r:i&3,m:O[o]}]}
  else{const turnsLeft=2*g.left-(g.pturn===0?1:0); // Yellow then Blue each round; the count drops after Blue
    out=play(s,side,g.level,2-g.acts,turnsLeft).map(x=>code(x/6|0,x%6));if(out.length<2-g.acts)out.push({op:'end'})}
  }catch(e){console.error('bot:',e);out=null}
  parentPort.postMessage({id,out})});
