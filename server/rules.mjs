import * as E from './engine.mjs';
const ok=(c,m)=>{if(!c){console.log('FAIL',m);process.exitCode=1;}else console.log('ok',m);};
let now=0;
// heads-up
let S=E.newTable({code:'A',name:'',sb:10,bb:20,seats:6,minBuy:100,maxBuy:10000});
E.sit(S,'a','a',0,2000);E.sit(S,'b','b',3,2000);
let r=E.tick(S,null,now),D=r.D,H=S.hand;
ok(H.toAct===H.btn&&H.sbSeat===H.btn,'HU button is SB and acts first');
E.act(S,D,S.seats[H.btn].pid,{type:'call'},now);
ok(H.toAct===H.bbSeat,'BB gets option');
E.act(S,D,S.seats[H.bbSeat].pid,{type:'check'},now);
ok(H.street===1&&H.toAct===H.bbSeat&&H.board.length===3,'postflop BB first');
// min-raise rules, 3-handed
S=E.newTable({code:'B',name:'',sb:10,bb:20,seats:3,minBuy:100,maxBuy:10000});
E.sit(S,'a','a',0,2000);E.sit(S,'b','b',1,150);E.sit(S,'c','c',2,2000);
r=E.tick(S,null,now);D=r.D;H=S.hand;
const pidAt=s=>S.seats[s].pid;
let s0=H.toAct;let L=E.legal(S,s0);ok(L.minTo===40,'min open raise 2x');
E.act(S,D,pidAt(s0),{type:'raise',to:60},now);
let s1=H.toAct;L=E.legal(S,s1);ok(L.minTo===100,'min reraise = 60+40');
try{E.act(S,D,pidAt(s1),{type:'raise',to:80},now);ok(false,'too small raise rejected');}catch(e){ok(e.code==='raise_too_small','too small raise rejected');}
// short-stack all-in that is not a full raise
console.log('stacks',S.seats.map(p=>p.stack),'toAct',H.toAct,'pos',H.pos);
// play: whoever has 150 stack shoves when their turn
let guard=0;while(!H.done&&guard++<20){const s=H.toAct;const pl=S.seats[s];L=E.legal(S,s);
  if(pl.pid==='b'){E.act(S,D,'b',{type:'raise',to:L.maxTo},now);console.log('b shoves to',L.maxTo);}
  else if(H.street===0){if(L.canRaise&&!H.p[s].full){E.act(S,D,pl.pid,{type:'call'},now);}else{console.log(pl.pid,'canRaise',L.canRaise,'toCall',L.toCall);E.act(S,D,pl.pid,{type:'call'},now);}}
  else E.act(S,D,pl.pid,{type:'check'},now);}
ok(H.done,'hand finished');
console.log('winners',H.winners,'pots',H.pots);
