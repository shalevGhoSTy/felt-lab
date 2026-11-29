import * as E from './engine.mjs';
let now=0;const S=E.newTable({code:'X',name:'',sb:10,bb:20,seats:6,minBuy:400,maxBuy:100000});
const P=['a','b','c','d','e','f'];P.forEach((p,i)=>E.sit(S,p,p,i,20000));let D=null,hands=0;
const rnd=n=>Math.floor(Math.random()*n);
while(hands<20000){now+=6000;const o=E.tick(S,D,now);if(o.D){D=o.D;hands++;}
  while(S.hand&&!S.hand.done){const s=S.hand.toAct,L=E.legal(S,s),q=Math.random();let a=q<0.25?{type:'fold'}:q<0.65?{type:'call'}:{type:'raise',to:L.canRaise?L.minTo+rnd(Math.max(1,(L.maxTo-L.minTo)/4)):0};if(a.type==='raise'&&!L.canRaise)a={type:'call'};E.act(S,D,S.seats[s].pid,a,now);}
  for(const pl of S.seats)if(pl.stack<2000)E.rebuy(S,pl.pid,20000-pl.stack);}
let bad=0;for(const pid in S.stats){const x=S.stats[pid];const chk=(c,m)=>{if(!c){bad++;console.log(pid,m);}};
  chk(x.vpip<=x.hands,'vpip');chk(x.pfr<=x.vpip,'pfr');chk(x.sd<=x.flops,'sd');chk(x.wsd<=x.sd,'wsd');chk(x.wwsf<=x.flops,'wwsf');chk(x.tb<=x.tbOpp,'tb');chk(x.cb<=x.cbOpp,'cb');chk(x.fc<=x.fcOpp,'fc');chk(x.stl<=x.stOpp,'stl');chk(x.fs<=x.fsOpp,'fs');chk(x.xr<=x.xrOpp,'xr');chk(x.tc<=x.tcOpp,'tc');}
const sumNet=Object.values(S.stats).reduce((a,x)=>a+x.net,0);
const a=S.stats.a,pc=(n,d)=>(n/d*100).toFixed(1)+'%';
console.log('hands',a.hands,'VPIP',pc(a.vpip,a.hands),'PFR',pc(a.pfr,a.hands),'3bet',pc(a.tb,a.tbOpp),'steal',pc(a.stl,a.stOpp),'cbet',pc(a.cb,a.cbOpp),'WTSD',pc(a.sd,a.flops),'W$SD',pc(a.wsd,a.sd),'xr',pc(a.xr,a.xrOpp));
console.log('violations',bad,'sum of net across players',sumNet,'(0 = chips conserved)');
