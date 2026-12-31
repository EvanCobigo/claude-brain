import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D=load(),g=D.get("({monitorPlane,glassSize,tubeGrid,frameAt,OTEL,MOUSE,mouseAt,TYPE_LONG,OROOM,OKEYS,paperCorners})");
test("the whole terminal fits the glass except on an upright phone",()=>{
  for(const ratio of [1.2,1.75]){
    const plane=g.monitorPlane({id:"boss",key:"sample",f:g.frameAt(0,0,0,1)},[[0,0,0],[ratio,0,0],[ratio,1,0],[0,1,0]]);
    for(const [w,h,phone] of [[1400,900,false],[844,390,true],[390,740,true]]){
      const size=g.glassSize(plane.ratio,w,h,phone);
      assert.ok(size.font>=(phone?15:18));
      if(w<h) assert.equal(size.width,w);
      else assert.ok(Math.abs(size.ratio-ratio)<1e-6 && size.width/ratio<h);
    }
  }
});
test("digit splits stop at the measured menu resolution",()=>{
  const grids=D.get("bootGrids");
  assert.deepEqual(grids(68,15).map(a=>a.join()).join(" "), "13,7 26,14 52,14 68,14 68,15");
  for(const [x,y] of [[21,8],[74,22],[103,32],[36,6]]) {
    const steps=grids(x,y);
    assert.deepEqual([...steps.at(-1)],[x,y]);
    for(let i=1;i<steps.length;i++) {
      assert.ok(steps[i][0]<=2*steps[i-1][0] && steps[i][1]<=2*steps[i-1][1]);
    }
  }
});
test("opening splits the clicked frame into digits then resolves menu text, closing restores the latest frame",()=>{
  for(const closing of [false,true]){
    const w=700,h=560,top=72,{row,pad}=g.tubeGrid(h,top,24);
    const children=Array.from({length:12},(_,i)=>({textContent:"ABC",offsetLeft:0,offsetTop:pad+i*row}));
    const calls=[],frames=[],screen={clientWidth:w,clientHeight:h,appendChild(){}};
    const d=load(),ctx=d.ctx;
    const monitor={frame:{image:{pixels:"clicked"}}};
    let tick,removed=false;
    const out={scale(){},fillRect(){},measureText:()=>({width:10}),
      drawImage:(image,...args)=>frames.push([image.pixels,...args,out.globalAlpha]),
      fillText:(ch,x,y)=>calls.push([x,y,ch])};
    let main=true;
    Object.assign(ctx,{getComputedStyle:()=>({fontFamily:"monospace",fontSize:"18px"}),
      requestAnimationFrame:f=>{tick=f;},cancelAnimationFrame(){}});
    ctx.document.getElementById=id=>id==="offpop"?screen:{offsetLeft:10,offsetTop:top,clientWidth:520,clientHeight:pad+14*row,children};
    ctx.document.createElement=()=>{
      const canvas={style:{},remove(){removed=true;},setAttribute(){}};
      const c=main?out:{drawImage:img=>canvas.pixels=img.pixels};
      main=false;canvas.getContext=()=>c;return canvas;
    };
    d.get("OFF").pop={monitor,row};
    d.get("bootScreen")(closing);

    monitor.frame={image:{pixels:"latest"}};
    if(!closing) {
      assert.equal(frames[0][0],"clicked");
      assert.deepEqual(frames[0].slice(5,9),[0,0,w,h]);
      const at=t=>{calls.length=0;tick(t);return calls;};
      for(const [ms,count] of [[170,4*91],[350,8*91],[360,52*14]]) {
        assert.equal(at(ms).length,count);
        assert.ok(calls.every(([x,y,ch])=>/^\d$/.test(ch) && x>=0 && x<w && y>=0 && y<h));
        assert.equal(new Set(calls.map(([x,y])=>x+","+y)).size,count);
      }
      assert.ok(at(600).every(([,,ch])=>/^[A-Z]$/.test(ch)));
      assert.equal(at(1159).length,36);
      for(const [i,[x,y,ch]] of calls.entries()){
        assert.equal(ch,"ABC"[i%3]);
        assert.equal(x,15+i%3*10);
        assert.equal(y,top+pad+(Math.floor(i/3)+.5)*row);
      }
      assert.equal(removed,false);
      tick(1160);
      assert.equal(removed,true);
      continue;
    }
    for(const t of [150,340,560,850,1150,1400,1500]) tick(t);
    const snapshot=frames.slice(-7);
    assert.equal(snapshot.length,7);
    for(const [i,[image,sx,sy,sw,sh,x,y,width,height,alpha]] of snapshot.entries()){
      assert.equal(image,"latest");
      assert.deepEqual([sx,sw,x,y,width,height,alpha],[1.5,253,0,i*80,w,80,1]);
      assert.ok(Math.abs((sy-1.5)/sh-i)<1e-6);
    }
    assert.ok(calls.length>36);
    for(const [i,[,y]] of calls.entries()) assert.equal(y,calls[i%36][1]);
    for(const [,sx,sy,sw,sh,x,y] of frames) assert.ok(Math.abs(y/80-(sy-1.5)/sh)<1e-6);
    for(const y of [120,200,280,360]) assert.ok(calls.some(q=>Math.abs(q[1]-y)<1e-6));
  }
});
test("flat hand sheets have four coplanar corners and stacks only crumple on toss",()=>{
  for(const k of [.3,.9,1]){
    const sheet=g.paperCorners(.105*k,.1485*k);
    assert.ok(sheet.every(([x,y,z])=>y===0 && Math.abs(x)===.105*k));
    assert.ok(g.paperCorners(.105*k,.1485*k,.5).some(([,y])=>y!==0));
  }
});
test("the boss phone clears the mouse and palm throughout the stroke and stays within reach",()=>{
  const [x,,z]=g.OTEL.boss,seat=g.OROOM.boss.spots[0];
  assert.ok(Math.hypot(x-seat.a,z-seat.b)<.7);
  for(let seed=0;seed<20;seed++) for(let t=0;t<g.TYPE_LONG;t+=.03){
    const m=g.mouseAt(seed,t);
    assert.ok(x-.15>g.OKEYS.boss[0]+g.MOUSE.x+m.x+Math.max(.075,g.MOUSE.w));
  }
});
