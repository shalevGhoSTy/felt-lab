import * as E from './engine.mjs';
let now=1e6;const rnd=n=>Math.floor(Math.random()*n);
let hands=0,sds=0,errs={},multiway=0,sidepots=0;
for(let t=0;t<400;t++){
  const seats=[2,6,9][rnd(3)],bb=[20,100,500][rnd(3)];
  const S=E.newTable({code:'T',name:'x',sb:bb/2,bb,seats,minBuy:bb*20,maxBuy:bb*200,pub:true,owner:'p0'});
  let D=null;const wallet={};const P=[...Array(12)].map((_,i)=>'p'+i);P.forEach(p=>wallet[p]=bb*1000);
  const apply=pays=>{for(const x of pays){wallet[x.pid]+=x.delta;if(wallet[x.pid]<0)throw new Error('neg wallet');}};
  const total=()=>Object.values(wallet).reduce((a,b)=>a+b,0)+S.seats.reduce((a,p)=>a+(p?p.stack:0),0)+(S.hand&&!S.hand.done?E.potTotal(S.hand):0);
  const T0=total();
  for(let step=0;step<3000;step++){
    now+=rnd(3)?100:30000;
    const r=Math.random();const pid=P[rnd(P.length)];
    try{
      if(r<0.08){apply(E.sit(S,pid,pid,rnd(seats),bb*(20+rnd(181))));}
      else if(r<0.10){apply(E.leave(S,D,pid,now));}
      else if(r<0.12){apply(E.rebuy(S,pid,bb*(1+rnd(50))));}
      else if(r<0.13){apply(E.setSitOut(S,pid,Math.random()<0.5));}
      else if(r<0.45){const o=E.tick(S,D,now);apply(o.pays);if(o.D){D=o.D;hands++;}}
      else if(S.hand&&!S.hand.done&&S.hand.toAct!=null){
        const s=S.hand.toAct;const L=E.legal(S,s);const q=Math.random();const p=S.seats[s].pid;
        let a;if(q<0.2)a={type:'fold'};else if(q<0.6)a={type:'call'};else if(q<0.65)a={type:'check'};else a={type:'raise',to:q<0.8?L.minTo:q<0.9?L.maxTo:L.minTo+rnd(Math.max(1,L.maxTo-L.minTo))};
        apply(E.act(S,D,p,a,now));
      }
    }catch(e){if(!(e instanceof E.GameError))throw e;errs[e.code]=(errs[e.code]||0)+1;}
    if(total()!==T0){console.log(JSON.stringify(S.hand),wallet);throw new Error('chips not conserved at step '+step);}
    const H=S.hand;
    if(H&&!H.done){
      if(H.toAct==null)throw new Error('live hand without actor');
      const p=H.p[H.toAct];if(p.folded||p.allIn)throw new Error('folded/allin to act');
      if(H.board.length!==[0,3,4,5][H.street])throw new Error('board size');
      if(H.order.length!==new Set(H.order).size)throw new Error('dup order');
    }
    if(H&&H.done&&!H.counted){H.counted=1;if(H.sd){sds++;if(Object.keys(H.shown).length>2)multiway++;if(H.pots&&H.pots.length>1)sidepots++;}
      const won=H.winners.reduce((a,w)=>a+w.amt,0);if(won!==H.pot)throw new Error('pot mismatch '+won+' '+H.pot);}
    for(const pl of S.seats)if(pl&&pl.stack<0)throw new Error('neg stack');
  }
  // everyone leaves: all chips back to wallets
  for(const p of P){try{apply(E.leave(S,D,p,now));}catch(e){}}
  for(let i=0;i<50;i++){now+=30000;const o=E.tick(S,D,now);apply(o.pays);if(o.D)D=o.D;for(const p of P)apply(E.leave(S,D,p,now));}
  if(S.seats.some(x=>x))throw new Error('seats not empty after leaving');
  if(Object.values(wallet).reduce((a,b)=>a+b,0)!==T0)throw new Error('wallet total off');
}
console.log({hands,sds,multiway,sidepots,errs});
