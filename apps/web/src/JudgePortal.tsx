import { useEffect, useMemo, useState } from 'react';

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
 const completed=detail?.scorecards.filter(x=>x.status!=='draft').length??0;
 const draftCount=detail?.scorecards.filter(x=>x.status==='draft').length??0;
 const progress=detail?.entries.length?Math.round((completed/detail.entries.length)*100):0;
 const totalWeight=detail?.criteria.reduce((sum,c)=>sum+Number(c.weight_percent),0)??0;
 const locked=Boolean(card&&card.status!=='draft')||detail?.competition.status!=='open';
 const answered=detail?.criteria.filter(c=>(scores[c.id]?.score??'').trim()!=='').length??0;
 const scoreReady=Boolean(detail&&detail.criteria.length&&answered===detail.criteria.length);
 const selectedEntry=detail?.entries.find(x=>x.id===entryId);
 const assignment=assignments.find(x=>x.competition_id===selected);
 const entryStatus=useMemo(()=>new Map((detail?.scorecards??[]).map(x=>[x.entry_id,x.status])),[detail]);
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
 if(!assignments.length)return <section className="judge-empty"><div className="judge-empty-icon">✦</div><span className="section-kicker">JUDGE WORKSPACE</span><h2>Your judging desk</h2><p className="muted">No competitions have been assigned to you yet. Once an organizer assigns you, your scoring work will appear here.</p></section>;
 return <section className="judge-workspace">
  <header className="judge-hero">
   <div><span className="judge-eyebrow">EVENTPILOT · JUDGE WORKSPACE</span><h2>Your judging desk</h2><p>Review your assigned competitions and submit fair, criteria-based evaluations.</p></div>
   <div className="judge-hero-mark" aria-hidden="true">✦</div>
  </header>
  {error&&<div className="alert alert-error" role="alert">{error}</div>}{notice&&<div className="alert alert-success" role="status">{notice}</div>}
  <div className="judge-layout">
   <aside className="judge-assignment-panel">
    <div className="judge-section-heading"><div><span className="section-kicker">YOUR QUEUE</span><h3>Assignments</h3></div><span className="judge-count">{assignments.length}</span></div>
    <div className="judge-assignment-list">{assignments.map(a=><button type="button" key={a.competition_id} className={'judge-assignment '+(selected===a.competition_id?'active':'')} onClick={()=>setSelected(a.competition_id)}>
     <span className="judge-assignment-icon">🏆</span><span className="judge-assignment-copy"><strong>{a.competition_name}</strong><small>{a.event_title}</small><small>{a.organization_name}</small></span><span className={'judge-status-dot '+(a.competition_status==='open'?'is-open':'')}></span>
    </button>)}</div>
    <div className="judge-sidebar-note"><strong>Scoring reminder</strong><p>Evaluate each entry using the published criteria. Submitted scorecards are final and cannot be edited.</p></div>
   </aside>
   <div className="judge-main">
    {detail&&<>
     <div className="judge-competition-heading"><div><span className="section-kicker">{assignment?.event_title??'COMPETITION'}</span><h3>{detail.competition.name}</h3><p className="muted">Choose an entry to review its scoring criteria.</p></div><span className={'judge-status-badge '+(detail.competition.status==='open'?'open':'')}>{detail.competition.status.replaceAll('_',' ')}</span></div>
     <div className="judge-stat-grid">
      <article><span>Entries</span><strong>{detail.entries.length}</strong></article>
      <article><span>Completed</span><strong>{completed}</strong></article>
      <article><span>Drafts</span><strong>{draftCount}</strong></article>
      <article><span>Progress</span><strong>{progress}%</strong></article>
     </div>
     <div className="judge-progress"><div><span>Evaluation progress</span><strong>{completed} of {detail.entries.length} entries</strong></div><div className="judge-progress-track"><span style={{width:progress+'%'}}/></div></div>
     <div className="judge-entry-section">
      <div className="judge-section-heading"><div><span className="section-kicker">PARTICIPANTS</span><h3>Entries to evaluate</h3></div><span className="muted">{detail.entries.length} total</span></div>
      <div className="judge-entry-grid">{detail.entries.map(entry=><button type="button" key={entry.id} className={'judge-entry-card '+(entryId===entry.id?'active':'')} onClick={()=>setEntryId(entry.id)}>
       <span className="judge-entry-avatar">{entry.full_name.trim().split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase()}</span><span className="judge-entry-copy"><strong>{entry.full_name}</strong><small>{entry.team_name||entry.category_name}</small></span><span className={'judge-entry-state '+(entryStatus.get(entry.id)==='submitted'?'done':entryStatus.get(entry.id)==='locked'?'done':'')}>{entryStatus.get(entry.id)==='submitted'?'Submitted':entryStatus.get(entry.id)==='locked'?'Locked':entryStatus.get(entry.id)==='draft'?'Draft':'Pending'}</span>
      </button>)}</div>
     </div>
     {selectedEntry&&<div className="judge-scorecard">
      <div className="judge-scorecard-heading"><div><span className="section-kicker">SCORING FORM</span><h3>{selectedEntry.full_name}</h3><p className="muted">{selectedEntry.team_name?selectedEntry.team_name+' · ':''}{selectedEntry.category_name}</p></div><span className={'judge-entry-state '+(card&&card.status!=='draft'?'done':'')}>{card?.status??'Not started'}</span></div>
      <div className="judge-scorecard-meta"><span><strong>{detail.criteria.length}</strong> criteria</span><span><strong>{totalWeight.toFixed(2)}%</strong> total weight</span><span><strong>{answered}/{detail.criteria.length}</strong> scored</span></div>
      {detail.criteria.map((c,index)=><article className="judge-criterion" key={c.id}>
       <div className="judge-criterion-top"><div><span className="judge-criterion-number">{String(index+1).padStart(2,'0')}</span><div><h4>{c.name}</h4><p>{c.description||'Evaluate this criterion based on the performance.'}</p></div></div><div className="judge-weight-pill">{c.weight_percent}% weight</div></div>
       <div className="judge-criterion-inputs"><label>Score <span>Maximum {c.max_score}</span><input aria-label={c.name+' score'} type="number" min="0" max={c.max_score} step="0.01" disabled={locked} value={scores[c.id]?.score??''} onChange={e=>setScores(v=>({...v,[c.id]:{...v[c.id],score:e.target.value}}))} placeholder="Enter score"/></label><label>Comments <span>Optional feedback</span><textarea aria-label={c.name+' comment'} maxLength={2000} disabled={locked} value={scores[c.id]?.comment??''} onChange={e=>setScores(v=>({...v,[c.id]:{...v[c.id],comment:e.target.value}}))} placeholder="Add a note for this criterion…" rows={2}/></label></div>
      </article>)}
      {card&&card.total_weighted_score!==null&&<div className="judge-saved-score"><span>Recorded weighted score</span><strong>{Number(card.total_weighted_score).toFixed(2)} / 100</strong></div>}
      {detail.competition.status!=='open'&&<p className="judge-readonly-note">This competition is not open for scoring. Your existing scorecard is available for review only.</p>}
      {card&&card.status!=='draft'&&<p className="judge-readonly-note">This scorecard has been submitted and is now read-only.</p>}
      <div className="judge-scorecard-actions"><span className="muted">{answered} of {detail.criteria.length} criteria completed</span><div><button className="button button-outline" disabled={busy||locked||!entryId} onClick={()=>save(false)}>Save draft</button><button className="button button-primary" disabled={busy||locked||!entryId||!scoreReady||Math.abs(totalWeight-100)>0.0001} onClick={()=>save(true)}>{busy?'Submitting…':'Submit scorecard'}</button></div></div>
     </div>}
    </>}
   </div>
  </div>
 </section>;
}
