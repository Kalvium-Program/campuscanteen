import { chromium } from 'playwright';
const U=process.argv[2]||'http://localhost:5173/';
let pass=0, fail=0; const ok=(c,m)=>{c?pass++:fail++;console.log((c?'PASS ':'FAIL ')+m)};
const b=await chromium.launch(); const errs=[];
const mk=async()=>{const c=await b.newContext({viewport:{width:1360,height:900}});const p=await c.newPage();p.on('pageerror',e=>errs.push(e.message));return p};
const nick=()=>'T'+Math.random().toString(36).slice(2,8);
const join=async(p,n)=>{await p.goto(U);await p.fill('#nick',n);await p.click('#jf button');await p.waitForSelector('.dish')};
const done=async p=>(await p.locator('.win').count())?4:p.locator('.mp.done').count();

// 1 fresh user starts with 0 missions
const p=await mk(); await join(p,nick());
ok(await done(p)===0,'fresh join: 0 missions done'); ok(await p.locator('.win').count()===0,'fresh join: no win banner'); ok(await p.locator('.learn').count()===0,'fresh join: no learn card');
ok((await p.locator('.chip.wal').innerText()).includes('300'),'wallet starts at 300');

// 2 STALE STATE regression: poison old localStorage keys, then join a new user
await p.evaluate(()=>{localStorage.setItem('cc.missions.v1',JSON.stringify({order:1,refresh:1,board:1,fail:1}));localStorage.setItem('cc.missions.v2.none',JSON.stringify({order:1,refresh:1,board:1,fail:1}))});
await p.click('[data-act=logout]'); await p.waitForSelector('#jf'); await p.fill('#nick',nick()); await p.click('#jf button'); await p.waitForSelector('.dish');
ok(await done(p)===0,'stale localStorage does not leak into a new join');
// leaving and rejoining resets
// 3 mission 1: order
await p.locator('.dish:has-text("Masala Dosa") [data-inc]').click(); await p.locator('.dish:has-text("Masala Chai") [data-inc]').click();
await p.click('[data-act=place]'); await p.waitForSelector('.step .no >> nth=8');
ok(await done(p)===1,'mission 1 completes only after a real order');
ok((await p.locator('.chip.wal').innerText()).includes('225'),'wallet 300 -> 225');
ok(await p.locator('.step').count()===9,'order shows 9 steps'); ok(await p.locator('.step .out').count()===9,'every step has a plain-English outcome');
ok((await p.locator('.out').allInnerTexts()).some(t=>/Wallet went from ₹300 to ₹225/.test(t)),'wallet outcome text correct');
ok(await p.locator('.learn').count()===1,'learn card shows after mission');
// 4 visiting tabs must NOT complete mission 2
await p.click('[data-tab=orders]'); await p.waitForSelector('.feed li');
ok(await done(p)===1,'opening My orders WITHOUT reloading does not complete mission 2');
ok((await p.locator('.feed li').first().innerText()).includes('Masala Dosa'),'order listed with items');
// 5 mission 2: real reload
await p.click('[data-tab=menu]'); await p.waitForSelector('.dish');
await p.click('[data-act=reload]'); await p.waitForSelector('.dish'); ok(await done(p)===1,'still 1 after reload (needs to open My orders)');
await p.click('[data-tab=orders]'); await p.waitForSelector('.feed li'); ok(await done(p)===2,'mission 2 completes after reload + My orders');
ok((await p.locator('.chip.wal').innerText()).includes('225'),'wallet persisted after reload');
// 6 mission 3
await p.click('[data-tab=board]'); await p.waitForSelector('.stats'); ok(await done(p)===3,'mission 3 completes on Live board');
ok(+(await p.locator('.stat b').first().innerText())>=1,'board counts orders');
// 7 mission 4: refusal
await p.click('[data-tab=menu]'); await p.waitForSelector('.dish');
await p.click('[data-act=failcart]'); await p.click('[data-act=place]'); await p.waitForSelector('.verdict.bad');
ok(await done(p)===4,'mission 4 completes on refused order'); ok(await p.locator('.win').count()===1,'win banner after 4');
ok(/wallet can never go below/.test(await p.locator('.verdict.bad').innerText()),'refusal explains the rule');
ok(await p.locator('.step.undone').count()>=2,'rolled-back writes are marked undone');
ok((await p.locator('.chip.wal').innerText()).includes('225'),'wallet unchanged after refused order');
// 8 progress survives reload for same user
await p.reload(); await p.waitForSelector('.dish'); ok(await done(p)===4,'same user keeps progress after reload');
// 9 leave then rejoin = clean
await p.click('[data-act=logout]'); await p.waitForSelector('#jf'); await p.fill('#nick',nick()); await p.click('#jf button'); await p.waitForSelector('.dish');
ok(await done(p)===0,'leave + rejoin starts at 0 missions');
// 10 reset data + topup
await p.click('[data-tab=orders]'); await p.waitForSelector('.empty');
await p.locator('.dish').first().isVisible();
// 11 limits & multi-user shared board
const q=await mk(); await join(q,nick()); await q.locator('.dish:has-text("Brownie") [data-inc]').click();
for(let i=0;i<7;i++) await q.locator('.dish:has-text("Brownie") [data-inc]').click(); await q.click('[data-act=place]'); await q.waitForSelector('.verdict');
const r=await mk(); await join(r,nick()); const left=await r.locator('.dish:has-text("Brownie") .meta').innerText();
ok(/\d+ left today/.test(left)||/sold out/.test(left),'stock limit visible: '+left.replace(/\n/g,' '));
await r.click('[data-tab=board]'); await r.waitForSelector('.stats'); ok(await r.locator('.feed li').count()>=1,'second user sees first user\'s orders (shared DB)');
// 12 duplicate nickname handled
const n=nick(); const a1=await mk(); await join(a1,n); const a2=await mk(); await join(a2,n);
ok((await a2.locator('.chip').nth(1).innerText()).includes('#'),'duplicate nickname gets a suffix instead of failing');
// 13 mobile
const m=await mk(); await m.setViewportSize({width:390,height:844}); await join(m,nick());
ok(await m.locator('[data-act=xray]').isVisible(),'mobile: X-ray button visible');
ok(await m.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'mobile: no horizontal overflow');
// 14 X-ray toggle
await p.click('[data-act=xray]'); ok(await p.locator('.xray').count()===0,'X-ray can be turned off');
ok(errs.length===0,'no JS errors '+JSON.stringify(errs));
console.log(`\n${pass} passed, ${fail} failed`); await b.close(); process.exit(fail?1:0);
