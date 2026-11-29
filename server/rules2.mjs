import * as E from './engine.mjs';
const S=E.newTable({code:'B',name:'',sb:10,bb:20,seats:3,minBuy:50,maxBuy:10000});
E.sit(S,'a','a',0,2000);E.sit(S,'b','b',1,90);E.sit(S,'c','c',2,2000);
const r=E.tick(S,null,0);const D=r.D,H=S.hand;const pid=s=>S.seats[s].pid;
console.log(H.pos,'toAct',pid(H.toAct));
E.act(S,D,pid(H.toAct),{type:'raise',to:60},0);           // a BTN raises 60
let L=E.legal(S,H.toAct);console.log(pid(H.toAct),L);
E.act(S,D,pid(H.toAct),{type:'raise',to:L.maxTo},0);      // b SB all-in 90 (short raise of 30)
L=E.legal(S,H.toAct);console.log(pid(H.toAct),'canRaise',L.canRaise,'(should be true: c has not acted)');
E.act(S,D,pid(H.toAct),{type:'call'},0);                 // c calls 90
L=E.legal(S,H.toAct);console.log(pid(H.toAct),'canRaise',L.canRaise,'(should be false: short all-in does not reopen)','toCall',L.toCall);
