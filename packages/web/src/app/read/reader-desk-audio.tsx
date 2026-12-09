import { useCallback, useEffect, useRef, useState } from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';

const STORE = 'tsugi-reader-desk-audio-v1';
type AudioPreferences = { voice: string; rate: number; pitch: number };
const DEFAULT: AudioPreferences = {voice:'',rate:1,pitch:1};
function number(value:unknown,fallback:number,min:number,max:number) {
  return typeof value==='number'&&Number.isFinite(value)?Math.min(max,Math.max(min,value)):fallback;
}
function readAudio():AudioPreferences {
  try {
    const value=JSON.parse(localStorage.getItem(STORE)??'null');
    if(!value||typeof value!=='object')return DEFAULT;
    return {voice:typeof value.voice==='string'?value.voice.slice(0,320):'',
      rate:number(value.rate,1,.6,2),pitch:number(value.pitch,1,.7,1.3)};
  } catch {return DEFAULT;}
}
function splitSpeech(text:string) {
  let remainder=text.trim().slice(0,24_000);
  const parts:string[]=[];
  while(remainder.length>440){
    const space=remainder.lastIndexOf(' ',440);
    const at=space>=100?space:440;
    parts.push(remainder.slice(0,at));remainder=remainder.slice(at).trimStart();
  }
  if(remainder)parts.push(remainder);
  return parts;
}
const localVoices=()=>globalThis.speechSynthesis?.getVoices().filter(voice=>voice.localService)??[];

/** Explicit playback of the currently loaded text with an on-device voice.
 * It never opens the next chapter or sends text to a remote voice. */
export function useReaderDeskSpeech(sessionKey:string, active:boolean) {
  const [values,setValues]=useState(readAudio);
  const [voices,setVoices]=useState<SpeechSynthesisVoice[]>([]);
  const [speaking,setSpeaking]=useState(false);
  const [paragraph,setParagraph]=useState<number|null>(null);
  const [problem,setProblem]=useState(false);
  const queued=useRef<SpeechSynthesisUtterance|null>(null);
  const token=useRef(0);
  const cancel=useCallback(()=>{
    token.current++;
    if(queued.current){queued.current.onend=null;queued.current.onerror=null;queued.current=null;globalThis.speechSynthesis?.cancel();}
  },[]);
  const stop=useCallback(()=>{cancel();setSpeaking(false);setParagraph(null);},[cancel]);
  useEffect(()=>{
    const synth=globalThis.speechSynthesis;
    if(!synth)return;
    const update=()=>setVoices(localVoices());
    update();synth.addEventListener('voiceschanged',update);
    return ()=>synth.removeEventListener('voiceschanged',update);
  },[]);
  useEffect(()=>{
    stop();
    document.addEventListener('visibilitychange',onVisibility);
    function onVisibility(){if(document.hidden)stop();}
    return ()=>{document.removeEventListener('visibilitychange',onVisibility);cancel();};
  },[active,sessionKey,stop,cancel]);
  function change(patch:Partial<AudioPreferences>) {
    const next={...values,...patch};
    setValues(next);
    try{localStorage.setItem(STORE,JSON.stringify(next));}catch{/* Session only. */}
  }
  function start(paragraphs:readonly string[], startIndex=0) {
    if(!active)return;
    if(queued.current){stop();return;}
    const synth=globalThis.speechSynthesis;
    const available=localVoices();
    const voice=available.find(v=>v.voiceURI===values.voice)??available.find(v=>v.default)??available[0];
    if(!synth||!voice||typeof SpeechSynthesisUtterance!=='function')return;
    if(!paragraphs.length)return;
    setProblem(false);
    let at=Math.max(0,Math.min(paragraphs.length-1,Math.floor(startIndex))), cursor=0;
    let segments=splitSpeech(paragraphs[at]??'');
    const end=Math.min(paragraphs.length,at+2000);
    const request=++token.current;
    const next=()=>{
      if(request!==token.current)return;
      while(cursor>=segments.length&&++at<end){segments=splitSpeech(paragraphs[at]??'');cursor=0;}
      if(at>=end||!segments[cursor]){queued.current=null;setSpeaking(false);setParagraph(null);return;}
      const utterance=new SpeechSynthesisUtterance(segments[cursor++]);
      utterance.voice=voice;utterance.lang=voice.lang;utterance.rate=values.rate;utterance.pitch=values.pitch;
      utterance.onend=()=>{if(request===token.current){queued.current=null;next();}};
      utterance.onerror=()=>{if(request===token.current){queued.current=null;setSpeaking(false);setParagraph(null);setProblem(true);}};
      queued.current=utterance;setSpeaking(true);setParagraph(at);synth.speak(utterance);
    };
    next();
  }
  return {available:voices.length>0,voices,values,change,speaking,paragraph,problem,start,stop};
}

export function ReaderDeskAudioControls({speech,onRead}:{speech:ReturnType<typeof useReaderDeskSpeech>;onRead:()=>void}) {
  const {values,change}=speech;
  return <section className="rd-setting-group">
    <h3><Trans>Text to speech</Trans></h3>
    <div className="rd-setting-actions">
      <button type="button" className="rd-primary" disabled={!speech.available} onClick={speech.speaking?speech.stop:onRead}>
        {speech.speaking?<Trans>Stop reading</Trans>:<Trans>Read aloud</Trans>}
      </button>
    </div>
    {!speech.available&&<p className="rd-hint"><Trans>No on-device voice is available. Install a system speech voice to read aloud.</Trans></p>}
    {speech.problem&&<p role="status" className="rd-hint"><Trans>The selected voice could not start. Try another system voice.</Trans></p>}
    <label className="rd-setting-row"><span><Trans>Voice</Trans></span>
      <select value={values.voice} onChange={event=>change({voice:event.target.value})}>
        <option value=""><Trans>System default</Trans></option>
        {speech.voices.map(voice=><option key={voice.voiceURI} value={voice.voiceURI}>{voice.name} ({voice.lang})</option>)}
      </select>
    </label>
    <label className="rd-range-row"><span className="rd-setting-row"><Trans>Reading speed</Trans><output>{values.rate.toFixed(1)}×</output></span>
      <input type="range" aria-label={t`Reading speed`} min={.6} max={2} step={.1} value={values.rate} onChange={event=>change({rate:Number(event.target.value)})}/>
    </label>
    <label className="rd-range-row"><span className="rd-setting-row"><Trans>Voice pitch</Trans><output>{values.pitch.toFixed(1)}×</output></span>
      <input type="range" aria-label={t`Voice pitch`} min={.7} max={1.3} step={.1} value={values.pitch} onChange={event=>change({pitch:Number(event.target.value)})}/>
    </label>
    <p className="rd-hint"><Trans>Uses system voices on this device. Changing voice settings takes effect the next time you start reading.</Trans></p>
  </section>;
}
