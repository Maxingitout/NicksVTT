import React, { useEffect, useState } from 'react';
import '../dice3d.css';
import DiceMesh from './DiceMesh';

export interface RollRequest { id:number; label:string; sides:number; modifier:number; count?:number }
export interface RollResult { id:number; label:string; rolls:number[]; kept:number; modifier:number; total:number; sides:number; count:number }
export interface Personalisation {dice_colour:string;tray_colour:string;pointer_colour:string;taken_pointer_colours?:string[]}
interface Props { request:RollRequest|null; onResult?:(result:RollResult)=>void; token?:string; personalisation?:Personalisation; onPersonalisation?:(value:Personalisation)=>void }

const Die=({sides,value,className='',delay=0,throwAround=false,index=0,colour='#d5a94e'}:{sides:number;value:string|number;className?:string;delay?:number;throwAround?:boolean;index?:number;colour?:string})=>(
  <div className={`die-scene ${className.includes('discarded')?'discarded':''} ${throwAround&&className.includes('rolling')?'tray-throw':''}`} style={{'--throw-index':index} as React.CSSProperties}>
    <DiceMesh sides={sides} value={value} rolling={className.includes('rolling')} delay={delay} colour={colour} tone={className.includes('critical')?'critical':className.includes('fumble')?'fumble':className.includes('discarded')?'discarded':'normal'}/>
  </div>
);

const DiceTray:React.FC<Props>=({request,onResult,token,personalisation,onPersonalisation})=>{
  const[mode,setMode]=useState<'normal'|'advantage'|'disadvantage'>('normal');
  const[history,setHistory]=useState<RollResult[]>([]);
  const[rolling,setRolling]=useState<{sides:number;count:number}|null>(null);
  const[trayThrow,setTrayThrow]=useState(true);
  const[personaliseOpen,setPersonaliseOpen]=useState(false);
  const[draft,setDraft]=useState<Personalisation>(personalisation||{dice_colour:'#d5a94e',tray_colour:'#4c1d20',pointer_colour:'#00e5ff'});
  const[personaliseError,setPersonaliseError]=useState('');
  useEffect(()=>{if(personalisation)setDraft(personalisation)},[personalisation]);
  const savePersonalisation=async()=>{if(!token)return;setPersonaliseError('');const response=await fetch('/api/personalisation',{method:'PUT',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify(draft)});const result=await response.json();if(!response.ok){setPersonaliseError(result.message||'Could not save your choices.');return}onPersonalisation?.({...draft,...result});setPersonaliseOpen(false)};
  const roll=(label:string,sides:number,modifier=0,requestedCount=1)=>{
    const count=requestedCount===1&&sides===20&&mode!=='normal'?2:requestedCount;
    setRolling({sides,count});
    window.setTimeout(()=>{
      const rolls=Array.from({length:count},()=>Math.floor(Math.random()*sides)+1);
      const kept=requestedCount===1&&mode==='advantage'?Math.max(...rolls):requestedCount===1&&mode==='disadvantage'?Math.min(...rolls):rolls.reduce((a,b)=>a+b,0);
      const result={id:Date.now()+Math.random(),label,rolls,kept,modifier,total:kept+modifier,sides,count:requestedCount};
      setHistory(c=>[result,...c].slice(0,8)); onResult?.(result); setRolling(null);
    },1100);
  };
  useEffect(()=>{if(request)roll(request.label,request.sides,request.modifier,request.count||1)},[request?.id]);
  const latest=history[0];
  const criticalResult=latest&&latest.sides===20&&latest.count===1
    ? latest.kept===20?'CRITICAL SUCCESS':latest.kept===1?'CRITICAL FAILURE':null
    : null;
  const active=personalisation||draft;
  return <section className="dice-tray" style={{'--tray-colour':active.tray_colour} as React.CSSProperties}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:5}}><h3 style={{margin:0,color:'#e5c271'}}>Dice Tray</h3>{token&&<button className="personalise-button" onClick={()=>setPersonaliseOpen(true)}>Personalise</button>}<label className="throw-option"><input type="checkbox" checked={trayThrow} onChange={e=>setTrayThrow(e.target.checked)}/> Throw</label><select value={mode} onChange={e=>setMode(e.target.value as typeof mode)}><option value="normal">Normal</option><option value="advantage">Advantage</option><option value="disadvantage">Disadvantage</option></select></div>
    <div className="dice-stage">{rolling?Array.from({length:rolling.count},(_,i)=><Die key={i} sides={rolling.sides} value="?" className="rolling" delay={i*.09} throwAround={trayThrow} index={i} colour={active.dice_colour}/>):latest?latest.rolls.map((value,i)=>{const kept=latest.count>1||value===latest.kept,displayValue=latest.count===1&&kept?latest.total:(latest.sides===100?String(value).padStart(2,'0'):value);return <Die key={i} sides={latest.sides} value={displayValue} colour={active.dice_colour} className={`${kept?'':'discarded'} ${kept&&latest.sides===20&&value===20?'critical':''} ${kept&&latest.sides===20&&value===1?'fumble':''}`}/>}):<small style={{color:'#cbb993'}}>Choose a die or click a skill, weapon, spell, or attack.</small>}</div>
    {criticalResult&&<div className={`critical-result ${criticalResult.endsWith('FAILURE')?'failure':'success'}`} role="status">{criticalResult}</div>}
    {latest&&!rolling&&<div className="dice-result"><strong>{latest.label}: {latest.total}</strong><br/><small>{latest.count>1?latest.count:''}d{latest.sides} [{latest.rolls.join(', ')}]{latest.modifier?` ${latest.modifier>=0?'+':''}${latest.modifier}`:''}</small></div>}
    <div className="dice-buttons">{[3,4,6,8,10,12,20,100].map(s=><button key={s} onClick={()=>roll(`d${s}`,s)}>d{s}</button>)}</div>
    {personaliseOpen&&<div className="personalise-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setPersonaliseOpen(false)}}><div className="personalise-dialog" role="dialog" aria-modal="true" aria-labelledby="personalise-title"><div className="personalise-heading"><div><h2 id="personalise-title">Personalise Your Table</h2><p>Your choices are saved to this account.</p></div><button onClick={()=>setPersonaliseOpen(false)} aria-label="Close">×</button></div><div className="personalise-grid"><label><span>Dice colour</span><input type="color" value={draft.dice_colour} onChange={e=>setDraft({...draft,dice_colour:e.target.value})}/><small>Changes every standard die while retaining highlights and shadows.</small></label><label><span>Velvet tray colour</span><input type="color" value={draft.tray_colour} onChange={e=>setDraft({...draft,tray_colour:e.target.value})}/><small>The chosen tone is blended into black for a deep velvet finish.</small></label><label><span>Pointer colour</span><input type="color" value={draft.pointer_colour} onChange={e=>setDraft({...draft,pointer_colour:e.target.value})}/><small>Pointer colours must be unique across accounts.</small></label></div><div className="personalise-preview" style={{'--preview-tray':draft.tray_colour,'--preview-die':draft.dice_colour,'--preview-pointer':draft.pointer_colour} as React.CSSProperties}><span className="preview-die">20</span><span>Velvet preview</span><i/></div>{personaliseError&&<p className="personalise-error">{personaliseError}</p>}<div className="personalise-actions"><button onClick={()=>setPersonaliseOpen(false)}>Cancel</button><button onClick={savePersonalisation}>Save Personalisation</button></div></div></div>}
  </section>;
};
export default DiceTray;
