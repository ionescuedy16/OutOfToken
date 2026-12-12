import assert from "node:assert/strict";
import test from "node:test";
import { initialPlayback as initial, playback } from "../src/playback.ts";

const bounds={start:900,end:920};
const play=state=>playback(state,{type:"toggle",...bounds});
const tick=(state, elapsed=50)=>playback(state,{type:"tick",elapsed,...bounds});

test("play, pause, speed, and end of timeline",()=>{
  const playing=play(initial);
  assert(playing.playing);
  const advanced=tick(playing);
  assert.equal(advanced.position,900.7);
  const faster=tick(playback(playing,{type:"speed",speed:2}));
  assert.equal(faster.position,901.4);
  const paused=play(advanced);
  assert.equal(tick(paused),paused);
  const ended=tick({...advanced,position:919.9});
  assert.equal(ended.position,920);
  assert.equal(ended.playing,false);
  assert.equal(play(ended).position,900);
});
test("scrub, restart, original/optimized mode, date and heat controls",()=>{
  const start=play(initial);
  const scrubbed=playback(start,{type:"seek",minute:915});
  assert.equal(scrubbed.position,915);
  assert(!scrubbed.playing);
  assert.equal(playback(scrubbed,{type:"seek",minute:900}).position,900);
  const original=playback(start,{type:"mode",mode:"original"});
  assert.equal(original.mode,"original");
  assert.equal(original.position,null);
  assert(!original.playing);
  const next=playback(advancedState(),{type:"day",day:2});
  assert.equal(next.day,2);
  assert(!next.playing);
  assert.equal(next.position,null);
  assert(playback(next,{type:"heat",heat:true}).heat);
});
function advancedState(){return tick(play(initial));}
