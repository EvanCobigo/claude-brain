import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { load } from "./harness.mjs";
import { fights } from "./mesh.mjs";

const setup=()=>load().get(`({officePlan,officeShell,officeSigns,officeBays,interiorBays,
  officeOptions,wallOccupancy,shaper,COMPANY,NOTICE_COPY,interiorLot,interiorAmount,
  O_RED,O_YOU,O_FILE,O_CLAUDE,OC,OB,dialMillis,hhmmss,signOf,SIGNS,surfacePreset})`);
function building(g,n=4){
  const P=g.officePlan(Array.from({length:n},(_,i)=>({id:"NeverPrint"+i,repo:"Hidden"+i,k:i,n:i,desks:2,more:{}})));
  g.officeShell(g.shaper(),P);
  return P;
}
function contents(g,P){
  const m=g.shaper(),spots=g.wallOccupancy(P);
  g.officeBays(m,P,spots);
  return Buffer.from(m.d.buffer,0,m.n*48);
}
test("stationery and cupboard positions survive reload and ignore sessions",()=>{
  const g=setup(),p=building(g),h=setup(),q=building(h);
  const a=contents(g,p);
  assert.ok(a.length);
  assert.equal(a.equals(contents(g,p)),true);
  assert.equal(a.equals(contents(h,q)),true);
  for(const k of g.SIGNS.at.keys()) assert.doesNotMatch(k,/NeverPrint|Hidden/);
  const bays=g.interiorBays(p,g.wallOccupancy(p)), rate=bays.filter(b=>b.variant).length/bays.length;
  assert.ok(rate>.09 && rate<.32,String(rate));
  assert.equal(new Set(g.NOTICE_COPY.map(x=>x.join(" "))).size,12);
  assert.ok(bays.length>=24);
  assert.equal(g.surfacePreset("Auto","iPhone"),"Low");
  for(const detail of ["Low","Off"]){
    g.officeOptions.surface=detail;
    assert.equal(contents(g,p).length,0);
  }
});
const overlaps=([x,z,X,Z],[a,b,A,B])=>x<A&&X>a&&z<B&&Z>b;
test("the hall installations leave seats, through routes, signs, doors and one another clear",()=>{
  const g=setup();
  for(const n of [1,4,9]){
    const p=building(g,n),m=g.shaper(), occupied=[];
    const by=new Map(p.suites.map(s=>[s.id,{id:s.id,start:1,no:1,project:s.id,branch:"test"}]));
    g.officeSigns(m,p,{by,desks:new Map(),occupied});
    const {fixed,decor}=occupied[0];
    for(const [i,q] of decor.entries()){
      if(q.kind!=="notice" || q.bounds[1][0]!==.025) continue;
      for(const other of [...fixed,...decor.slice(0,i)]) assert.ok(q.bounds.some(([a,b],j)=>
        a>=other.bounds[j][1] || b<=other.bounds[j][0]),other.kind);
      const [[x,X],,[z,Z]]=q.bounds;
      for(const b of p.house.blocks) assert.ok(!overlaps([x,z,X,Z],b));
      for(const {at:[a,,b]} of p.house.uses) assert.ok(!overlaps([x,z,X,Z],[a-.28,b-.28,a+.28,b+.28]));
      for(const {b:[a,b,c,d]} of p.halls) assert.ok(!overlaps([x,z,X,Z],[a+.3,b+.3,c-.3,d-.3]));
    }
    const counter=p.house.blocks.find(([x,z])=>Math.abs(x-2.649)<.001 && Math.abs(z-p.core[3]-.052)<.001);
    assert.ok(counter);
    for(const b of p.house.blocks) if(b!==counter)assert.ok(!overlaps(b,counter));
    const bays=g.shaper();g.officeBays(bays,p,g.wallOccupancy(p));
    const bad=fights(bays);
    assert.equal(bad.length,0,JSON.stringify(bad[0]));
    for(let i=0;i<bays.n*12;i+=12){
      if(bays.d[i+9]===20)continue; // atlas coordinates
      for(const color of [g.O_RED,g.O_YOU,g.O_FILE,g.O_CLAUDE,g.OC.suit,g.OC.suitSub,g.OB.blue])
        assert.ok(color.some((v,k)=>Math.abs(v-bays.d[i+6+k])>.01));
    }
  }
});
test("only the hands drift, pause and race",()=>{
  const {dialMillis,hhmmss}=setup(), t=1700000000000;
  assert.equal(dialMillis(t,87,0,false),t);
  assert.notEqual(dialMillis(t,5),dialMillis(t,6));
  assert.equal(dialMillis(10000,7),dialMillis(20000,7));
  assert.equal(dialMillis(10000,7,230)-dialMillis(10000,7),230000);
  assert.notEqual(dialMillis(t+1800000,5)-dialMillis(t,5),1800000);
  assert.equal(hhmmss(t/1000),new Intl.DateTimeFormat("en-US",{hour:"numeric",minute:"2-digit",second:"2-digit",hour12:true}).format(new Date(t)));
});
test("even the most faded print keeps 4.5:1 contrast",()=>{
  const g=setup(), rgb=s=>s.slice(1).match(/../g).map(x=>parseInt(x,16)/255);
  const lum=c=>c.reduce((l,v,i)=>l+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4),0);
  for(let i=0;i<=16;i++){
    const faded=s=>rgb(s).map((v,j)=>v+( [.88,.84,.71][j]-v)*i/100);
    assert.ok((lum(faded(g.COMPANY.paper))+.05)/(lum(faded(g.COMPANY.ink))+.05)>=4.5);
  }
});

test("Chrome links the actual surface, gap, PBR, camera and halo variants",()=>{
  const src=fs.readFileSync(new URL("../src/viewer.html",import.meta.url),"utf8").replace(/\r\n/g,"\n");
  const sources=src.slice(src.indexOf("const VS = `#version 300 es"),src.indexOf("#endif`;\n  // the halos")+8);
  const factory=src.slice(src.indexOf("const ask = (just"),src.indexOf("function prepare(just"));
  const get=load().get(`(()=>{ ${sources} const begin=(...pair)=>pair; ${factory} return ask; })()`);
  const pairs=[];
  for(const detail of [0,1,2]) for(const pbr of [false,true]) for(const custom of [false,true])
    for(const gap of [false,true]) pairs.push(get(false,gap,pbr,custom,detail));
  for(const gap of [false,true]) for(const custom of [false,true]) pairs.push(get(true,gap,false,custom,0));
  for(const [,fragment] of pairs) assert.doesNotMatch(fragment,/finishSurface|float fleck/);
  assert.match(pairs[23][1],/if\(carpet<\.5\) shine\+=cut/);
  assert.doesNotMatch(pairs[0][1],/^#define SURFACE/m);
  assert.match(pairs[23][1],/^#define FINE/m);
  function compile(pairs){
    try{
      const gl=document.createElement("canvas").getContext("webgl2");
      for(const [vs,fs] of pairs){
        const program=gl.createProgram();
        for(const [type,text] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
          const shader=gl.createShader(type);
          gl.shaderSource(shader,text);gl.compileShader(shader);
          if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
          gl.attachShader(program,shader);gl.deleteShader(shader);
        }
        gl.linkProgram(program);
        if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
        gl.deleteProgram(program);
      }
      document.body.textContent="linked "+pairs.length;
    }catch(e){document.body.textContent="error "+e.message;}
  }
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"office-shaders-"));
  try{
    const file=path.join(dir,"link.html");
    fs.writeFileSync(file,`<!doctype html><body><script>(${compile})(${JSON.stringify(pairs)})</script>`);
    const chrome=process.env.CHROME_BIN || (process.platform==="win32" ? path.join(process.env.ProgramFiles,"Google/Chrome/Application/chrome.exe") :
      process.platform==="darwin"?"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome":"google-chrome");
    const r=spawnSync(chrome,["--headless","--no-first-run","--disable-background-networking","--enable-unsafe-swiftshader","--user-data-dir="+dir,"--dump-dom",pathToFileURL(file).href],
      {encoding:"utf8",timeout:900000,windowsHide:true,maxBuffer:4e6});
    if(r.error)throw r.error;
    assert.ok(r.stdout.includes("<body>linked 28</body>"),r.stdout.slice(0,260)+r.stderr.slice(-150));
  }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});}
});
