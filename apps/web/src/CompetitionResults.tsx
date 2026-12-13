import { useCallback, useEffect, useState } from 'react';

type Summary = { entryCount:number; judgeCount:number; requiredScorecards:number; submittedScorecards:number; pendingScorecards:number; criteriaWeight:number };
type Criterion = { id:string; name:string; max_score:number; weight_percent:number };
type ScorecardProgress = {
  entry_id:string; full_name:string; team_name:string|null; category_name:string;
  judge_user_id:string; judge_name:string; scorecard_id:string|null; status:string;
  total_weighted_score:number|null; submitted_at:string|null; locked_at:string|null;
};
type ScoreItem = {
  entry_id:string; judge_user_id:string; judge_name:string; criterion_id:string;
  criterion_name:string; score:number; comment:string; max_score:number; weight_percent:number;
};
type RankingEntry = {
  entry_id:string; full_name:string; team_name:string|null; category_name:string;
  submitted_judges:number; average_score:number|null; lowest_score:number|null; highest_score:number|null; rank:number|null;
};
type Results = {
  published:boolean; publishedAt:string|null; competitionStatus:string;
  criteria:Criterion[]; judges:{user_id:string;name:string;email:string}[];
  summary:Summary; scorecards:ScorecardProgress[]; scoreItems:ScoreItem[];
  rankings:{category:string;entries:RankingEntry[]}[];
};
type HistoryItem = { id:string; actor_name:string; action:string; details_json:string; created_at:string };
const API_BASE=import.meta.env.VITE_API_BASE_URL??'';
async function request<T>(path:string,options:RequestInit={}):Promise<T>{
  const response=await fetch(API_BASE+path,{...options,credentials:'include',headers:{'Content-Type':'application/json',...options.headers}});
  const data=await response.json().catch(()=>({})) as T & {error?:{message?:string}};
  if(!response.ok)throw new Error(data.error?.message??`Request failed (${response.status})`);
  return data;
}
const dateTime=(value:string|null)=>value?new Date(value).toLocaleString('en-PH',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Manila'}):'—';
const score=(value:number|null)=>value===null?'—':Number(value).toFixed(2);
const statusLabel=(value:string)=>value==='not_started'?'Not started':value==='submitted'?'Submitted':value==='locked'?'Locked':'Draft';

export default function CompetitionResults({organizationId,competitionId,competitionStatus}:{organizationId:string;competitionId:string;competitionStatus:string}){
  const [data,setData]=useState<Results|null>(null);
  const [history,setHistory]=useState<HistoryItem[]>([]);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const base=`/api/v1/organizations/${organizationId}/competitions/${competitionId}`;
  const load=useCallback(async()=>{
    const [result,audit]=await Promise.all([
      request<Results>(base+'/results'),
      request<{history:HistoryItem[]}>(base+'/scoring-history'),
    ]);
    setData(result);setHistory(audit.history);
  },[base]);
  useEffect(()=>{let active=true;setData(null);setError('');setNotice('');
    Promise.all([
      request<Results>(base+'/results'),
      request<{history:HistoryItem[]}>(base+'/scoring-history'),
    ]).then(([result,audit])=>{if(active){setData(result);setHistory(audit.history);}})
      .catch(e=>{if(active)setError((e as Error).message);});
    return()=>{active=false;};
  },[base]);
  async function run(action:()=>Promise<void>,message:string){
    setBusy(true);setError('');setNotice('');
    try{await action();await load();setNotice(message);}
    catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  const publishReady=Boolean(data&&data.summary.entryCount>0&&data.summary.judgeCount>0&&
    data.summary.pendingScorecards===0&&data.criteria.length>0&&Math.abs(data.summary.criteriaWeight-100)<0.0001&&
    ['closed','completed'].includes(data.competitionStatus));
  const publishReason=!data?'Loading judging status…':
    data.competitionStatus==='open'?'Close the competition before publishing results.':
    data.criteria.length===0?'Add judging criteria first.':
    Math.abs(data.summary.criteriaWeight-100)>=0.0001?'Judging criteria weights must total exactly 100%.':
    data.summary.entryCount===0?'Add participants to this competition.':
    data.summary.judgeCount===0?'Assign at least one judge.':
    data.summary.pendingScorecards>0?`${data.summary.pendingScorecards} judge scorecard(s) are still outstanding.`:'All scorecards are submitted.';
  async function lockCard(id:string){
    await run(async()=>{await request(base+'/scorecards/'+id+'/lock',{method:'POST',body:'{}'});},'Scorecard locked.');
  }
  async function setPublished(published:boolean){
    const message=published?'Publish the official results now? Participants will be able to see the published outcome only where a public results page is enabled.':'Unpublish these results? The published status will be removed.';
    if(!window.confirm(message))return;
    await run(async()=>{await request(base+'/results/publication',{method:'POST',body:JSON.stringify({published})});},published?'Official results published.':'Results unpublished.');
  }
  if(error&&!data)return <section className="competition-results"><div className="alert alert-error" role="alert">{error}</div></section>;
  if(!data)return <section className="competition-results"><p className="muted">Loading judging results…</p></section>;
  return <section className="competition-results">
    <div className="results-heading">
      <div><span className="section-kicker">JUDGING & RESULTS</span><h3>Results management</h3><p className="muted">Review judge submissions, inspect score breakdowns, and publish verified rankings.</p></div>
      <div className="results-publication">
        <span className={data.published?'status-pill status-published':'status-pill status-draft'}>{data.published?'Results published':'Not published'}</span>
        {data.published
          ? <button className="button button-outline" disabled={busy} onClick={()=>setPublished(false)}>Unpublish results</button>
          : <button className="button button-primary" disabled={busy||!publishReady} onClick={()=>setPublished(true)}>Publish official results</button>}
      </div>
    </div>
    {error&&<div className="alert alert-error" role="alert">{error}</div>}
    {notice&&<div className="alert alert-success" role="status">{notice}</div>}
    <div className="results-metrics">
      <article><span>Participants</span><strong>{data.summary.entryCount}</strong></article>
      <article><span>Assigned judges</span><strong>{data.summary.judgeCount}</strong></article>
      <article><span>Submitted scorecards</span><strong>{data.summary.submittedScorecards} / {data.summary.requiredScorecards}</strong></article>
      <article><span>Outstanding scorecards</span><strong>{data.summary.pendingScorecards}</strong></article>
    </div>
    <div className={publishReady||data.published?'results-readiness ready':'results-readiness'}>
      <strong>{data.published?'Official results are published':publishReady?'Ready to publish':'Publication requirements'}</strong>
      <span>{data.published?`Published ${dateTime(data.publishedAt)}`:publishReason}</span>
      <small>Criteria weight: {data.summary.criteriaWeight.toFixed(2)}% · Competition status: {data.competitionStatus}</small>
    </div>
    <div className="results-section">
      <div className="results-section-heading"><h4>Judge submission tracking</h4><span>{data.scorecards.length} judge-participant assignments</span></div>
      {data.summary.judgeCount===0||data.summary.entryCount===0
        ? <p className="muted">Add at least one judge and one participant to track scorecard progress.</p>
        : <div className="participant-table-wrap"><table className="participant-table results-table"><thead><tr><th>Participant</th><th>Category</th><th>Judge</th><th>Status</th><th>Weighted score</th><th>Action / details</th></tr></thead><tbody>
          {data.scorecards.map((card,index)=>{
            const items=data.scoreItems.filter(item=>item.entry_id===card.entry_id&&item.judge_user_id===card.judge_user_id);
            return <tr key={card.scorecard_id??card.entry_id+'-'+card.judge_user_id+'-'+index}>
              <td><strong>{card.full_name}</strong>{card.team_name&&<small>{card.team_name}</small>}</td>
              <td>{card.category_name}</td><td>{card.judge_name}</td>
              <td><span className={`status-pill ${card.status==='locked'?'status-published':card.status==='submitted'?'status-completed':card.status==='draft'?'status-draft':'status-cancelled'}`}>{statusLabel(card.status)}</span>
                {card.submitted_at&&<small>{dateTime(card.submitted_at)}</small>}</td>
              <td>{score(card.total_weighted_score)}</td>
              <td><div className="results-row-actions">
                {card.status==='submitted'&&card.scorecard_id&&<button className="small-action" disabled={busy||data.published} onClick={()=>lockCard(card.scorecard_id!)}>Lock</button>}
                {items.length>0&&<details className="score-breakdown"><summary>View scores</summary><div className="score-breakdown-content">
                  {items.map(item=><div key={item.criterion_id}><span>{item.criterion_name} ({item.weight_percent}%)</span><strong>{item.score} / {item.max_score}</strong>{item.comment&&<small>{item.comment}</small>}</div>)}
                </div></details>}
              </div></td>
            </tr>;
          })}
        </tbody></table></div>}
    </div>
    <div className="results-section">
      <div className="results-section-heading"><h4>Calculated rankings</h4><span>Average of submitted / locked judge scores</span></div>
      {data.rankings.length===0?<p className="muted">No participants have been added yet.</p>:data.rankings.map(group=><div className="ranking-group" key={group.category}>
        <h5>{group.category}</h5><div className="participant-table-wrap"><table className="participant-table"><thead><tr><th>Rank</th><th>Participant</th><th>Judge submissions</th><th>Average score</th><th>Score range</th></tr></thead><tbody>
          {group.entries.map(item=><tr key={item.entry_id}><td><strong>{item.rank===null?'—':'#'+item.rank}</strong></td><td><strong>{item.full_name}</strong>{item.team_name&&<small>{item.team_name}</small>}</td><td>{item.submitted_judges} / {data.summary.judgeCount}</td><td><strong>{score(item.average_score)}</strong></td><td>{item.lowest_score===null?'—':score(item.lowest_score)+' – '+score(item.highest_score)}</td></tr>)}
        </tbody></table></div>
      </div>)}
      <p className="form-hint">Tied average scores share the same rank. EventPilot does not apply an arbitrary tie-break rule.</p>
    </div>
    <div className="results-section">
      <div className="results-section-heading"><h4>Scoring audit history</h4><span>Latest {history.length} recorded actions</span></div>
      {history.length===0?<p className="muted">No scoring actions have been recorded yet.</p>:<div className="audit-list">
        {history.map(item=><div className="audit-item" key={item.id}><strong>{item.action.replaceAll('_',' ')}</strong><span>{item.actor_name} · {dateTime(item.created_at)}</span></div>)}
      </div>}
    </div>
  </section>;
}
