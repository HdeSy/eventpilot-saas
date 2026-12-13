import { useEffect, useState } from 'react';

type Assignment = { competition_id:string; competition_name:string; organization_name:string; event_title:string; competition_status:string };
type Criterion = { id:string; name:string; description:string; max_score:number; weight_percent:number };
type Entry = { id:string; category_name:string; full_name:string; team_name:string|null };
type Card = { id:string; entry_id:string; status:string; total_weighted_score:number|null };
type Item = { scorecard_id:string; criterion_id:string; score:number; comment:string };
type Detail = { competition:{id:string;name:string;status:string;results_published_at:string|null}; criteria:Criterion[]; entries:Entry[]; scorecards:Card[]; scoreItems:Item[] };
const API_BASE=import.meta.env.VITE_API_BASE_URL??'';
async function api<T>(path:string,options:RequestInit={}):Promise<T>{
 const response=await fetch(API_BASE+path,{...options,credentials:'include',headers:{'Content-Type':'application/json',...options.headers}});
 const data=await response.json().catch(()=>({})) as T & {error?:{message?:string}};
 if(!response.ok)throw new Error(data.error?.message??'Request failed ('+response.status+')');
 return data;
}
export default function JudgePortal({organizationId}:{organizationId:string}){
 const [assignments,setAssignments]=useState<Assignment[]>([]);
 const [selected,setSelected]=useState('');
 const [detail,setDetail]=useState<Detail|null>(null);
 const [entryId,setEntryId]=useState('');
 const [scores,setScores]=useState<Record<string,{score:string;comment:string}>>({});
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const base='/api/v1/organizations/'+organizationId;
 const card=detail?.scorecards.find(x=>x.entry_id===entryId);
 async function loadAssignments(){
  const result=await api<{assignments:Assignment[]}>(base+'/judge/assignments');
  setAssignments(result.assignments);
  setSelected(current=>current&&result.assignments.some(x=>x.competition_id===current)?current:result.assignments[0]?.competition_id??'');
 }
 async function loadDetail(id:string){
  if(!id){setDetail(null);return;}
  const result=await api<Detail>(base+'/competitions/'+id+'/judging');
  setDetail(result);setEntryId(current=>current&&result.entries.some(x=>x.id===current)?current:result.entries[0]?.id??'');
 }
 useEffect(()=>{loadAssignments().catch(e=>setError(e.message));},[organizationId]);
 useEffect(()=>{loadDetail(selected).catch(e=>setError(e.message));},[selected,organizationId]);
 useEffect(()=>{
  if(!detail||!entryId)return;
  const items=detail.scoreItems.filter(x=>x.scorecard_id===card?.id);
  setScores(Object.fromEntries(detail.criteria.map(c=>{
   const item=items.find(x=>x.criterion_id===c.id);
   return [c.id,{score:item?String(item.score):'',comment:item?.comment??''}];
  })));
 },[detail,entryId]);
 async function save(submit:boolean){
  if(!detail||!entryId)return;
  setBusy(true);setError('');setNotice('');
  try{
   if(detail.criteria.some(c=>(scores[c.id]?.score??'').trim()===''))throw new Error('Enter a score for every criterion. A zero is allowed, but blank scores are not.');
   const payload={scores:detail.criteria.map(c=>({criterionId:c.id,score:Number(scores[c.id]?.score),comment:scores[c.id]?.comment??''}))};
   if(payload.scores.some(x=>!Number.isFinite(x.score)))throw new Error('Enter a valid score for every criterion.');
   await api(base+'/competitions/'+selected+'/entries/'+entryId+'/score',{method:'PUT',body:JSON.stringify(payload)});
   if(submit)await api(base+'/competitions/'+selected+'/entries/'+entryId+'/score/submit',{method:'POST',body:'{}'});
   setNotice(submit?'Scorecard submitted. It can no longer be edited.':'Draft scorecard saved.');
   await loadDetail(selected);
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 if(!assignments.length)return <section className="panel"><h2>Judge portal</h2><p className="muted">No competitions have been assigned to you yet.</p></section>;
 return <section className="panel plans-section">
  <div className="panel-heading"><div><span className="section-kicker">JUDGE WORKSPACE</span><h2>Scoring assignments</h2><p className="muted">Submitted scorecards are immutable.</p></div></div>
  {error&&<p className="form-hint" role="alert">{error}</p>}{notice&&<p className="form-hint">{notice}</p>}
  <label>Competition<select value={selected} onChange={e=>setSelected(e.target.value)}>{assignments.map(a=><option key={a.competition_id} value={a.competition_id}>{a.competition_name} · {a.event_title}</option>)}</select></label>
  {detail&&<>
   <p className="muted">{detail.competition.status} · Criteria weight: {detail.criteria.reduce((s,c)=>s+Number(c.weight_percent),0)}%</p>
   <label>Participant / entry<select value={entryId} onChange={e=>setEntryId(e.target.value)}>{detail.entries.map(x=><option key={x.id} value={x.id}>{x.category_name} — {x.full_name}{x.team_name?' ('+x.team_name+')':''}</option>)}</select></label>
   <div className="participant-table-wrap"><table className="participant-table"><thead><tr><th>Criterion</th><th>Score</th><th>Weight</th><th>Comment</th></tr></thead><tbody>
    {detail.criteria.map(c=><tr key={c.id}><td><strong>{c.name}</strong><small>{c.description}</small></td><td><input aria-label={c.name+' score'} type="number" min="0" max={c.max_score} step="0.01" disabled={Boolean(card&&card.status!=='draft')} value={scores[c.id]?.score??''} onChange={e=>setScores(v=>({...v,[c.id]:{...v[c.id],score:e.target.value}}))}/><small>Max: {c.max_score}</small></td><td>{c.weight_percent}%</td><td><input aria-label={c.name+' comment'} maxLength={2000} disabled={Boolean(card&&card.status!=='draft')} value={scores[c.id]?.comment??''} onChange={e=>setScores(v=>({...v,[c.id]:{...v[c.id],comment:e.target.value}}))}/></td></tr>)}
   </tbody></table></div>
   {card&&<p className="muted">Status: <strong>{card.status}</strong>{card.total_weighted_score!==null?' · Weighted score: '+Number(card.total_weighted_score).toFixed(2)+'/100':''}</p>}
   <div className="subscription-actions"><button className="button button-outline" disabled={busy||!entryId||detail.competition.status!=='open'||Boolean(card&&card.status!=='draft')} onClick={()=>save(false)}>Save draft</button><button className="button button-primary" disabled={busy||!entryId||detail.competition.status!=='open'||Boolean(card&&card.status!=='draft')} onClick={()=>save(true)}>{busy?'Please wait…':'Submit scorecard'}</button></div>
  </>}
 </section>;
}
