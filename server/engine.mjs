// FeltLab online table engine: pure functions, no I/O. Runs in Deno (edge function) and Node (tests).
// Public state S goes to every player; secret D (deck + hole cards) never leaves the server
// except a player's own two cards and the cards shown at showdown.
export const ACT_MS = 25000;      // time to act
export const NEXT_MS = 5000;      // pause between hands
const BASE = 15;
const POS = {9:['BTN','SB','BB','UTG','UTG+1','MP','LJ','HJ','CO'],8:['BTN','SB','BB','UTG','UTG+1','LJ','HJ','CO'],7:['BTN','SB','BB','UTG','LJ','HJ','CO'],6:['BTN','SB','BB','UTG','HJ','CO'],5:['BTN','SB','BB','HJ','CO'],4:['BTN','SB','BB','CO'],3:['BTN','SB','BB'],2:['BTN','BB']};

function straightTop(m0){const m=(m0<<1)|((m0>>12)&1);for(let hi=13;hi>=4;hi--){if(((m>>(hi-4))&31)===31)return hi-1;}return -1;}
function score(cat,ks){let s=cat;for(let i=0;i<5;i++)s=s*BASE+(ks[i]!==undefined&&ks[i]>=0?ks[i]+1:0);return s;}
export function eval7(cards){
  const rc=new Array(13).fill(0),sm=[0,0,0,0],sc=[0,0,0,0];let mask=0;
  for(const c of cards){const r=c>>2,s=c&3;rc[r]++;sm[s]|=1<<r;sc[s]++;mask|=1<<r;}
  let fs=-1;for(let s=0;s<4;s++)if(sc[s]>=5)fs=s;
  if(fs>=0){const st=straightTop(sm[fs]);if(st>=0)return score(8,[st]);}
  let quad=-1;const trips=[],pairs=[],singles=[];
  for(let r=12;r>=0;r--){if(rc[r]===4)quad=r;else if(rc[r]===3)trips.push(r);else if(rc[r]===2)pairs.push(r);else if(rc[r]===1)singles.push(r);}
  if(quad>=0){let k=-1;for(let r=12;r>=0;r--)if(r!==quad&&rc[r]>0){k=r;break;}return score(7,[quad,k]);}
  if(trips.length>=2||(trips.length===1&&pairs.length>=1)){const t=trips[0];const p=trips.length>=2?Math.max(trips[1],pairs.length?pairs[0]:-1):pairs[0];return score(6,[t,p]);}
  if(fs>=0){const ks=[];for(let r=12;r>=0&&ks.length<5;r--)if(sm[fs]&(1<<r))ks.push(r);return score(5,ks);}
  const st=straightTop(mask);if(st>=0)return score(4,[st]);
  if(trips.length===1)return score(3,[trips[0],singles[0],singles[1]]);
  if(pairs.length>=2){const k=Math.max(singles.length?singles[0]:-1,pairs.length>2?pairs[2]:-1);return score(2,[pairs[0],pairs[1],k]);}
  if(pairs.length===1)return score(1,[pairs[0],singles[0],singles[1],singles[2]]);
  return score(0,singles.slice(0,5));
}
export const catOf = s => Math.floor(s/Math.pow(BASE,5));

// unbiased crypto shuffle (Fisher-Yates + rejection sampling)
export function cryptoInt(n){const lim=Math.floor(0x100000000/n)*n;const b=new Uint32Array(1);let x;do{crypto.getRandomValues(b);x=b[0];}while(x>=lim);return x%n;}
export function shuffledDeck(){const a=[...Array(52).keys()];for(let i=51;i>0;i--){const j=cryptoInt(i+1);const t=a[i];a[i]=a[j];a[j]=t;}return a;}

export class GameError extends Error{constructor(code){super(code);this.code=code;}}
const fail = c => { throw new GameError(c); };

export function newTable({code,name,sb,bb,seats,minBuy,maxBuy,pub,owner}){
  return {v:1,code,name,sb,bb,minBuy,maxBuy,pub:!!pub,owner,seats:Array(seats).fill(null),button:-1,handNo:0,hand:null,nextAt:0,ev:0};
}
const seated = S => S.seats.map((p,i)=>p?i:-1).filter(i=>i>=0);
const eligible = S => S.seats.map((p,i)=>p&&p.stack>0&&!p.sitOut&&!p.leaving?i:-1).filter(i=>i>=0);
export const seatOf = (S,pid) => S.seats.findIndex(p=>p&&p.pid===pid);
const handLive = S => S.hand && !S.hand.done;
const inHand = (S,s) => handLive(S) && S.hand.order.includes(s);

function nextFrom(list,s,n){for(let i=1;i<=n;i++){const k=(s+i)%n;if(list.includes(k))return k;}return -1;}

// ---- seating & money (each returns payouts: [{pid,delta}] that the caller applies to wallets atomically)
export function sit(S,pid,name,seat,buy){
  if(seatOf(S,pid)>=0) fail('already_seated');
  if(!(seat>=0&&seat<S.seats.length)) fail('bad_seat');
  if(S.seats[seat]) fail('seat_taken');
  if(!(Number.isInteger(buy)&&buy>=S.minBuy&&buy<=S.maxBuy)) fail('bad_buyin');
  S.seats[seat]={pid,name:String(name).slice(0,20),stack:buy,sitOut:false,leaving:false,misses:0};
  S.ev++;
  return [{pid,delta:-buy}];
}
export function rebuy(S,pid,amt){
  const s=seatOf(S,pid);if(s<0) fail('not_seated');
  const pl=S.seats[s];
  if(inHand(S,s)) fail('in_hand');
  if(!(Number.isInteger(amt)&&amt>0&&pl.stack+amt<=S.maxBuy)) fail('bad_buyin');
  pl.stack+=amt;pl.sitOut=false;pl.misses=0;S.ev++;
  return [{pid,delta:-amt}];
}
export function setSitOut(S,pid,v){const s=seatOf(S,pid);if(s<0) fail('not_seated');S.seats[s].sitOut=!!v;if(!v)S.seats[s].misses=0;S.ev++;return [];}
export function leave(S,D,pid,now){
  const s=seatOf(S,pid);if(s<0) return [];
  const pl=S.seats[s];
  if(inHand(S,s)){
    pl.leaving=true;
    const p=S.hand.p[s];
    if(!p.folded){ if(S.hand.toAct===s) return doAct(S,D,s,{type:'fold',force:true},now); p.folded=true;p.last='Fold';log(S,s,'fold');afterFold(S,D,now);}
    S.ev++;return cleanup(S,now);
  }
  S.seats[s]=null;S.ev++;if(S.stats)delete S.stats[pid];
  return pl.stack>0?[{pid,delta:pl.stack}]:[];
}

// ---- dealing
export function maybeStart(S,now){
  if(handLive(S)) return null;
  if(now<S.nextAt) return null;
  const el=eligible(S);if(el.length<2) return null;
  const n=S.seats.length;
  S.button=nextFrom(el,S.button<0?n-1:S.button,n);
  const order=[];let k=S.button;do{order.push(k);k=nextFrom(el,k,n);}while(k!==S.button);
  const m=order.length,labels=POS[m]||POS[9];
  const deck=shuffledDeck();
  const holes={};order.forEach((s,i)=>{holes[s]=[deck[i],deck[i+m]];});
  const board=deck.slice(2*m,2*m+5);
  S.handNo++;
  const H={no:S.handNo,order,pos:{},board:[],street:0,cur:0,lastRaise:S.bb,p:{},toAct:null,deadline:0,log:[],done:false,winners:[],shown:{},sb:S.sb,bb:S.bb,
    rp:0,opener:null,pfr:null,flopBettor:null,stealer:null,checks:[[],[],[],[]],f:{}};
  order.forEach((s,i)=>{H.pos[s]=labels[i];H.p[s]={pid:S.seats[s].pid,bet:0,total:0,folded:false,allIn:false,acted:false,full:false,last:'',start:S.seats[s].stack,vol:false};H.f[s]={};});
  H.btn=order[0];H.sbSeat=m===2?order[0]:order[1];H.bbSeat=m===2?order[1]:order[2];
  const put=(s,a0)=>{const pl=S.seats[s];const a=Math.min(a0,pl.stack);pl.stack-=a;H.p[s].bet+=a;H.p[s].total+=a;if(pl.stack===0)H.p[s].allIn=true;return a;};
  const a1=put(H.sbSeat,S.sb),a2=put(H.bbSeat,S.bb);
  H.p[H.sbSeat].last='SB';H.p[H.bbSeat].last='BB';
  H.cur=Math.max(a1,a2,S.bb);
  S.hand=H;S.ev++;
  const D={no:S.handNo,holes,board};
  H.toAct=findNext(H,H.bbSeat);
  let pays=[];
  if(H.toAct===null){endStreet(S,D,now);pays=cleanup(S,now);} else H.deadline=now+ACT_MS;
  return {D,pays};
}
const idx=(H,s)=>H.order.indexOf(s);
const needs=(H,p)=>!p.folded&&!p.allIn&&(!p.acted||p.bet<H.cur);
function findNext(H,from){const i0=idx(H,from);const n=H.order.length;for(let i=1;i<=n;i++){const s=H.order[(i0+i)%n];if(needs(H,H.p[s]))return s;}return null;}
export const potTotal = H => H.order.reduce((a,s)=>a+H.p[s].total,0);
const liveCount = H => H.order.filter(s=>!H.p[s].folded).length;
export function legal(S,s){
  const H=S.hand,p=H.p[s],pl=S.seats[s];
  const toCall=Math.min(H.cur-p.bet,pl.stack);
  const others=H.order.some(o=>o!==s&&!H.p[o].folded&&!H.p[o].allIn);
  const maxTo=p.bet+pl.stack;
  const minTo=Math.min(maxTo,H.cur===0?H.bb:H.cur+H.lastRaise);
  return {toCall,canCheck:toCall===0,canRaise:!p.full&&maxTo>H.cur&&others,minTo,maxTo};
}
function log(S,s,a,x){S.hand.log.push(x==null?[S.hand.street,s,a]:[S.hand.street,s,a,x]);if(S.hand.log.length>80)S.hand.log.shift();}

export function act(S,D,pid,a,now){
  if(!handLive(S)) fail('no_hand');
  const s=seatOf(S,pid);if(s<0) fail('not_seated');
  if(S.hand.toAct!==s) fail('not_your_turn');
  S.seats[s].misses=0;
  return doAct(S,D,s,a,now);
}
function doAct(S,D,s,a,now){
  const H=S.hand,p=H.p[s],pl=S.seats[s],L=legal(S,s);
  let t=a&&a.type;
  if(!['fold','check','call','raise'].includes(t)) fail('bad_action');
  if(t==='fold'&&L.canCheck&&!a.force)t='check';
  if(t==='check'&&!L.canCheck) fail('cannot_check');
  if(t==='call'&&L.toCall===0)t='check';
  if(t==='raise'&&!L.canRaise) fail('cannot_raise');
  track(S,H,s,t,L);
  if(t==='check')H.checks[H.street].push(s);
  if(H.street===0&&(t==='call'||t==='raise'))p.vol=true;
  if(t==='raise'){if(H.street===0){H.rp++;if(H.rp===1)H.opener=s;H.pfr=s;}else if(H.street===1&&H.cur===0&&H.flopBettor===null)H.flopBettor=s;}
  if(t==='fold'){p.folded=true;p.last='Fold';log(S,s,'fold');}
  else if(t==='check'){p.last='Check';log(S,s,'check');}
  else if(t==='call'){const x=L.toCall;pl.stack-=x;p.bet+=x;p.total+=x;if(pl.stack===0)p.allIn=true;p.last=p.allIn?'All-in':'Call';log(S,s,'call',x);}
  else{
    let to=Math.round(Number(a.to));if(!Number.isFinite(to)) fail('bad_amount');
    if(to>=L.maxTo)to=L.maxTo;else if(to<L.minTo) fail('raise_too_small');
    const x=to-p.bet,prev=H.cur;pl.stack-=x;p.bet=to;p.total+=x;if(pl.stack===0)p.allIn=true;
    const inc=to-prev;
    if(inc>=H.lastRaise){H.lastRaise=inc;for(const o of H.order)if(o!==s){H.p[o].acted=false;H.p[o].full=false;}}
    else for(const o of H.order)if(o!==s)H.p[o].acted=false; // short all-in: others must respond but cannot re-raise if they already acted
    H.cur=to;p.last=p.allIn?'All-in':(prev===0&&H.street>0?'Bet':'Raise');log(S,s,prev===0&&H.street>0?'bet':'raise',to);
  }
  p.acted=true;p.full=true;S.ev++;
  if(liveCount(H)===1){finishFold(S);return cleanup(S,now);}
  const nx=findNext(H,s);
  if(nx!==null){H.toAct=nx;H.deadline=now+ACT_MS;}else endStreet(S,D,now);
  return cleanup(S,now);
}
// a player folded out of turn (left the table)
function afterFold(S,D,now){const H=S.hand;if(liveCount(H)===1){finishFold(S);return;}
  if(H.toAct!==null&&!needs(H,H.p[H.toAct])){const nx=findNext(H,H.toAct);if(nx!==null){H.toAct=nx;H.deadline=now+ACT_MS;}else endStreet(S,D,now);}
  else if(H.toAct===null) endStreet(S,D,now);
}
function endStreet(S,D,now){
  const H=S.hand;
  for(const s of H.order){const p=H.p[s];p.bet=0;p.acted=false;p.full=false;if(!p.folded&&!p.allIn)p.last='';}
  H.cur=0;H.lastRaise=H.bb;
  const canAct=H.order.filter(s=>!H.p[s].folded&&!H.p[s].allIn).length;
  if(H.street===3){showdown(S,D);return;}
  if(canAct<=1){if(H.street===0)for(const x of H.order)if(!H.p[x].folded){H.f[x].sawF=1;st(S,H,x,'flops');}H.board=D.board.slice(0,5);H.street=3;H.runout=true;showdown(S,D);return;}
  H.street++;H.board=D.board.slice(0,H.street+2);
  if(H.street===1)for(const x of H.order)if(!H.p[x].folded){H.f[x].sawF=1;st(S,H,x,'flops');}
  H.toAct=findNext(H,H.order[0]);
  if(H.toAct===null) endStreet(S,D,now); else H.deadline=now+ACT_MS;
}
function refund(S){const H=S.hand;const arr=H.order.map(s=>H.p[s].total).sort((a,b)=>b-a);
  const top=H.order.find(s=>H.p[s].total===arr[0]);
  if(arr.length>1&&arr[0]>arr[1]){const d=arr[0]-arr[1];H.p[top].total-=d;S.seats[top].stack+=d;}}
function finishFold(S){const H=S.hand;refund(S);const w=H.order.find(s=>!H.p[s].folded);const pot=potTotal(H);S.seats[w].stack+=pot;
  H.winners=[{seat:w,amt:pot}];H.done=true;H.toAct=null;H.deadline=0;H.pot=pot;finishStats(S,H);}
function showdown(S,D){
  const H=S.hand;refund(S);H.sd=true;H.pot=potTotal(H);
  const live=H.order.filter(s=>!H.p[s].folded);
  const vals={};for(const s of live){vals[s]=eval7(D.holes[s].concat(H.board));H.shown[s]=D.holes[s].slice();}
  const levels=[...new Set(H.order.map(s=>H.p[s].total).filter(x=>x>0))].sort((a,b)=>a-b);
  let prev=0;const pots=[];
  for(const Lv of levels){let x=0;for(const s of H.order){const c=H.p[s].total;x+=Math.min(c,Lv)-Math.min(c,prev);}
    const el=live.filter(s=>H.p[s].total>=Lv);
    if(pots.length&&(el.length===0||pots[pots.length-1].el.join()===el.join()))pots[pots.length-1].amt+=x;else pots.push({amt:x,el});prev=Lv;}
  const won={};
  for(const pot of pots){const el=pot.el.length?pot.el:live;const best=Math.max(...el.map(s=>vals[s]));
    // odd chips go to the first winner left of the button
    const ws=H.order.slice(1).concat(H.order[0]).filter(s=>el.includes(s)&&vals[s]===best);
    const share=Math.floor(pot.amt/ws.length);let rem=pot.amt-share*ws.length;
    for(const w of ws){const a=share+(rem>0?1:0);if(rem>0)rem--;S.seats[w].stack+=a;won[w]=(won[w]||0)+a;}}
  H.cats={};for(const s of live)H.cats[s]=catOf(vals[s]);
  H.winners=Object.keys(won).map(s=>({seat:+s,amt:won[s]}));
  H.pots=pots.map(p=>p.amt);
  H.done=true;H.toAct=null;H.deadline=0;
  for(const x of live){st(S,H,x,'sd');if(won[x])st(S,H,x,'wsd');}
  finishStats(S,H);
}
// after a hand ends: pay out leavers, sit out busted players, schedule the next deal
function cleanup(S,now){
  if(!S.hand||!S.hand.done||S.hand.cleaned) return [];
  S.hand.cleaned=true;const pays=[];
  S.seats.forEach((pl,i)=>{if(!pl)return;
    if(pl.leaving){if(pl.stack>0)pays.push({pid:pl.pid,delta:pl.stack});S.seats[i]=null;if(S.stats)delete S.stats[pl.pid];return;}
    if(pl.misses>=2)pl.sitOut=true;
    if(pl.stack===0)pl.sitOut=true;});
  S.nextAt=now+NEXT_MS;S.ev++;
  return pays;
}
// ---- player stats, counted the way HUDs and ClubGG count them.
// S.stats[pid] holds this table's numbers; H.delta holds this hand's increments for the lifetime record.
export const STAT_KEYS=['hands','vpip','pfr','limps','ccOpp','cc','tbOpp','tb','f3Opp','f3','fb4','stOpp','stl','fsOpp','fs','cbOpp','cb','tcOpp','tc','fcOpp','fc','xrOpp','xr','flops','sd','wsd','wwsf','agg','calls','pfo','net','nbb'];
function st(S,H,s,k,n=1){const pid=H.p[s].pid;const d=(H.delta=H.delta||{})[pid]||(H.delta[pid]={});d[k]=(d[k]||0)+n;}
function track(S,H,s,t,L){
  const f=H.f[s],inc=k=>st(S,H,s,k),isCall=t==='call'&&L.toCall>0;
  if(H.street===0){
    if(!f.first){const pos=H.pos[s],noneIn=H.rp===0&&!H.order.some(o=>o!==s&&H.p[o].vol);
      if(noneIn&&(pos==='CO'||pos==='BTN'||pos==='SB')){inc('stOpp');if(t==='raise'){inc('stl');H.stealer=s;}}
      if(H.rp===1&&H.stealer!==null&&H.stealer===H.opener&&(s===H.bbSeat||s===H.sbSeat)){inc('fsOpp');if(t==='fold')inc('fs');}
      f.first=true;
      if(H.rp===0&&isCall&&s!==H.bbSeat)inc('limps');
      if(H.rp===1){inc('tbOpp');if(t==='raise')inc('tb');if(s!==H.bbSeat){inc('ccOpp');if(isCall)inc('cc');}}}
    if(H.rp===2&&H.opener===s&&!f.f3){f.f3=true;inc('f3Opp');if(t==='fold')inc('f3');if(t==='raise')inc('fb4');}
    if((isCall||t==='raise')&&!f.vpip){f.vpip=true;inc('vpip');}
    if(t==='raise'&&!f.pfr){f.pfr=true;inc('pfr');}
  }else{
    if(t==='raise')inc('agg');else if(isCall)inc('calls');else if(t==='fold')inc('pfo');
    if(H.street===1){
      if(H.pfr===s&&!f.cbDone&&H.cur===0){f.cbDone=true;inc('cbOpp');if(t==='raise')inc('cb');}
      if(H.pfr!==null&&H.pfr!==s&&!f.fcDone&&H.flopBettor===H.pfr&&H.cur>0){f.fcDone=true;inc('fcOpp');if(t==='fold')inc('fc');}
      if(!f.xrDone&&H.cur>0&&H.checks[1].includes(s)){f.xrDone=true;inc('xrOpp');if(t==='raise')inc('xr');}
    }
    if(H.street===2&&!f.tcDone&&H.pfr===s&&H.flopBettor===s&&H.cur===0){f.tcDone=true;inc('tcOpp');if(t==='raise')inc('tc');}
  }
}
function finishStats(S,H){
  for(const s of H.order){st(S,H,s,'hands');if(H.f[s].sawF&&H.winners.some(w=>w.seat===s))st(S,H,s,'wwsf');
    const pl=S.seats[s];const d=(pl?pl.stack:0)-H.p[s].start;st(S,H,s,'net',d);st(S,H,s,'nbb',Math.round(d/H.bb*100)/100);}
  S.stats=S.stats||{};
  for(const pid in H.delta){const a=S.stats[pid]||(S.stats[pid]={});for(const k in H.delta[pid])a[k]=Math.round(((a[k]||0)+H.delta[pid][k])*100)/100;}
}
// timeouts: anyone may call this; it only does something once the clock has run out
export function tick(S,D,now){
  let pays=[];
  if(handLive(S)&&S.hand.toAct!==null&&now>=S.hand.deadline){
    const s=S.hand.toAct;const pl=S.seats[s];pl.misses=(pl.misses||0)+1;
    const L=legal(S,s);
    pays=doAct(S,D,s,{type:L.canCheck?'check':'fold'},now);
    return {pays,changed:true,D:null};
  }
  const r=maybeStart(S,now);
  return r?{pays:r.pays,changed:true,D:r.D}:{pays,changed:false,D:null};
}
// what a given player may see
export function viewFor(S){return S;} // public state already contains nothing secret
