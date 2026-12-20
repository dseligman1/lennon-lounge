// 2026-12-20: whenever anyone can bet, they can use the Algo (pre-match or in-play).
const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  harness = require("./app-harness.cjs"),
  base = require("../backups/2026-10-26.json");

// Every gameweek settled except G, whose normal betting is open and in-play market is empty.
function setup() {
  const h = harness(base);
  h.run(`render=()=>{};lastToast='';toast=(m)=>{lastToast=m;};bosh=()=>{};S.audit=[];
    G=gw('gw_74');S.gameweeks.forEach(x=>{if(x!==G)x.status='settled';});
    G.status='open';delete G.normalOff;G.deadline=Date.now()+86400000;
    OWN=G.matches.find(m=>m.home===me.id||m.away===me.id);
    close=()=>{G.deadline=Date.now()-1000;};
    market=(extra={})=>({revision:'r1',status:'published',publishedAt:Date.now()-1000,cutoff:Date.now()+600000,blockedReasons:[],source:{fetchedAt:Date.now(),warnings:[]},forecast:{teams:{}},
      matches:Object.fromEntries(G.matches.map((m,i)=>[m.id,{id:m.id,home:m.home,away:m.away,odds:{home:1.5+i/10,draw:14,away:i===1?null:2.4},suspended:i===0}])),...extra});
    live=(m)=>{inPlayState[G.id]={published:m};db.ref=()=>({once:async()=>({val:()=>structuredClone({published:m})}),set:async()=>{},update:async()=>{},push:()=>({set:async()=>{}}),on(){},off(){}});};
    document.getElementById=(id)=>id==='algoStake'?{value:'5'}:document.createElement('div');`);
  return h;
}

test("in-play Algo: exact live prices, no suspended or OFF picks, own-team rule kept", () => {
  const h = setup();
  h.run("close();live(market());bad=[];sizes=new Set()");
  h.run(`for(let i=0;i<300;i++){const b=genAlgoBet(S,me.id,'inplay');sizes.add(b.n);
    if(b.mode!=='inplay'||b.n<2||inPlayBetError({gwId:b.gwId,legs:b.legs,inplay:true})||slipViolatesIntegrity(b.legs,me.id)
      ||new Set(b.legs.map(l=>l.matchId)).size!==b.n||b.odds!==algoPrice(b.legs.map(l=>l.odds),S.settings)
      ||b.odds<=Math.max(...b.legs.map(l=>l.odds))) bad.push(b);}`);
  assert.equal(h.run("bad.length"), 0, h.run("JSON.stringify(bad[0])"));
  assert.ok(h.run("sizes.size") > 2);
});

test("pre-match Algo still mirrors the board; the tab decides when both are open, else it uses whatever is", () => {
  const h = setup();
  const mode = (p) => h.run(`(genAlgoBet(S,me.id,'${p}')||{}).mode`);
  assert.equal(mode("inplay"), "pre", "only pre-match open");
  assert.ok(h.run("Array.from({length:200},()=>genAlgoBet(S,me.id,'pre')).every(b=>b.n>=2&&!officialOddsCheck({...b,effOdds:b.odds,algo:true},S).flagged)"));
  h.run("live(market())");
  assert.equal(mode("pre"), "pre");
  assert.equal(mode("inplay"), "inplay");
  h.run("close()");
  assert.equal(mode("pre"), "inplay", "only in-play open");
  h.run("live(market({cutoff:Date.now()-1}))");
  assert.equal(h.run("genAlgoBet(S,me.id,'pre')"), null);
});

test("one pick left is offered as a single at its published price", () => {
  const h = setup();
  h.run("close();M=G.matches.find(m=>m!==OWN);live(market({matches:{[M.id]:{id:M.id,home:M.home,away:M.away,odds:{home:1.4,draw:null,away:null},suspended:false}}}))");
  assert.equal(h.run("genAlgoBet(S,me.id,'pre').n"), 1);
  assert.equal(h.run("genAlgoBet(S,me.id,'pre').odds"), 1.4);
});

test("short prices never multiply out to less than one leg on its own", () => {
  const h = setup();
  h.run("close();m=market();Object.values(m.matches).forEach(x=>x.odds={home:1.1,draw:null,away:null});live(m)");
  assert.equal(h.run("Array.from({length:100},()=>genAlgoBet(S,'nobody','inplay')).every(b=>b.n===1?b.odds===1.1:b.odds>1.1)"), true);
});

test("placing an in-play Algo bet: flagged in-play, current cutoff, approvable, no double tap", async () => {
  const h = setup();
  h.run("close();live(market());spinAlgo();before=S.bets.length;algoCurrent.legs.forEach(l=>l.marketCutoff=1)");
  await h.run("Promise.all([placeAlgoBet(),placeAlgoBet()])");
  assert.equal(h.run("S.bets.length"), h.run("before") + 1, h.run("lastToast"));
  const bet = h.run("S.bets.at(-1)");
  assert.equal(bet.inplay, true);
  assert.equal(bet.algo, true);
  assert.equal(bet.legs[0].marketCutoff, h.run("inPlayState[G.id].published.cutoff"));
  assert.equal(h.run("LennonInPlay.acceptError(S.bets.at(-1),G)"), null);
  assert.equal(h.run("algoCurrent"), null);
});

test("prices that move after the spin can't be placed, from the card or the slip", async () => {
  const h = setup();
  h.run("close();live(market());spinAlgo();before=S.bets.length;held=algoCurrent;acceptAlgo();algoCurrent=held;live(market({revision:'r2'}))");
  await h.run("placeAlgoBet()");
  await h.run("placeBundle(0)");
  assert.equal(h.run("S.bets.length"), h.run("before"));
  assert.ok(h.run("lastToast").includes("Spin again"));
  assert.ok(h.run("vAlgoZone()").includes("Spin again for current prices"));
  assert.ok(h.run("vSlip()").includes("Spin again for current prices"));
  assert.equal(h.run("slipBundles.length"), 1);
});

test("the Algo is on the In-Play tab and on Home while in-play is open, and says when betting is closed", () => {
  const h = setup();
  h.run("close();live(market());inPlayBoard=()=>'';builderSec='inplay'");
  assert.ok(h.run("vBuilder()").includes("Using live in-play odds"));
  assert.ok(h.run("vHome()").includes("pwSpinAlgo()"));
  h.run("live(null);builderSec='pre';pwCoupon='algo'");
  assert.ok(h.run("vBuilder()").includes("Betting is closed right now"));
  assert.ok(!h.run("vHome()").includes("pwSpinAlgo()"));
});
