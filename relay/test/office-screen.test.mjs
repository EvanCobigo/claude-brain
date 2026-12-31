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
test("opening scrambles and fades in place, while closing returns to the latest monitor",()=>{
  for(const closing of [false,true]){
    const w=700,h=560,top=72,{row,pad}=g.tubeGrid(h,top,24);
    const children=Array.from({length:12},(_,i)=>({textContent:"ABC",offsetLeft:0,offsetTop:pad+i*row}));
    const calls=[],frames=[],screen={clientWidth:w,clientHeight:h,appendChild(){}};
    const d=load(),ctx=d.ctx;
    const monitor={frame:{image:{pixels:"clicked"}}};
    let tick,removed=false;
    const spam=[];
    const out={scale(){},fillRect(){},measureText:()=>({width:10}),
      drawImage:(image,...args)=>frames.push([image.pixels,...args,out.globalAlpha]),
      fillText:(ch,x,y)=>calls.push([x,y])};
    let main=true;
    Object.assign(ctx,{getComputedStyle:()=>({fontFamily:"monospace",fontSize:"18px"}),
      requestAnimationFrame:f=>{tick=f;},cancelAnimationFrame(){}});
    ctx.document.getElementById=id=>id==="offpop"?screen:{offsetLeft:10,offsetTop:top,children};
    ctx.document.createElement=()=>{
      const canvas={style:{},remove(){removed=true;},setAttribute(){}};
      const c=main?out:{fillRect(){},fillText:(...args)=>spam.push(args),drawImage:img=>canvas.pixels=img.pixels};
      main=false;canvas.getContext=()=>c;return canvas;
    };
    d.get("OFF").pop={monitor,row};
    d.get("bootScreen")(closing);
    if(!closing) assert.equal(out.globalAlpha,1);
    monitor.frame={image:{pixels:"latest"}};
    if(!closing) {
      for(const t of [150,300,450,599]) tick(t);
      assert.equal(removed,false);
      assert.equal(frames.length,5);
      for(const [i,[image,sx,sy,sw,sh,x,y,width,height,alpha]] of frames.entries()){
        assert.equal(image,"clicked");
        assert.deepEqual([sx,sy,sw,x,y,width,height],[1.5,1.5,253,0,0,w,h]);
        assert.equal(alpha,1-([0,150,300,450,599][i]/600)**2);
      }
      assert.equal(spam.length,4*91);
      assert.ok(spam.some(([ch])=>/^[A-Z]$/.test(ch)));
      for(const [i,[ch,x,y]] of spam.entries()){
        assert.match(ch,/^[A-Z0-9]$/);
        assert.deepEqual([x,y],spam[i%91].slice(1));
      }
      tick(600);
      assert.equal(removed,true);
      assert.equal(calls.length,0);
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
