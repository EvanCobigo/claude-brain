import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D=load(),g=D.get("({monitorPlane,glassSize,tubeGrid,frameAt,OTEL,CALL_ROLL,MOUSE,mouseAt,TYPE_LONG,OROOM,OKEYS,paperCorners})");
test("the whole terminal fits the glass except on an upright phone",()=>{
  for(const ratio of [1.2,1.75]){
    const plane=g.monitorPlane({id:"boss",key:"sample",f:g.frameAt(0,0,0,1)},[[0,0,0],[ratio,0,0],[ratio,1,0],[0,1,0]]);
    for(const [w,h,phone] of [[1400,900,false],[844,390,true],[390,740,true]]){
      const size=g.glassSize(plane.ratio,w,h,phone);
      assert.ok(size.font>=(phone?17:20));
      if(w<h) assert.equal(size.width,w);
      else assert.ok(Math.abs(size.ratio-ratio)<1e-6 && size.width/ratio<h);
    }
  }
});
test("the glass bows out slightly with a flat rim and rounded-square contours",()=>{
  const n=129, map=D.get("glassMap")(n);
  const dx=(x,y)=>5*(map[4*(y*n+x)]/255-.5);
  assert.ok(Math.abs(dx(64,64))<.02 && Math.abs(dx(128,64))<.02);
  assert.ok(dx(96,64)<-1 && dx(32,64)>1);
  assert.ok(Math.abs(dx(96,96))>Math.abs(dx(96,64))*.9);
  for(let i=0;i<map.length;i+=4) assert.ok(Math.abs(5*(map[i]/255-.5))<1.65);
});
test("one split fills the measured menu grid before the digits resolve",()=>{
  for(const [cols,rows] of [[52,14],[67,13],[31,9]]){
    const w=700,h=560,top=72,{row,pad}=g.tubeGrid(h,top,24);
    const children=Array.from({length:Math.min(rows,12)},(_,i)=>({textContent:"ABC",offsetLeft:0,offsetTop:pad+i*row}));
    const classes=new Set(),calls=[],frames=[],screen={classList:{add:x=>classes.add(x),remove:x=>classes.delete(x)},clientWidth:w,clientHeight:h,appendChild(){}};
    const d=load(),ctx=d.ctx;
    const field=new Float32Array(91*3);
    d.get("drawField")({fillText(){}},8,1.5,240,205,null,[62,248,152],2,false,78,false,field);
    const monitor={frame:{image:{pixels:"clicked"},field}};
    let tick,removed=false;
    const out={scale(){},clearRect(){},measureText:()=>({width:10}),
      drawImage:(image,...args)=>frames.push([image.pixels,...args,out.globalAlpha]),
      fillText:(ch,x,y)=>calls.push([x,y,ch])};
    let main=true;
    Object.assign(ctx,{getComputedStyle:()=>({fontFamily:"monospace",fontSize:"18px",paddingTop:pad+"px"}),
      requestAnimationFrame:f=>{tick=f;},cancelAnimationFrame(){}});
    ctx.document.getElementById=id=>id==="offpop"?screen:{offsetLeft:10,offsetTop:top,clientWidth:cols*10+3,clientHeight:pad+rows*row,children};
    ctx.document.createElement=()=>{
      const canvas={style:{},remove(){removed=true;},setAttribute(){}};
      const c=main?out:{drawImage:img=>canvas.pixels=img.pixels};
      main=false;canvas.getContext=()=>c;return canvas;
    };
    d.get("OFF").pop={monitor,row,grid:{height:rows}};
    d.get("bootScreen")();
    assert.equal(frames[0][0],"clicked");
    assert.deepEqual(frames[0].slice(5,9),[0,0,w,h]);
    const at=t=>{calls.length=0;tick(t);return calls;};
    assert.ok(classes.has("booting"));
    assert.equal(at(120).length,0);
    const digit=String(field[0]), x=(field[1]-1.5)*w/253;
    field.fill(0);
    at(141);
    assert.equal(calls[0][2],digit);
    assert.ok(Math.abs(calls[0][0]-x)<.01);
    for(const ms of [200,400,660]) {
      assert.equal(at(ms).length,cols*rows);
      assert.ok(calls.every(([x,y,ch])=>/^\d$/.test(ch) && x>=0 && x<w && y>=0 && y<h));
      assert.equal(new Set(calls.map(([x,y])=>x+","+y)).size,cols*rows);
    }
    for(const [i,[x,y]] of calls.entries()){
      assert.equal(x,15+i%cols*10);
      assert.equal(y,top+pad+(Math.floor(i/cols)+.5)*row);
    }
    assert.ok(at(950).every(([,,ch])=>/^[A-Z]$/.test(ch)));
    assert.equal(at(1619).length,children.length*3);
    for(const [i,[x,y,ch]] of calls.entries()){
      assert.equal(ch,"ABC"[i%3]);
      assert.equal(x,15+i%3*10);
      assert.equal(y,top+pad+(Math.floor(i/3)+.5)*row);
    }
    assert.equal(removed,false);
    tick(1620);
    assert.ok(!classes.has("booting"));
    assert.equal(removed,true);
  }
});
test("the monitor closes immediately without a popup transition",()=>{
  const d=load(), screen={hidden:false,classList:{remove(){},add(){assert.fail("exit animation");}}};
  d.ctx.document.getElementById=()=>screen;
  d.ctx.requestAnimationFrame=()=>assert.fail("exit frame");
  d.get("OFF").pop={first:{kind:"screen"}};
  d.get("officeShut")();
  assert.equal(screen.hidden,true);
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
  assert.ok(Math.hypot(x-seat.a-g.CALL_ROLL.right,z-seat.b)<.7);
  for(let seed=0;seed<20;seed++) for(let t=0;t<g.TYPE_LONG;t+=.03){
    const m=g.mouseAt(seed,t);
    assert.ok(x-.15>g.OKEYS.boss[0]+g.MOUSE.x+m.x+Math.max(.075,g.MOUSE.w));
  }
});
