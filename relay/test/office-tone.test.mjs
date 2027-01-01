import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { load } from "./harness.mjs";

const source = fs.readFileSync(new URL("../src/viewer.html", import.meta.url), "utf8");
const setup = () => load().get(`({ officePlan, officeGlow, officeKelvin, officeExposure, officeOptions,
  officeSamples, cameraMotion, lampMotion, cameraStrength, surveillance, officeCustomShader,
  LAMP_SWING, LAMP_RATE, LAMP_SPREAD, OC, O_YOU, O_RED, officeBeat })`);
const plan = (g, n) => g.officePlan(Array.from({length:n}, (_, i) =>
  ({id:"s"+i, repo:"repo"+i, k:i, n:i, desks:i ? 3 : 2, more:{}})));

test("room keys survive reload, repacking and growth, including shared rooms", () => {
  function readings(g,n) {
    const P = plan(g,n), G = g.officeGlow(P), rooms = new Map();
    for (const r of P.rooms.values()) {
      const k = g.officeKelvin(r);
      assert.ok(k >= 3500 && k <= 5200);
      if (!["boss","library","breakroom","testlab"].includes(r.id)) continue;
      const [a,b,c,d] = r.box;
      const i = Math.floor(((a+c)/2-G.x0)/G.S), j = Math.floor(((b+d)/2-G.z0)/G.S);
      const byte = G.d[4*(j*G.w+i)+1];
      assert.equal(byte, Math.round(128 + 126*(k-4350)/850), r.key);
      const seeds = Array.from(P.lamps).filter(q => q.b === r.box).map(q => q.panel);
      assert.ok(seeds.length && seeds.every(Number.isInteger), r.key);
      rooms.set(r.key, [k,byte,seeds]);
    }
    return rooms;
  }
  const g = setup(), before = readings(g,1);
  assert.ok(before.size >= 4);
  assert.deepEqual(readings(setup(),1), before);
  const grown = readings(g,6);
  for (const [key, value] of before) assert.deepEqual(grown.get(key),value);
});

test("independent panel cycles stay below three percent over an hour", () => {
  const { LAMP_SWING, LAMP_RATE, LAMP_SPREAD } = setup();
  assert.match(source, /lampSwing\*sin\(tone\.y/);
  assert.ok(LAMP_SWING > 0 && LAMP_SWING < .03);
  const periods = new Set();
  for (let id=1; id<=96; id++) {
    const rate = LAMP_RATE + LAMP_SPREAD * (id*.34729 % 1);
    periods.add(rate);
    assert.ok(2*Math.PI/rate > 180);
    for (let t=0; t<3600; t+=3)
      assert.ok(Math.abs(LAMP_SWING*Math.sin(t*rate+(id*.618034%1)*2*Math.PI)) < .03);
  }
  assert.equal(periods.size,96);
});

test("exposure settles over two seconds and cannot jump after a pause", () => {
  const {officeExposure} = setup();
  let ev = .14;
  for (let frame=0;frame<120;frame++) {
    const next = officeExposure(ev,1,1/60,0,true);
    assert.ok(next < ev && ev-next < .008);
    ev=next;
  }
  assert.ok(Math.abs(ev+.1152)<.015);
  assert.ok(Math.abs(officeExposure(ev,0,75,3,false)-ev)<.03);
  const still = officeExposure(0,.68,.05,51,true);
  assert.equal(still,0);
  assert.ok(officeExposure(0,.68,.05,51,false)>0);
});

test("camera variation adds no flashes to a pulsing sign", () => {
  const g = setup(), changes = [];
  let hi=0, lo=1, rising=true, ev=0;
  for (let i=0;i<60*90;i++) {
    const t=i/60;
    ev=g.officeExposure(ev, Math.floor(t*4)%2, 1/60,t,false);
    const v=g.officeBeat("a",t,false)*2**ev*(1+g.LAMP_SWING*Math.sin(t*g.LAMP_RATE));
    hi=Math.max(hi,v); lo=Math.min(lo,v);
    if ((rising ? hi-v : v-lo) >= .1) {
      changes.push(i); rising=!rising; hi=lo=v;
      if (changes.length>=6) assert.ok(i-changes.at(-6)>=60);
    }
  }
  assert.ok(changes.length>60);
});

test("motion controls stop noise, fields and panel motion, Low skips sensor work", () => {
  const g=setup(), o=g.officeOptions;
  assert.equal(o.camera,"Recording");
  assert.equal(g.surveillance(),0);
  Object.assign(o,{camera:"Surveillance",motion:"Off"});
  assert.ok(g.surveillance() && g.cameraMotion() && g.lampMotion());
  for (const [motion,noFlicker] of [["On",false],["Off",true]]) {
    Object.assign(o,{motion,noFlicker});
    assert.ok(!g.lampMotion() && !g.cameraMotion());
  }
  assert.match(source,/how.sensor, cameraMotion\(\) \? 1 : 0/);
  assert.match(source,/grain: film && officeOptions.grain && !officeNoFlicker\(\)/);
  Object.assign(o,{quality:"Low",motion:"Off",noFlicker:false});
  assert.equal(g.surveillance(),0);
  assert.equal(g.lampMotion(),false);
});

test("Clean keeps the original fast path", () => {
  const g=setup();
  g.officeOptions.camera="Clean";
  assert.equal(g.cameraStrength(),0);
  assert.equal(g.surveillance(),0);
  assert.equal(g.officeCustomShader(0),false);
  assert.equal(g.officeSamples(null,"SwiftShader"),4);
  assert.equal(g.lampMotion(),false);
});

test("office ink stays at 4.5 to 1 and status colours bypass the recording wash", () => {
  const lum = h => h.match(/[a-f0-9]{2}/g).reduce((s,c,i) => {
    const x = parseInt(c,16)/255;
    return s + [.2126,.7152,.0722][i]*(x<=.04045 ? x/12.92 : ((x+.055)/1.055)**2.4);
  },0);
  for (const name of ["enamel","paper","phosphor"]) {
    const css=source.split("/* "+name+" */")[1].split("}")[0];
    const inks=Object.fromEntries([...css.matchAll(/--(\w+):#([a-f0-9]{6})/g)].map(([,k,c])=>[k,lum(c)+.05]));
    for (const key of ["text","hot","mid","dim","red","c","t","f","y"])
      for (const bg of ["panel","raise","bg"]) assert.ok(Math.max(inks[key]/inks[bg],inks[bg]/inks[key])>=4.5);
  }
  const {OC,O_YOU,O_RED}=setup(), colours=[OC.suit,OC.suitSub,O_YOU,O_RED];
  assert.match(source,/recording.x\*a\*cut\*\(1\.-own\)/);
  for (const c of colours) {
    const hi=Math.max(...c);
    assert.ok((hi-Math.min(...c))/(hi+.04)>=.50);
    for (const b of colours) if(b!==c) assert.ok(Math.hypot(...c.map((v,i)=>v-b[i]))>.2);
  }
});

