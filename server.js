// Cubolino server: zero dependencies. HTTP + Server-Sent Events. Run: node server.js  (PORT env optional)
// Seat 0 = Blue (places first), seat 1 = Yellow. Phase 1 (placement) is implemented; phase 2 (play) comes next.
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),{Worker}=require('worker_threads');
const N=4,TOTAL=16,SIDE=['Blue','Yellow'],games=new Map();
const rnd=n=>crypto.randomBytes(n).toString('hex');
const cleanName=s=>String(s==null?'':s).replace(/[^\p{L}\p{N} _.\-]/gu,'').trim().slice(0,16)||'Player';
function newGame(timer,seat,name,priv){
  return{id:rnd(3).toUpperCase(),timer,status:'waiting',winner:null,why:null,log:[],clients:[],seats:[null,null],made:seat,
    names:Object.assign(['',''],{[seat]:name}),priv:!!priv,born:Date.now(),t:Date.now(),cubes:[]};
}
const turnOf=g=>g.cubes.length%2; // placements alternate Blue, Yellow, ...
// A cube's orientation is a 3x3 integer rotation matrix m (row-major) mapping the cube's own axes to the board's.
// Local faces: +x=4, -x=3, +y=6 (blue); -y=1, +z=2, -z=5 (yellow). The face pointing up has local normal = row 1 of m.
function validRot(m){
  if(!Array.isArray(m)||m.length!==9||!m.every(v=>v===0||v===1||v===-1))return false;
  for(let i=0;i<3;i++){if(m[3*i]**2+m[3*i+1]**2+m[3*i+2]**2!==1||m[i]**2+m[i+3]**2+m[i+6]**2!==1)return false}
  return m[0]*(m[4]*m[8]-m[5]*m[7])-m[1]*(m[3]*m[8]-m[5]*m[6])+m[2]*(m[3]*m[7]-m[4]*m[6])===1;
}
const topIsBlue=m=>m[5]===0&&m[4]!==-1;
const cur=g=>g.status==='play'?g.pturn:turnOf(g); // whose turn it is (play phase: Yellow moves first)
const mul=(A,B)=>{const R=[];for(let i=0;i<3;i++)for(let j=0;j<3;j++)R.push(A[3*i]*B[j]+A[3*i+1]*B[3+j]+A[3*i+2]*B[6+j]);return R};
const rot=(a,b,c)=>[a*a,a*b-c,a*c+b,b*a+c,b*b,b*c-a,c*a-b,c*b+a,c*c]; // +90 degrees about axis (a,b,c); same maths as the client
const upBlue=k=>topIsBlue(k.m),nBlue=g=>g.cubes.filter(upBlue).length;
function win(g,s,why){g.status='over';g.winner=s;g.why=why;g.log.push((s===null?'Draw':SIDE[s]+' wins')+': '+why);clearTimeout(g.to)}
function arm(g){clearTimeout(g.to);if(g.bot){g.deadline=null;return}g.deadline=Date.now()+g.timer*1000;
  g.to=setTimeout(()=>{if(g.status!=='place'&&g.status!=='play')return;const s=cur(g);win(g,s^1,SIDE[s]+' ran out of time');send(g)},g.timer*1000)}
function endTurn(g){g.acts=0;
  if(g.pturn===0){g.left--; // Blue moves last in each round, so the shared countdown drops after Blue's turn
    if(!g.left){const b=nBlue(g),y=TOTAL-b;return b===y?win(g,null,`${b}-${y} cubes showing`):win(g,b>y?0:1,`${Math.max(b,y)}-${Math.min(b,y)} cubes showing at the end`)}}
  g.pturn^=1;arm(g)}
const DIR=(dc,dr)=>dc>0?'towards d':dc<0?'towards a':dr>0?'towards row 4':'towards row 1';
function play(g,s,{op,c,r,dc,dr,dir}){
  if(op==='end'){g.log.push(SIDE[s]+(g.acts?' ended the turn':' passed'));endTurn(g);g.t=Date.now();return}
  if(op!=='rot'&&op!=='roll')return'Unknown action';
  const k=g.cubes.find(k=>k.c===c&&k.r===r);if(!k)return'No cube there';
  if(upBlue(k)!==(s===0))return'You can only play a cube showing your colour';
  const sq='abcd'[c]+(r+1);
  if(op==='rot'){if(dir!==1&&dir!==-1)return'Bad action';k.m=mul(rot(0,dir,0),k.m);g.log.push(`${SIDE[s]} rotated ${sq}`)}
  else{if(![0,1,-1].includes(dc)||![0,1,-1].includes(dr)||Math.abs(dc)+Math.abs(dr)!==1)return'Bad direction';
    // roll the cube and every cube ahead of it in that direction (cubes behind stay), each turning in place
    const ch=[];for(let x=c,y=r,q;(q=g.cubes.find(k=>k.c===x&&k.r===y));x+=dc,y+=dr){ch.push([q,upBlue(q)]);q.m=mul(rot(dr,0,dc),q.m)}
    const n=ch.filter(([q,o])=>upBlue(q)!==o).length;g.log.push(`${SIDE[s]} rolled ${sq} ${DIR(dc,dr)}: ${n} changed colour`);
    const b=nBlue(g);if(b===TOTAL)return win(g,0,'all 16 cubes show Blue');if(b===0)return win(g,1,'all 16 cubes show Yellow')}
  g.t=Date.now();if(++g.acts>=2)endTurn(g)}
function act(g,s,p){
  const{op,c,r,m}=p;
  if((g.status!=='place'&&g.status!=='play')||cur(g)!==s)return'Not your turn';
  if(g.status==='play')return play(g,s,p);
  if(op!=='place')return'Unknown action';
  if(!Number.isInteger(c)||!Number.isInteger(r)||c<0||r<0||c>=N||r>=N)return'Pick a square on the board';
  if(g.cubes.some(k=>k.c===c&&k.r===r))return'That square is taken';
  if(!validRot(m))return'Bad cube orientation';
  if(topIsBlue(m)!==(s===0))return'Your colour must face up';
  g.cubes.push({c,r,s,m});g.log.push(`${SIDE[s]} placed a cube on ${'abcd'[c]}${r+1}`);
  if(g.cubes.length===TOTAL){g.status='play';g.pturn=1;g.acts=0;g.left=8;g.log.push('All cubes placed. Yellow moves first');arm(g)}else arm(g);
  g.t=Date.now();
}
function view(g,seat){return{id:g.id,you:seat,names:g.names,priv:g.priv,timer:g.timer,status:g.status,turn:cur(g),acts:g.acts||0,left:g.left,cubes:g.cubes,winner:g.winner,why:g.why,
  log:g.log.slice(-6),deadline:g.deadline,now:Date.now(),online:[0,1].map(i=>(g.bot&&g.bot.seat===i)||g.clients.some(c=>c.seat===i)),bot:g.bot?g.bot.level:null}}
function send(g){for(const c of g.clients)c.res.write('data: '+JSON.stringify(view(g,c.seat))+'\n\n');botTurn(g)}
// ---- computer opponent: the thinking runs in bot.js (a worker thread); its actions go through act() like a player's ----
const LEVELS={easy:'Easy',normal:'Normal',hard:'Hard'},wait=new Map();let worker=null,ask=0;
function brain(){if(worker)return worker;worker=new Worker(path.join(__dirname,'bot.js'));
  worker.on('message',({id,out})=>{const f=wait.get(id);wait.delete(id);if(f)f(out)});
  worker.on('error',e=>console.error('bot worker:',e));
  worker.on('exit',()=>{worker=null;for(const f of wait.values())f(null);wait.clear()});return worker}
const think=g=>new Promise(res=>{const id=++ask;wait.set(id,res);
  brain().postMessage({id,g:{cubes:g.cubes,status:g.status,seat:g.bot.seat,level:g.bot.level,acts:g.acts||0,left:g.left,pturn:g.pturn}})});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function botTurn(g){const b=g.bot;if(!b||b.busy||(g.status!=='place'&&g.status!=='play')||cur(g)!==b.seat)return;
  b.busy=true;const t0=Date.now(),phase=g.status,n=g.cubes.length;
  try{let out=await think(g);
    if(!out||!out.length)out=phase==='place'?[{op:'place',...[...Array(16).keys()].map(i=>({c:i>>2,r:i&3})).find(q=>!g.cubes.some(k=>k.c===q.c&&k.r===q.r)),m:b.seat?[1,0,0,0,-1,0,0,0,-1]:[1,0,0,0,1,0,0,0,1]}]:[{op:'end'}];
    await pause(Math.max(0,(phase==='place'?600:900)-(Date.now()-t0))); // let the human see the board before the computer moves
    for(const a of out){if(!games.has(g.id)||g.status!==phase||cur(g)!==b.seat||g.cubes.length!==n)break;
      const e=act(g,b.seat,a);if(e){console.error('bot move refused:',e,a);if(g.status==='play'&&cur(g)===b.seat)act(g,b.seat,{op:'end'})}
      send(g);if(out.indexOf(a)<out.length-1)await pause(1000)}}
  catch(e){console.error('bot:',e)}
  b.busy=false;send(g)}
const MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.pdf':'application/pdf','.png':'image/png','.wav':'audio/wav'};
function handle(req,res){
  const url=new URL(req.url,'http://x'),q=url.searchParams;
  const json=(o,code=200)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(o))};
  if(url.pathname==='/api/lobby'){ // open games: waiting, public, creator still connected (or created in the last 15 s)
    const now=Date.now();
    return json({games:[...games.values()].filter(g=>g.status==='waiting'&&!g.priv&&(g.clients.some(c=>c.seat===g.made)||now-g.born<15000))
      .sort((a,b)=>b.born-a.born).slice(0,50).map(g=>({id:g.id,name:g.names[g.made],side:g.made?'second':'first',timer:g.timer}))});
  }
  if(url.pathname==='/api/events'){
    const tk=q.get('token'),g=games.get(String(q.get('id')||'').toUpperCase()),seat=g&&tk?g.seats.indexOf(tk):-1;
    if(!g||seat<0)return json({error:'Unknown game or seat'},404);
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive','X-Accel-Buffering':'no'});
    const c={seat,res};g.clients.push(c);send(g);
    const ka=setInterval(()=>res.write(': ka\n\n'),20000);
    req.on('close',()=>{clearInterval(ka);g.clients=g.clients.filter(x=>x!==c);send(g)});return;
  }
  if(req.method==='POST'&&url.pathname.startsWith('/api/')){
    let b='';req.on('data',d=>{b+=d;if(b.length>5e3)req.destroy()});
    req.on('end',()=>{let p;try{p=JSON.parse(b||'{}')}catch{return json({error:'Bad request'},400)}
      if(!p||typeof p!=='object'||Array.isArray(p))return json({error:'Bad request'},400);
      if(url.pathname==='/api/create'){
        const timer=Math.min(120,Math.max(30,Math.round((+p.timer||60)/30)*30)),seat=p.side==='second'?1:0,g=newGame(timer,seat,cleanName(p.name),p.priv);
        g.seats[seat]=rnd(8);games.set(g.id,g);
        if(LEVELS[p.bot]){const bs=seat^1;g.bot={seat:bs,level:p.bot};g.seats[bs]=rnd(16);g.names[bs]='Computer ('+LEVELS[p.bot]+')';g.priv=true;g.status='place';g.log.push('Game started')}
        return json({id:g.id,token:g.seats[seat],seat});}
      const g=games.get(String(p.id||'').toUpperCase());if(!g)return json({error:'Game not found'},404);
      if(url.pathname==='/api/join'){
        const seat=g.seats.indexOf(null);if(seat<0)return json({error:'Game is full'},409);
        g.seats[seat]=rnd(8);g.names[seat]=cleanName(p.name);g.status='place';g.log.push('Game started');arm(g);send(g);return json({id:g.id,token:g.seats[seat],seat});}
      if(url.pathname==='/api/act'){
        const seat=typeof p.token==='string'&&p.token?g.seats.indexOf(p.token):-1;if(seat<0)return json({error:'Bad token'},403);
        const e=act(g,seat,p);send(g);return json(e?{error:e}:{ok:1});}
      json({error:'Not found'},404)});return;
  }
  let rel;try{rel=decodeURIComponent(url.pathname)}catch{return json({error:'Bad request'},400)}
  const pub=path.join(__dirname,'public'),f=path.join(pub,url.pathname==='/'?'index.html':rel);
  if(!f.startsWith(pub+path.sep))return json({error:'Forbidden'},403);
  fs.readFile(f,(e,d)=>{if(e)return json({error:'Not found'},404);res.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream'});res.end(d)});
}
http.createServer((req,res)=>{try{handle(req,res)}catch(e){console.error(e);try{if(res.headersSent)res.end();else{res.writeHead(400,{'Content-Type':'application/json'});res.end('{"error":"Bad request"}')}}catch{}}})
  .listen(process.env.PORT||3000,()=>console.log('Cubolino on port '+(process.env.PORT||3000)));
process.on('uncaughtException',e=>console.error('uncaught:',e));
setInterval(()=>{const now=Date.now();for(const[id,g]of games){const w=g.status==='waiting';if(w&&g.clients.some(c=>c.seat===g.made))g.t=now;
  if(now-g.t>(w?10*6e4:6*36e5)){clearTimeout(g.to);games.delete(id)}}},6e4);
