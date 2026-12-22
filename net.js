// Who's Most Likely To… online: shared code for the host laptop and the phones.
// The laptop's browser runs the "helper" (the game's referee) and phones talk to it
// over the internet using PeerJS, with a short game code instead of a wifi address.

const MLT_PREFIX = "mlt-xmas-game-";            // keeps our game codes apart from other PeerJS apps
const ONLINE_SECS = 8;                            // a phone counts as connected if seen this recently
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ";    // no I or O, so codes are easy to read out

function newGameCode(){let c="";for(let i=0;i<4;i++)c+=CODE_CHARS[Math.floor(Math.random()*CODE_CHARS.length)];return c}
function cleanCode(s){return String(s||"").toUpperCase().replace(/[^A-Z]/g,"").slice(0,4)}

// ---------- The referee (same rules as the old server.py) ----------
function MLTServer(){
  const S={players:[],claims:{},round:null,seq:0,includeAll:true};
  const now=()=>Date.now()/1000;
  const ids=()=>new Set(S.players.map(p=>p.id));
  function onlineIds(t){const I=ids();return new Set(Object.keys(S.claims).filter(id=>I.has(id)&&t-S.claims[id].seen<ONLINE_SECS))}
  function maybeClose(t){
    const r=S.round; if(!r||!r.open)return;
    const I=ids();
    for(const v of Object.keys(r.votes))if(!I.has(v)||!I.has(r.votes[v]))delete r.votes[v];
    const expected=new Set([...onlineIds(t),...Object.keys(r.votes)]);
    const everyone=Object.keys(r.votes).length>0&&[...expected].every(id=>id in r.votes);
    if(t>=r.ends||everyone){r.open=false;const tally={};for(const x of Object.values(r.votes))tally[x]=(tally[x]||0)+1;r.tally=tally}
  }
  function snapshot(me,dev){
    const t=now();
    if(me&&dev){const c=S.claims[me];if(S.players.some(p=>p.id===me)&&(!c||c.dev===dev||t-c.seen>=ONLINE_SECS))S.claims[me]={dev,seen:t}}
    maybeClose(t);
    const on=onlineIds(t);
    const players=S.players.map(p=>{const c=S.claims[p.id];return{id:p.id,name:p.name,online:on.has(p.id),joined:p.id in S.claims,taken:!!(c&&dev&&c.dev!==dev&&t-c.seen<ONLINE_SECS)}});
    const r=S.round; let rnd=null;
    if(r){rnd={id:r.id,q:r.q,open:r.open,remaining:Math.max(0,Math.round((r.ends-t)*10)/10),voted:Object.keys(r.votes),expected:new Set([...on,...Object.keys(r.votes)]).size};
      if(me)rnd.myVote=r.votes[me]||null;
      if(!r.open)rnd.tally=r.tally}
    return{players,round:rnd,includeAll:S.includeAll};
  }
  // laptop = true only for calls from the host page itself
  this.handle=function(path,d,laptop){
    d=d||{};
    if(path==="/api/state")return snapshot(d.me,d.dev);
    if(path==="/api/vote"){
      const r=S.round,voter=d.voter,target=d.target,I=ids();
      if(!r||r.id!==d.round||!r.open)return{ok:false,error:"Voting has closed"};
      if(!I.has(voter)||!I.has(target))return{ok:false,error:"Unknown player"};
      if(voter===target)return{ok:false,error:"You can't vote for yourself!"};
      if(!S.includeAll&&!(target in S.claims))return{ok:false,error:"That person isn't playing on a phone"};
      const c=S.claims[voter];
      if(c&&c.dev!==d.dev&&now()-c.seen<ONLINE_SECS)return{ok:false,error:"Someone else is using that name"};
      S.claims[voter]={dev:d.dev,seen:now()}; r.votes[voter]=target; maybeClose(now());
      return{ok:true};
    }
    if(path==="/api/join"){
      const name=String(d.name||"").trim().slice(0,18); if(!name)return{ok:false,error:"Type your name"};
      const dev=d.dev,t=now();
      for(const p of S.players)if(p.name.toLowerCase()===name.toLowerCase()){
        const c=S.claims[p.id];
        if(c&&c.dev!==dev&&t-c.seen<ONLINE_SECS)return{ok:false,error:`Someone is already playing as ${p.name}. Try another name.`};
        S.claims[p.id]={dev,seen:t}; return{ok:true,id:p.id};
      }
      if(S.players.length>=40)return{ok:false,error:"The game is full"};
      const p={id:Math.random().toString(16).slice(2,10),name}; S.players.push(p); S.claims[p.id]={dev,seen:t};
      return{ok:true,id:p.id};
    }
    if(!laptop)return{ok:false,error:"Not allowed"};
    if(path==="/api/players"){
      S.players=(d.players||[]).filter(p=>p&&p.id&&p.name).map(p=>({id:String(p.id).slice(0,20),name:String(p.name).slice(0,18)}));
      S.includeAll=d.includeAll!==false; maybeClose(now());
    }else if(path==="/api/round"){
      S.seq++; const secs=Math.max(5,Math.min(120,parseInt(d.seconds)||15));
      S.round={id:S.seq,q:String(d.q||"").slice(0,300),ends:now()+secs,open:true,votes:{},tally:{}};
    }else if(path==="/api/endround"){
      if(S.round&&S.round.open){S.round.ends=0;maybeClose(now())}
    }else if(path==="/api/idle"){S.round=null}
    return snapshot();
  };
}

// ---------- QR code (byte mode, level M, versions 1-6) ----------
const QR=(()=>{
  const M={1:[10,1],2:[16,1],3:[26,1],4:[18,2],5:[24,2],6:[16,4]};
  const mul=(x,y)=>{let z=0;for(let i=7;i>=0;i--){z=(z<<1)^((z>>>7)*0x11D);z^=((y>>>i)&1)*x}return z};
  const divisor=deg=>{const r=new Array(deg-1).fill(0).concat([1]);let root=1;for(let k=0;k<deg;k++){for(let j=0;j<deg;j++){r[j]=mul(r[j],root);if(j+1<deg)r[j]^=r[j+1]}root=mul(root,2)}return r};
  const remainder=(data,div)=>{const r=new Array(div.length).fill(0);for(const b of data){const f=b^r.shift();r.push(0);div.forEach((c,i)=>r[i]^=mul(c,f))}return r};
  const rawModules=v=>{let r=(16*v+128)*v+64;if(v>=2){const n=Math.floor(v/7)+2;r-=(25*n-10)*n-55}return r};
  const alignPos=(v,size)=>{if(v===1)return[];const n=Math.floor(v/7)+2,step=Math.floor((v*4+n*2+1)/(n*2-2))*2;const a=[];for(let i=0;i<n-1;i++)a.push(size-7-i*step);a.push(6);return a.reverse()};
  function make(text){
    const data=[...new TextEncoder().encode(text)];
    let ver,ecc,nb,rawCw,cap;
    for(ver=1;ver<=6;ver++){[ecc,nb]=M[ver];rawCw=Math.floor(rawModules(ver)/8);cap=rawCw-ecc*nb;if(data.length+2<=cap)break}
    if(ver>6)throw new Error("text too long");
    const bits=[];const put=(v,n)=>{for(let i=n-1;i>=0;i--)bits.push((v>>>i)&1)};
    put(4,4);put(data.length,8);data.forEach(b=>put(b,8));put(0,Math.min(4,cap*8-bits.length));put(0,(8-bits.length%8)%8);
    const cw=[];for(let i=0;i<bits.length;i+=8){let v=0;for(let j=0;j<8;j++)v=(v<<1)|bits[i+j];cw.push(v)}
    for(let pad=0xEC;cw.length<cap;pad^=0xEC^0x11)cw.push(pad);
    const shortCount=nb-rawCw%nb,shortLen=Math.floor(rawCw/nb),div=divisor(ecc),blocks=[];let k=0;
    for(let i=0;i<nb;i++){const dl=shortLen-ecc+(i<shortCount?0:1);let dat=cw.slice(k,k+dl);k+=dl;const e=remainder(dat,div);if(i<shortCount)dat=dat.concat([null]);blocks.push(dat.concat(e))}
    const fin=[];for(let i=0;i<blocks[0].length;i++)for(const b of blocks)if(b[i]!==null)fin.push(b[i]);
    const size=ver*4+17,mod=[...Array(size)].map(()=>Array(size).fill(false)),fn=[...Array(size)].map(()=>Array(size).fill(false));
    const setf=(x,y,d)=>{mod[y][x]=d;fn[y][x]=true};
    for(let i=0;i<size;i++){setf(6,i,i%2===0);setf(i,6,i%2===0)}
    for(const[cx,cy]of[[3,3],[size-4,3],[3,size-4]])for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const x=cx+dx,y=cy+dy;if(x>=0&&x<size&&y>=0&&y<size){const d=Math.max(Math.abs(dx),Math.abs(dy));setf(x,y,d!==2&&d!==4)}}
    const pos=alignPos(ver,size);
    pos.forEach((ax,i)=>pos.forEach((ay,j)=>{if((i===0&&j===0)||(i===0&&j===pos.length-1)||(i===pos.length-1&&j===0))return;for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)setf(ax+dx,ay+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1)}));
    for(let i=0;i<9;i++){fn[i][8]=true;fn[8][i]=true}
    for(let i=0;i<8;i++){fn[8][size-1-i]=true;fn[size-1-i][8]=true}
    let bi=0;
    for(let right=size-1;right>=1;right-=2){if(right===6)right=5;
      for(let vert=0;vert<size;vert++)for(let j=0;j<2;j++){const x=right-j,up=((right+1)&2)===0,y=up?size-1-vert:vert;
        if(!fn[y][x]&&bi<fin.length*8){mod[y][x]=((fin[bi>>3]>>>(7-(bi&7)))&1)===1;bi++}}}
    const masks=[(x,y)=>(x+y)%2===0,(x,y)=>y%2===0,(x,y)=>x%3===0,(x,y)=>(x+y)%3===0,(x,y)=>(Math.floor(x/3)+Math.floor(y/2))%2===0,
      (x,y)=>x*y%2+x*y%3===0,(x,y)=>(x*y%2+x*y%3)%2===0,(x,y)=>((x+y)%2+x*y%3)%2===0];
    function withMask(m){
      const o=mod.map(r=>r.slice());
      for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(!fn[y][x]&&masks[m](x,y))o[y][x]=!o[y][x];
      const d=m;let rem=d;for(let i=0;i<10;i++)rem=(rem<<1)^((rem>>>9)*0x537);
      const fb=((d<<10)|rem)^0x5412,b=n=>((fb>>>n)&1)===1;
      for(let i=0;i<6;i++)o[i][8]=b(i);o[7][8]=b(6);o[8][8]=b(7);o[8][7]=b(8);
      for(let i=9;i<15;i++)o[8][14-i]=b(i);
      for(let i=0;i<8;i++)o[8][size-1-i]=b(i);
      for(let i=8;i<15;i++)o[size-15+i][8]=b(i);
      o[size-8][8]=true;return o;
    }
    function penalty(g){
      let p=0;const cols=g[0].map((_,x)=>g.map(r=>r[x]));
      for(const lines of[g,cols])for(const row of lines){let run=0,prev=null;for(const c of row){if(c===prev)run++;else{if(run>=5)p+=run-2;run=1;prev=c}}if(run>=5)p+=run-2}
      for(let y=0;y<size-1;y++)for(let x=0;x<size-1;x++){const c=g[y][x];if(c===g[y][x+1]&&c===g[y+1][x]&&c===g[y+1][x+1])p+=3}
      let dark=0;g.forEach(r=>r.forEach(c=>{if(c)dark++}));
      p+=Math.floor(Math.abs(dark*20-size*size*10)/(size*size))*10;return p;
    }
    let best=null,bp=Infinity;for(let m=0;m<8;m++){const g=withMask(m),p=penalty(g);if(p<bp){bp=p;best=g}}
    return best;
  }
  function svg(text,border=4){
    const g=make(text),n=g.length+border*2;let path="";
    g.forEach((row,y)=>row.forEach((c,x)=>{if(c)path+=`M${x+border},${y+border}h1v1h-1z`}));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
  }
  return{make,svg,dataUrl:t=>"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg(t))};
})();

// ---------- Backup route: public message relays ----------
// Some phones (often on mobile data) can't connect straight to the laptop. They use a free
// public relay instead. Each phone agrees a secret key with the laptop first, so the relay
// only ever carries scrambled messages. Two relays are used in case one is down.
const RELAYS=["wss://broker.emqx.io:8084/mqtt","wss://broker.hivemq.com:8884/mqtt"];
const relayTopic=code=>"mlt-xmas-game/"+code;
const relayOpts=()=>({clientId:"mlt"+Math.random().toString(36).slice(2,14),connectTimeout:12000,reconnectPeriod:3000,keepalive:30,clean:true});
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const ECDH={name:"ECDH",namedCurve:"P-256"};
const makeKeys=async()=>{const k=await crypto.subtle.generateKey(ECDH,false,["deriveKey"]);return{priv:k.privateKey,pub:b64(await crypto.subtle.exportKey("raw",k.publicKey))}};
const sharedKey=async(priv,pub)=>crypto.subtle.deriveKey({name:"ECDH",public:await crypto.subtle.importKey("raw",unb64(pub),ECDH,false,[])},priv,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
const seal=async(key,obj)=>{const iv=crypto.getRandomValues(new Uint8Array(12));return{iv:b64(iv),d:b64(await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(JSON.stringify(obj))))}};
const unseal=async(key,m)=>JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:unb64(m.iv)},key,unb64(m.d))));

// Laptop side. handle(msg) returns the answer; onStatus(true/false) says if any relay is up.
function RelayHost(code,handle,onStatus){
  const top=relayTopic(code),keys=new Map(),up=new Set(),mine=makeKeys(); let clients=[],stopped=false;
  if(typeof mqtt==="undefined"||!crypto.subtle)return{stop(){}};
  clients=RELAYS.map((url,n)=>{
    const c=mqtt.connect(url,relayOpts());
    c.on("connect",()=>c.subscribe(top+"/h",e=>{if(!e&&!stopped){up.add(n);onStatus(true)}}));
    c.on("close",()=>{up.delete(n);if(!stopped)onStatus(up.size>0)});
    c.on("error",()=>{});
    c.on("message",async(t,raw)=>{
      try{
        if(raw.length>8000)return;
        const m=JSON.parse(raw.toString()),pid=String(m.p||""); if(!/^[a-z0-9]{8,40}$/.test(pid))return;
        const reply=o=>{if(!stopped)c.publish(top+"/p/"+pid,JSON.stringify(o))};
        if(m.k){
          const old=keys.get(pid);
          if(!old||old.pub!==m.k){if(keys.size>300)keys.delete(keys.keys().next().value);keys.set(pid,{pub:m.k,key:await sharedKey((await mine).priv,m.k)})}
          return reply({k:(await mine).pub});
        }
        const k=keys.get(pid); if(!k)return reply({reset:1});      // laptop was refreshed: say hello again
        reply(await seal(k.key,handle(await unseal(k.key,m))));
      }catch(e){}
    });
    return c;
  });
  return{stop(){stopped=true;clients.forEach(c=>{try{c.end(true)}catch(e){}})}};
}

// Phone side. onOpen() once the laptop answers; onMsg(answer) for each reply.
function RelayPhone(code,onOpen,onMsg){
  const top=relayTopic(code),pid=Math.random().toString(36).slice(2).padEnd(10,"0")+Date.now().toString(36),mine=makeKeys();
  let key=null,via=null,stopped=false,clients=[];
  if(typeof mqtt==="undefined"||!crypto.subtle)return{stop(){},send(){throw new Error("no relay")}};
  const hello=async c=>{const k=(await mine).pub;if(!stopped&&c.connected)c.publish(top+"/h",JSON.stringify({p:pid,k}))};
  clients=RELAYS.map(url=>{
    const c=mqtt.connect(url,relayOpts());
    c.on("connect",()=>c.subscribe(top+"/p/"+pid,()=>{if(!key)hello(c)}));
    c.on("error",()=>{});
    c.on("message",async(t,raw)=>{
      try{
        const m=JSON.parse(raw.toString()); if(stopped)return;
        if(m.reset){key=null;via=null;return hello(c)}
        if(m.k){if(key)return;const k=await sharedKey((await mine).priv,m.k);if(key||stopped)return;key=k;via=c;return onOpen()}
        if(key)onMsg(await unseal(key,m));
      }catch(e){}
    });
    return c;
  });
  const again=setInterval(()=>{if(!key)clients.forEach(hello)},2500);
  return{
    stop(){stopped=true;clearInterval(again);clients.forEach(c=>{try{c.end(true)}catch(e){}})},
    async send(msg){if(!key||!via)throw new Error("not ready");const c=via,s=await seal(key,msg);c.publish(top+"/h",JSON.stringify({p:pid,...s}))}
  };
}
