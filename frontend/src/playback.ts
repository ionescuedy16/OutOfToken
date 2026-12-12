export type Mode = "original" | "optimized";
export const initialPlayback = { mode: "optimized" as Mode, day: 1, playing: false, position: null as number | null, speed: 1, heat: false };
type Playback = typeof initialPlayback;
type Action =
  | { type: "toggle"; start:number; end:number }
  | { type: "tick"; elapsed:number; start:number; end:number }
  | { type: "seek"; minute:number }
  | { type: "mode"; mode:Mode }
  | { type: "day"; day:number }
  | { type: "speed"; speed:number }
  | { type: "heat"; heat:boolean };

export function playback(state:Playback, action:Action):Playback {
  switch(action.type){
    case "toggle": return {
      ...state, playing:!state.playing && action.end>action.start,
      position:(state.position??action.start)>=action.end?action.start:state.position,
    };
    case "tick": {
      if(!state.playing)return state;
      const position=Math.min(action.end,(state.position??action.start)+Math.min(70,Math.max(0,action.elapsed))*state.speed*.014);
      return {...state,position,playing:position<action.end};
    }
    case "seek": return {...state,position:action.minute,playing:false};
    case "mode": return {...state,mode:action.mode,position:null,playing:false};
    case "day": return {...state,day:action.day,position:null,playing:false};
    case "speed": return {...state,speed:action.speed};
    case "heat": return {...state,heat:action.heat};
  }
}
