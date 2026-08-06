import React, { useEffect, useState } from 'react';
import '../dice3d.css';

export interface RollRequest { id:number; label:string; sides:number; modifier:number; count?:number }
export interface RollResult { id:number; label:string; rolls:number[]; kept:number; modifier:number; total:number; sides:number; count:number }
interface Props { request:RollRequest|null; onResult?:(result:RollResult)=>void }

const Die=({sides,value,className='',delay=0}:{sides:number;value:string|number;className?:string;delay?:number})=>(
  <div className="die-scene">
    <div className={`poly-die ${className}`} data-sides={sides} style={{animationDelay:`${delay}s`}}>
      <span className="die-depth die-depth--back" />
      <span className="die-facet die-facet--left" />
      <span className="die-facet die-facet--right" />
      <span className="die-face">{value}</span>
    </div>
    <span className="die-shadow" />
  </div>
);

const DiceTray:React.FC<Props>=({request,onResult})=>{
  const[mode,setMode]=useState<'normal'|'advantage'|'disadvantage'>('normal');
  const[history,setHistory]=useState<RollResult[]>([]);
  const[rolling,setRolling]=useState<{sides:number;count:number}|null>(null);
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
  return <section className="dice-tray">
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><h3 style={{margin:0,color:'#e5c271'}}>Dice Tray</h3><select value={mode} onChange={e=>setMode(e.target.value as typeof mode)}><option value="normal">Normal</option><option value="advantage">Advantage</option><option value="disadvantage">Disadvantage</option></select></div>
    <div className="dice-stage">{rolling?Array.from({length:rolling.count},(_,i)=><Die key={i} sides={rolling.sides} value="?" className="rolling" delay={i*.09}/>):latest?latest.rolls.map((value,i)=>{const kept=latest.count>1||value===latest.kept;return <Die key={i} sides={latest.sides} value={latest.sides===100&&latest.count===1?String(value).padStart(2,'0'):value} className={`${kept?'':'discarded'} ${latest.sides===20&&value===20?'critical':''} ${latest.sides===20&&value===1?'fumble':''}`}/>}):<small style={{color:'#cbb993'}}>Choose a die or click a skill, weapon, spell, or attack.</small>}</div>
    {latest&&!rolling&&<div style={{textAlign:'center'}}><strong style={{fontSize:17}}>{latest.label}: {latest.total}</strong><br/><small>{latest.count>1?latest.count:''}d{latest.sides} [{latest.rolls.join(', ')}]{latest.modifier?` ${latest.modifier>=0?'+':''}${latest.modifier}`:''}</small></div>}
    <div style={{display:'flex',flexWrap:'wrap',justifyContent:'center',gap:4,marginTop:8}}>{[3,4,6,8,10,12,20,100].map(s=><button key={s} onClick={()=>roll(`d${s}`,s)}>d{s}</button>)}</div>
  </section>;
};
export default DiceTray;
