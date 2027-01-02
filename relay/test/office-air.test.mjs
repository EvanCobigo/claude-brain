import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

// Record Web Audio connections and automation, including nodes never started.
function lab() {
  const D=load(), nodes=[], timers=[];
  D.ctx.setTimeout=(f,ms)=>timers.push({f,ms});
  const api=D.get("({SOUND,officeOptions,officeSettingsChange,OFFICE_SETTINGS,officeProgramme,officePhrase,roomTone,ventLevel,ceilingFeed})");
  function param(value=1) {
    return {value, events:[],
      setTargetAtTime(v,t,s){this.events.push({v,t,s});this.value=v;},
      setValueAtTime(v){this.value=v;},linearRampToValueAtTime(v){this.value=v;},
      cancelScheduledValues(t){this.events=this.events.filter(e=>e.t<t);}};
  }
  const card={sampleRate:12000,currentTime:0,state:"running",destination:{},
    createBuffer(c,n,sr){const data=Array.from({length:c},()=>new Float32Array(n));
      return {getChannelData:i=>data[i],duration:n/sr};},
    createPeriodicWave(real,imag){return [...imag];}};
  for(const type of ["Gain","BiquadFilter","Convolver","BufferSource","DynamicsCompressor","WaveShaper","Oscillator","StereoPanner"]) {
    card["create"+type]=()=>{
      const n={typeName:type,to:[],connect(b){this.to.push(b);},disconnect(){this.gone=true;},
        setPeriodicWave(w){this.wave=w;}};
      if(type==="Oscillator" || type==="BufferSource") {
        n.start=t=>n.started=t??0;
        n.stop=t=>n.stopped=t??card.currentTime;
      }
      for(const key of ["gain","frequency","Q","pan","playbackRate","threshold","ratio","attack","release","knee"]) n[key]=param();
      nodes.push(n);
      return n;
    };
  }
  const S=api.SOUND, hall={key:"hall",hall:.8,speaker:[-4,-4,4,4]};
  const ear=(t,space=hall)=>{
    card.currentTime=t; S.ear(0,1,0,0,1,x=>x===0?space:hall);
  };
  const all=type=>nodes.filter(n=>n.typeName===type);
  const boot=()=>{assert.ok(S.wake(card));ear(0);S.hum(.8,1,.8);S.mains(1);ear(90);ear(100);};
  return {...api,S,card,nodes,timers,ear,all,boot};
}
const rms=d=>Math.sqrt(d.reduce((s,x)=>s+x*x,0)/d.length);
function route(n) {
  let k=1;
  for(;n;n=n.to?.[0]) if(n.typeName==="Gain" && n.to[0]?.typeName!=="WaveShaper") k*=n.gain.value;
  return k;
}

test("wide ventilation, small rooms, grilles and slow uneven changes",()=>{
  const {boot,ear,all,S,roomTone,ventLevel}=lab();boot();
  const [a,b]=all("BufferSource");
  assert.ok(a.loop && b.loop && a.buffer.duration!==b.buffer.duration);
  const l=a.buffer.getChannelData(0),r=a.buffer.getChannelData(1);
  assert.ok(rms(l)>.05 && rms(l)<.15 && rms(l.map((x,i)=>x-r[i]))>.07, String(rms(l)));
  const P={vents:new Map([[1,{x:0,z:0,up:false}]])};
  const small=roomTone({A:3,B:4,id:"desk"}), far=ventLevel(P,{x:5,z:0},small);
  assert.ok(far<.7 && ventLevel(P,{x:0,z:0},small)>1.15*far);
  for(let i=101;i<850;i++){ear(i);S.hum(.8,0,.8);}
  const times=all("Gain").flatMap(n=>n.gain.events.filter(e=>e.s===6).map(e=>e.t));
  const gaps=times.map((t,i)=>t-(times[i-1]||0));
  assert.ok(gaps.length>=3 && gaps.every(d=>d>=120 && d<=261) && new Set(gaps).size>1);
});

test("hum spectrum after the lamp filter and relative background levels",()=>{
  const {boot,all,officePhrase}=lab();boot();
  const osc=all("Oscillator").find(o=>o.frequency.value===100);
  // Q=.5 lowpass power response, with the fundamental at 100 Hz.
  const power=osc.wave.map((v,i)=>v*v/(1+(i/8)**2)**2);
  const share=power.slice(4).reduce((s,x)=>s+x)/power.reduce((s,x)=>s+x);
  assert.ok(share>.14 && share<.32,share);
  const hum=route(osc)*.5;
  const air=Math.hypot(...all("BufferSource").map(n=>route(n)*rms(n.buffer.getChannelData(0))));
  const piano=all("Oscillator").find(o=>o.wave?.length===6);
  const music=route(piano.to[0].to[0])*officePhrase(0).find(n=>n.part==="keys").level;
  assert.ok(hum>.008 && hum<.014 && air>.001 && air<hum && music>air && music<hum,
    JSON.stringify({hum,air,music}));
});

test("no repeated phrase in 30 minutes of uninterrupted music, bounded rests and preview timing",()=>{
  const {officePhrase,officeProgramme,ceilingFeed}=lab();
  const seen=new Set();
  for(let i=0;i<Math.ceil(1800/8.3);i++) {
    const notes=officePhrase(i), key=JSON.stringify(notes.map(n=>[n.at,n.hz,n.length]));
    assert.ok(!seen.has(key));seen.add(key);
    assert.equal(new Set(notes.map(n=>n.part)).size,3);
  }
  const pauses=[];
  for(let i=0;i<=100;i++) {
    const q=officeProgramme(0,()=>i/100);
    assert.ok(q.end>=180 && q.end<=270);
    pauses.push(q.next-q.end);
  }
  assert.equal(Math.min(...pauses),180);assert.equal(Math.max(...pauses),720);
  const preview=officeProgramme(20,()=>.5,true);
  assert.equal(preview.next-preview.end,60);
  const hall={speaker:[0,0,16,4]};
  assert.equal(ceilingFeed(hall,4,2),1);
  assert.equal(ceilingFeed(hall,12,2),1);
  assert.ok(ceilingFeed(hall,8,2)<.75);
  assert.equal(ceilingFeed({},4,2),0);
  assert.ok(ceilingFeed({...hall,leak:.14},4,2)<.15);
});

test("the ringing phone follows a listener through a door over about a second",()=>{
  const {S,boot,all,ear,roomTone}=lab();boot();
  S.trill(1,1,0);
  const gain=all("BufferSource").at(-1).to[0], before=gain.gain.value;
  const filter=gain.to[0], bright=filter.frequency.value;
  const small=roomTone({key:"desk",id:"desk",A:4,B:4});
  const large=roomTone({id:"breakroom",A:7,B:10});
  assert.ok(small.wet<large.wet && small.cutoff<large.cutoff && small.hall<large.hall);
  ear(100.1,small);
  assert.ok(filter.frequency.value<bright*.4 && gain.gain.value<before*.5);
  for(const p of [filter.frequency,gain.gain]) {
    const {s}=p.events.at(-1);
    assert.ok(1-Math.exp(-1/60/s)<.06 && Math.exp(-1/s)<.05);
  }
});

test("the three sliders affect only their own paths and speech and chimes take precedence",()=>{
  const {S,boot,all,officeSettingsChange,OFFICE_SETTINGS,ear}=lab();boot();
  const paths=[all("BufferSource")[0],all("Oscillator").find(o=>o.frequency.value===100),
    all("Oscillator").find(o=>o.wave?.length===6).to[0].to[0]];
  for(const [j,key] of ["air","lightHum","music"].entries()) {
    const row=OFFICE_SETTINGS.find(r=>r[0]==="Sound" && r[1]===key);
    const before=paths.map(route);assert.ok(before.every(x=>x>0));
    officeSettingsChange(row,-1);
    paths.forEach((p,i)=>assert.ok(Math.abs(route(p)/before[i]-(i===j ? .9:1))<1e-6,key));
  }
  const [air,,music]=paths.map(route);
  S.announce(true);
  assert.ok(route(paths[0])<air*.4 && route(paths[2])<music*.05);
  S.announce(false);S.pa();
  assert.ok(route(paths[2])<music*.12);
  ear(103);assert.ok(route(paths[2])>music*.9);
});

test("combined signals stay below full scale even during compressor attack",()=>{
  const {S,boot,all,card}=lab(); boot();
  S.key(0,1,0);S.print(0,1,0);S.open();S.trill(0,1,0);S.page(0,1,0);S.pa();
  assert.ok(all("BufferSource").length>=8);
  const limiter=all("WaveShaper")[0], curve=limiter.curve;
  assert.equal(limiter.to[0],card.destination);
  const trim=all("Gain").find(n=>n.to.includes(limiter));
  const mix=x=>curve[Math.round((1+Math.max(-1,Math.min(1,x*trim.gain.value)))*(curve.length-1)/2)];
  assert.ok(Math.abs(mix(.5)-.5)<.001);
  const sources=all("BufferSource");
  let peak=0;
  for(let i=0;i<12000;i++) {
    let sum=0;
    for(const s of sources) sum+=s.buffer.getChannelData(0)[i]||0;
    peak=Math.max(peak,Math.abs(mix(sum*1.5)));
  }
  assert.ok(peak>.85 && peak<.95);
  assert.ok(curve.every(x=>Math.abs(x)<.95));
});

test("no graph before activation, no lingering nodes after mute or exit",()=>{
  for(const mute of [true,false]) {
    const {S,boot,ear,nodes,timers,card}=lab();
    ear(1);S.hum(1);S.mains(1);S.pa();assert.equal(nodes.length,0);
    card.currentTime=0;boot();S.key(0,1,0);S.trill(0,1,0);
    assert.ok(nodes.length>40);
    if(mute) S.on=false; else S.rest();
    const n=nodes.length;
    timers.find(q=>q.ms===90).f();
    ear(101);S.hum(1);S.mains(1);S.pa();S.work(20);
    assert.equal(nodes.length,n);
    for(const node of nodes) {
      assert.ok(node.gone,node.typeName);
      if(node.start) assert.ok(node.stopped<=100,node.typeName);
    }
  }
});
