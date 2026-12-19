import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { Bindings, Variables } from '../index';

export const scoringRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
type ScoringContext = Context<{ Bindings: Bindings; Variables: Variables }>;
function db(c: ScoringContext) {
  if (!c.env.DB) throw new Error('D1 database binding is not configured.');
  return c.env.DB;
}
async function member(c: ScoringContext, organizationId: string) {
  return db(c).prepare('SELECT role FROM organization_members WHERE organization_id=? AND user_id=?')
    .bind(organizationId, c.get('user').id).first<{ role: string }>();
}
function manager(role: string) { return ['owner','admin','event_manager'].includes(role); }
function bad(c: ScoringContext, parsed: { error: { flatten: () => unknown } }) {
  return c.json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } }, 400);
}
const draftSchema = z.object({
  scores: z.array(z.object({
    criterionId: z.string().min(1).max(128),
    score: z.number().finite().min(0).max(1000),
    comment: z.string().max(2000).default(''),
  })).min(1).max(50),
});
const publishSchema = z.object({ published: z.boolean() });

async function getCompetition(c: ScoringContext, organizationId: string, competitionId: string) {
  return db(c).prepare('SELECT id, status, results_published_at FROM competitions WHERE organization_id=? AND id=?')
    .bind(organizationId, competitionId).first<{id:string;status:string;results_published_at:string|null}>();
}
async function isAssigned(c: ScoringContext, organizationId: string, competitionId: string, userId: string) {
  return db(c).prepare(`SELECT j.id FROM competition_judges j
    INNER JOIN organization_members m ON m.organization_id=j.organization_id AND m.user_id=j.user_id AND m.role='judge'
    WHERE j.organization_id=? AND j.competition_id=? AND j.user_id=?`)
    .bind(organizationId, competitionId, userId).first();
}
async function audit(c: ScoringContext, values: {
  organizationId:string; competitionId:string; entryId?:string|null; scorecardId?:string|null;
  action:'draft_saved'|'submitted'|'locked'|'results_published'|'results_unpublished'; details?:unknown;
}) {
  await db(c).prepare(`INSERT INTO competition_scoring_audit
    (id,organization_id,competition_id,entry_id,scorecard_id,actor_user_id,action,details_json,created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`)
    .bind(crypto.randomUUID(),values.organizationId,values.competitionId,values.entryId??null,
      values.scorecardId??null,c.get('user').id,values.action,JSON.stringify(values.details??{}),new Date().toISOString()).run();
}

// Judges see only competitions assigned to them, and only entries belonging to those competitions.
scoringRoutes.get('/organizations/:organizationId/judge/assignments', async (c) => {
  const organizationId = c.req.param('organizationId');
  const m = await member(c, organizationId);
  if (!m) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  const userId = c.get('user').id;
  const rows = await db(c).prepare(`SELECT c.id AS competition_id,c.name AS competition_name,c.status AS competition_status,
      c.organization_id,o.name AS organization_name,e.title AS event_title,
      (SELECT COUNT(*) FROM competition_entries ce WHERE ce.competition_id=c.id) AS entry_count
    FROM competition_judges j
    INNER JOIN organization_members om ON om.organization_id=j.organization_id AND om.user_id=j.user_id AND om.role='judge'
    INNER JOIN competitions c ON c.id=j.competition_id
    INNER JOIN organizations o ON o.id=c.organization_id
    INNER JOIN events e ON e.id=c.event_id
    WHERE j.user_id=? AND c.organization_id=? ORDER BY c.created_at DESC`).bind(userId, organizationId).all<Record<string,unknown>>();
  return c.json({ assignments: rows.results });
});

scoringRoutes.get('/organizations/:organizationId/competitions/:competitionId/judging', async (c) => {
  const organizationId=c.req.param('organizationId'), competitionId=c.req.param('competitionId');
  const m=await member(c,organizationId);
  if(!m) return c.json({error:{code:'ORGANIZATION_NOT_FOUND',message:'Organization not found.'}},404);
  const isManager=manager(m.role);
  if(!isManager && !await isAssigned(c,organizationId,competitionId,c.get('user').id))
    return c.json({error:{code:'FORBIDDEN',message:'You are not assigned to judge this competition.'}},403);
  const competition=await getCompetition(c,organizationId,competitionId);
  if(!competition) return c.json({error:{code:'COMPETITION_NOT_FOUND',message:'Competition not found.'}},404);
  const [criteria,entries]=await Promise.all([
    db(c).prepare('SELECT id,name,description,max_score,weight_percent,sort_order FROM competition_criteria WHERE organization_id=? AND competition_id=? ORDER BY sort_order,name').bind(organizationId,competitionId).all(),
    db(c).prepare(`SELECT ce.id,ce.category_id,cc.name AS category_name,r.full_name,r.team_name,r.affiliation
      FROM competition_entries ce INNER JOIN competition_categories cc ON cc.id=ce.category_id
      INNER JOIN event_registrations r ON r.id=ce.registration_id
      WHERE ce.organization_id=? AND ce.competition_id=? ORDER BY cc.sort_order,r.full_name`).bind(organizationId,competitionId).all(),
  ]);
  const scorecards=await db(c).prepare(`SELECT id,entry_id,status,total_weighted_score,submitted_at,locked_at
    FROM competition_scorecards WHERE organization_id=? AND competition_id=? AND judge_user_id=?`)
    .bind(organizationId,competitionId,c.get('user').id).all<Record<string,unknown>>();
  const items=await db(c).prepare(`SELECT si.scorecard_id,si.criterion_id,si.score,si.comment
    FROM competition_score_items si INNER JOIN competition_scorecards sc ON sc.id=si.scorecard_id
    WHERE sc.organization_id=? AND sc.competition_id=? AND sc.judge_user_id=?`)
    .bind(organizationId,competitionId,c.get('user').id).all();
  return c.json({competition,criteria:criteria.results,entries:entries.results,scorecards:scorecards.results,scoreItems:items.results});
});

scoringRoutes.put('/organizations/:organizationId/competitions/:competitionId/entries/:entryId/score', async (c) => {
  const organizationId=c.req.param('organizationId'), competitionId=c.req.param('competitionId'), entryId=c.req.param('entryId');
  const m=await member(c,organizationId);
  if(!m) return c.json({error:{code:'ORGANIZATION_NOT_FOUND',message:'Organization not found.'}},404);
  if(!await isAssigned(c,organizationId,competitionId,c.get('user').id))
    return c.json({error:{code:'FORBIDDEN',message:'Only an assigned judge can score this competition.'}},403);
  const competition=await getCompetition(c,organizationId,competitionId);
  if(!competition) return c.json({error:{code:'COMPETITION_NOT_FOUND',message:'Competition not found.'}},404);
  if(competition.status!=='open') return c.json({error:{code:'SCORING_CLOSED',message:'Scoring is available only while the competition is open.'}},409);
  if(competition.results_published_at) return c.json({error:{code:'RESULTS_PUBLISHED',message:'Scores cannot be changed after results are published.'}},409);
  const parsed=draftSchema.safeParse(await c.req.json().catch(()=>null));
  if(!parsed.success) return bad(c,parsed);
  const entry=await db(c).prepare('SELECT id FROM competition_entries WHERE organization_id=? AND competition_id=? AND id=?')
    .bind(organizationId,competitionId,entryId).first();
  if(!entry) return c.json({error:{code:'ENTRY_NOT_FOUND',message:'Competition entry not found.'}},404);
  const criteria=await db(c).prepare('SELECT id,max_score,weight_percent FROM competition_criteria WHERE organization_id=? AND competition_id=?')
    .bind(organizationId,competitionId).all<{id:string;max_score:number;weight_percent:number}>();
  if(!criteria.results.length) return c.json({error:{code:'CRITERIA_REQUIRED',message:'Configure judging criteria before scoring.'}},409);
  const criteriaWeight = criteria.results.reduce((sum,x)=>sum+Number(x.weight_percent),0);
  if(Math.abs(criteriaWeight-100)>0.0001)
    return c.json({error:{code:'CRITERIA_WEIGHTS_INVALID',message:'Judging criteria weights must total exactly 100% before scoring.',weight:Number(criteriaWeight.toFixed(4))}},409);
  const byId=new Map(criteria.results.map(x=>[x.id,x]));
  if(parsed.data.scores.length!==criteria.results.length || new Set(parsed.data.scores.map(x=>x.criterionId)).size!==criteria.results.length)
    return c.json({error:{code:'SCORECARD_INCOMPLETE',message:'Provide exactly one score for every judging criterion.'}},400);
  for(const score of parsed.data.scores){
    const criterion=byId.get(score.criterionId);
    if(!criterion) return c.json({error:{code:'INVALID_CRITERION',message:'A selected criterion does not belong to this competition.'}},400);
    if(score.score>Number(criterion.max_score)) return c.json({error:{code:'SCORE_OUT_OF_RANGE',message:`Score for a criterion cannot exceed ${criterion.max_score}.`}},400);
  }
  const existing=await db(c).prepare('SELECT id,status FROM competition_scorecards WHERE organization_id=? AND competition_id=? AND entry_id=? AND judge_user_id=?')
    .bind(organizationId,competitionId,entryId,c.get('user').id).first<{id:string;status:string}>();
  if(existing && existing.status!=='draft') return c.json({error:{code:'SCORECARD_IMMUTABLE',message:'Submitted or locked scorecards cannot be edited.'}},409);
  const now=new Date().toISOString(), scorecardId=existing?.id??crypto.randomUUID();
  const weighted=parsed.data.scores.reduce((sum,item)=>{
    const criterion=byId.get(item.criterionId)!;
    return sum+(item.score/Number(criterion.max_score))*Number(criterion.weight_percent);
  },0);
  const statements=[
    db(c).prepare(`INSERT INTO competition_scorecards
      (id,organization_id,competition_id,entry_id,judge_user_id,status,total_weighted_score,created_at,updated_at)
      VALUES (?,?,?,?,?,'draft',?,?,?)
      ON CONFLICT(competition_id,entry_id,judge_user_id) DO UPDATE SET total_weighted_score=excluded.total_weighted_score,updated_at=excluded.updated_at
      WHERE competition_scorecards.status='draft'`).bind(scorecardId,organizationId,competitionId,entryId,c.get('user').id,weighted,now,now),
    db(c).prepare('DELETE FROM competition_score_items WHERE organization_id=? AND scorecard_id=?').bind(organizationId,scorecardId),
    ...parsed.data.scores.map(item=>db(c).prepare(`INSERT INTO competition_score_items
      (id,organization_id,scorecard_id,criterion_id,score,comment,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`)
      .bind(crypto.randomUUID(),organizationId,scorecardId,item.criterionId,item.score,item.comment,now,now)),
    db(c).prepare(`INSERT INTO competition_scoring_audit
      (id,organization_id,competition_id,entry_id,scorecard_id,actor_user_id,action,details_json,created_at)
      VALUES (?,?,?,?,?,?,'draft_saved',?,?)`).bind(crypto.randomUUID(),organizationId,competitionId,entryId,scorecardId,c.get('user').id,JSON.stringify({weightedScore:weighted}),now),
  ];
  await db(c).batch(statements);
  return c.json({saved:true,scorecardId,weightedScore:Number(weighted.toFixed(4))});
});

scoringRoutes.post('/organizations/:organizationId/competitions/:competitionId/entries/:entryId/score/submit', async (c) => {
  const organizationId=c.req.param('organizationId'), competitionId=c.req.param('competitionId'), entryId=c.req.param('entryId');
  const competition=await getCompetition(c,organizationId,competitionId);
  if(!competition) return c.json({error:{code:'COMPETITION_NOT_FOUND',message:'Competition not found.'}},404);
  if(competition.status!=='open' || competition.results_published_at) return c.json({error:{code:'SCORING_CLOSED',message:'This competition is not accepting score submissions.'}},409);
  if(!await isAssigned(c,organizationId,competitionId,c.get('user').id))
    return c.json({error:{code:'FORBIDDEN',message:'Only an assigned judge can submit this scorecard.'}},403);
  const result=await db(c).prepare(`UPDATE competition_scorecards SET status='submitted',submitted_at=?,updated_at=?
    WHERE organization_id=? AND competition_id=? AND entry_id=? AND judge_user_id=? AND status='draft'
    AND (SELECT COUNT(*) FROM competition_score_items i WHERE i.scorecard_id=competition_scorecards.id)=
        (SELECT COUNT(*) FROM competition_criteria cr WHERE cr.organization_id=? AND cr.competition_id=?)`)
    .bind(new Date().toISOString(),new Date().toISOString(),organizationId,competitionId,entryId,c.get('user').id,organizationId,competitionId).run();
  if(!result.meta.changes) return c.json({error:{code:'SCORECARD_NOT_READY',message:'Save a complete scorecard before submitting. Submitted scorecards cannot be edited.'}},409);
  const card=await db(c).prepare('SELECT id FROM competition_scorecards WHERE organization_id=? AND competition_id=? AND entry_id=? AND judge_user_id=?')
    .bind(organizationId,competitionId,entryId,c.get('user').id).first<{id:string}>();
  await audit(c,{organizationId,competitionId,entryId,scorecardId:card?.id,action:'submitted'});
  return c.json({submitted:true});
});

scoringRoutes.post('/organizations/:organizationId/competitions/:competitionId/scorecards/:scorecardId/lock', async (c) => {
  const organizationId=c.req.param('organizationId'),competitionId=c.req.param('competitionId');
  const m=await member(c,organizationId);
  if(!m) return c.json({error:{code:'ORGANIZATION_NOT_FOUND',message:'Organization not found.'}},404);
  if(!manager(m.role)) return c.json({error:{code:'FORBIDDEN',message:'Only organization managers can lock submitted scorecards.'}},403);
  const competition=await getCompetition(c,organizationId,competitionId);
  if(!competition) return c.json({error:{code:'COMPETITION_NOT_FOUND',message:'Competition not found.'}},404);
  if(competition.results_published_at) return c.json({error:{code:'RESULTS_PUBLISHED',message:'Scorecards cannot be changed after results are published.'}},409);
  const result=await db(c).prepare(`UPDATE competition_scorecards SET status='locked',locked_at=?,updated_at=?
    WHERE organization_id=? AND competition_id=? AND id=? AND status='submitted'`)
    .bind(new Date().toISOString(),new Date().toISOString(),organizationId,competitionId,c.req.param('scorecardId')).run();
  if(!result.meta.changes) return c.json({error:{code:'SCORECARD_NOT_SUBMITTED',message:'Only submitted scorecards can be locked.'}},409);
  await audit(c,{organizationId,competitionId,scorecardId:c.req.param('scorecardId'),action:'locked'});
  return c.json({locked:true});
});

// Rankings use the average of submitted/locked judge totals. Equal scores share a rank.
scoringRoutes.get('/organizations/:organizationId/competitions/:competitionId/results', async (c) => {
  const organizationId=c.req.param('organizationId'),competitionId=c.req.param('competitionId');
  const m=await member(c,organizationId);
  if(!m) return c.json({error:{code:'ORGANIZATION_NOT_FOUND',message:'Organization not found.'}},404);
  if(!manager(m.role)) return c.json({error:{code:'FORBIDDEN',message:'Only organization managers can view results.'}},403);
  const competition=await getCompetition(c,organizationId,competitionId);
  if(!competition) return c.json({error:{code:'COMPETITION_NOT_FOUND',message:'Competition not found.'}},404);
  const [criteria,judges,entries,scoreItems,progress,rows]=await Promise.all([
    db(c).prepare('SELECT id,name,max_score,weight_percent FROM competition_criteria WHERE organization_id=? AND competition_id=? ORDER BY sort_order,name')
      .bind(organizationId,competitionId).all<{id:string;name:string;max_score:number;weight_percent:number}>(),
    db(c).prepare(`SELECT j.user_id,u.name,u.email FROM competition_judges j
      INNER JOIN organization_members judge_member ON judge_member.organization_id=j.organization_id AND judge_member.user_id=j.user_id AND judge_member.role='judge'
      INNER JOIN user u ON u.id=j.user_id WHERE j.organization_id=? AND j.competition_id=? ORDER BY u.name`)
      .bind(organizationId,competitionId).all<Record<string,unknown>>(),
    db(c).prepare('SELECT COUNT(*) AS total FROM competition_entries WHERE organization_id=? AND competition_id=?')
      .bind(organizationId,competitionId).first<{total:number}>(),
    db(c).prepare(`SELECT sc.entry_id,sc.judge_user_id,u.name AS judge_name,si.criterion_id,
        cr.name AS criterion_name,si.score,si.comment,cr.max_score,cr.weight_percent
      FROM competition_score_items si
      INNER JOIN competition_scorecards sc ON sc.id=si.scorecard_id AND sc.organization_id=si.organization_id
      INNER JOIN user u ON u.id=sc.judge_user_id
      INNER JOIN competition_judges assigned ON assigned.organization_id=sc.organization_id AND assigned.competition_id=sc.competition_id AND assigned.user_id=sc.judge_user_id
      INNER JOIN organization_members judge_member ON judge_member.organization_id=assigned.organization_id AND judge_member.user_id=assigned.user_id AND judge_member.role='judge'
      INNER JOIN competition_criteria cr ON cr.id=si.criterion_id AND cr.organization_id=si.organization_id
      WHERE sc.organization_id=? AND sc.competition_id=?
      ORDER BY sc.entry_id,u.name,cr.sort_order,cr.name`)
      .bind(organizationId,competitionId).all<Record<string,unknown>>(),
    db(c).prepare(`SELECT ce.id AS entry_id,r.full_name,r.team_name,cc.name AS category_name,
        j.user_id AS judge_user_id,u.name AS judge_name,sc.id AS scorecard_id,
        COALESCE(sc.status,'not_started') AS status,sc.total_weighted_score,sc.submitted_at,sc.locked_at
      FROM competition_entries ce
      INNER JOIN event_registrations r ON r.id=ce.registration_id
      INNER JOIN competition_categories cc ON cc.id=ce.category_id
      CROSS JOIN competition_judges j
      INNER JOIN organization_members judge_member ON judge_member.organization_id=j.organization_id AND judge_member.user_id=j.user_id AND judge_member.role='judge'
      INNER JOIN user u ON u.id=j.user_id
      LEFT JOIN competition_scorecards sc ON sc.organization_id=ce.organization_id
        AND sc.competition_id=ce.competition_id AND sc.entry_id=ce.id AND sc.judge_user_id=j.user_id
      WHERE ce.organization_id=? AND ce.competition_id=? AND j.organization_id=? AND j.competition_id=?
      ORDER BY cc.sort_order,cc.name,r.full_name,u.name`)
      .bind(organizationId,competitionId,organizationId,competitionId).all<Record<string,unknown>>(),
    db(c).prepare(`SELECT ce.id AS entry_id,r.full_name,r.team_name,cc.name AS category_name,
        COUNT(sc.id) AS submitted_judges,AVG(sc.total_weighted_score) AS average_score,
        MIN(sc.total_weighted_score) AS lowest_score,MAX(sc.total_weighted_score) AS highest_score
      FROM competition_entries ce
      INNER JOIN event_registrations r ON r.id=ce.registration_id
      INNER JOIN competition_categories cc ON cc.id=ce.category_id
      LEFT JOIN competition_scorecards sc ON sc.organization_id=ce.organization_id AND sc.competition_id=ce.competition_id
        AND sc.entry_id=ce.id AND sc.status IN ('submitted','locked')
        AND EXISTS (SELECT 1 FROM competition_judges assigned WHERE assigned.organization_id=sc.organization_id AND assigned.competition_id=sc.competition_id AND assigned.user_id=sc.judge_user_id)
        AND EXISTS (SELECT 1 FROM organization_members judge_member WHERE judge_member.organization_id=sc.organization_id AND judge_member.user_id=sc.judge_user_id AND judge_member.role='judge')
      WHERE ce.organization_id=? AND ce.competition_id=?
      GROUP BY ce.id,r.full_name,r.team_name,cc.name ORDER BY cc.name,average_score DESC`)
      .bind(organizationId,competitionId).all<Record<string,unknown>>(),
  ]);
  const judgeCount=judges.results.length, entryCount=Number(entries?.total??0);
  const requiredScorecards=judgeCount*entryCount;
  const submittedScorecards=progress.results.filter(x=>x.status==='submitted'||x.status==='locked').length;
  const byCategory=new Map<string,Record<string,unknown>[]>();
  for(const row of rows.results){const key=String(row.category_name);const group=byCategory.get(key)??[];group.push(row);byCategory.set(key,group);}
  const rankings=[...byCategory.entries()].map(([category,items])=>{
    let prior:number|null=null,rank=0;
    const ranked=items.map((item,index)=>{
      const score=item.average_score===null?null:Number(item.average_score);
      if(score!==null && (prior===null || Math.abs(score-prior)>0.000001)) rank=index+1;
      prior=score;
      return {...item,rank:score===null?null:rank,average_score:score===null?null:Number(score.toFixed(4)),
        lowest_score:item.lowest_score===null?null:Number(Number(item.lowest_score).toFixed(4)),
        highest_score:item.highest_score===null?null:Number(Number(item.highest_score).toFixed(4))};
    });
    return {category,entries:ranked};
  });
  const criteriaWeight=criteria.results.reduce((sum,item)=>sum+Number(item.weight_percent),0);
  return c.json({
    published:Boolean(competition.results_published_at),publishedAt:competition.results_published_at,
    competitionStatus:competition.status,criteria:criteria.results,judges:judges.results,
    summary:{entryCount,judgeCount,requiredScorecards,submittedScorecards,
      pendingScorecards:Math.max(0,requiredScorecards-submittedScorecards),criteriaWeight:Number(criteriaWeight.toFixed(4))},
    scorecards:progress.results,scoreItems:scoreItems.results,rankings,
  });
});

scoringRoutes.post('/organizations/:organizationId/competitions/:competitionId/results/publication', async (c) => {
  const organizationId=c.req.param('organizationId'),competitionId=c.req.param('competitionId');
  const m=await member(c,organizationId);
  if(!m) return c.json({error:{code:'ORGANIZATION_NOT_FOUND',message:'Organization not found.'}},404);
  if(!manager(m.role)) return c.json({error:{code:'FORBIDDEN',message:'Only organization managers can publish results.'}},403);
  const parsed=publishSchema.safeParse(await c.req.json().catch(()=>null));
  if(!parsed.success) return bad(c,parsed);
  const competition=await getCompetition(c,organizationId,competitionId);
  if(!competition) return c.json({error:{code:'COMPETITION_NOT_FOUND',message:'Competition not found.'}},404);

  if(parsed.data.published){
    if(competition.results_published_at) return c.json({published:true,publishedAt:competition.results_published_at,alreadyPublished:true});
    if(!['closed','completed'].includes(competition.status))
      return c.json({error:{code:'COMPETITION_MUST_BE_CLOSED',message:'Close or complete the competition before publishing results.'}},409);
    const [criteria,counts]=await Promise.all([
      db(c).prepare('SELECT COUNT(*) AS total,COALESCE(SUM(weight_percent),0) AS weight FROM competition_criteria WHERE organization_id=? AND competition_id=?')
        .bind(organizationId,competitionId).first<{total:number;weight:number}>(),
      db(c).prepare(`SELECT
          (SELECT COUNT(*) FROM competition_entries WHERE organization_id=? AND competition_id=?) AS entries,
          (SELECT COUNT(*) FROM competition_judges cj INNER JOIN organization_members jm ON jm.organization_id=cj.organization_id AND jm.user_id=cj.user_id AND jm.role='judge' WHERE cj.organization_id=? AND cj.competition_id=?) AS judges,
          (SELECT COUNT(*) FROM competition_entries ce CROSS JOIN competition_judges cj
            INNER JOIN organization_members jm ON jm.organization_id=cj.organization_id AND jm.user_id=cj.user_id AND jm.role='judge'
            LEFT JOIN competition_scorecards sc ON sc.organization_id=ce.organization_id
              AND sc.competition_id=ce.competition_id AND sc.entry_id=ce.id AND sc.judge_user_id=cj.user_id
            WHERE ce.organization_id=? AND ce.competition_id=? AND cj.organization_id=? AND cj.competition_id=?
              AND (sc.id IS NULL OR sc.status NOT IN ('submitted','locked'))) AS pending`)
        .bind(organizationId,competitionId,organizationId,competitionId,organizationId,competitionId,organizationId,competitionId)
        .first<{entries:number;judges:number;pending:number}>(),
    ]);
    if(!Number(criteria?.total??0))
      return c.json({error:{code:'CRITERIA_REQUIRED',message:'Add at least one judging criterion before publishing.'}},409);
    if(Math.abs(Number(criteria?.weight??0)-100)>0.0001)
      return c.json({error:{code:'CRITERIA_WEIGHTS_INVALID',message:'Judging criteria weights must total exactly 100% before publishing.',weight:Number(criteria?.weight??0)}},409);
    if(!Number(counts?.entries??0))
      return c.json({error:{code:'ENTRIES_REQUIRED',message:'Add at least one participant before publishing results.'}},409);
    if(!Number(counts?.judges??0))
      return c.json({error:{code:'JUDGES_REQUIRED',message:'Assign at least one judge before publishing results.'}},409);
    if(Number(counts?.pending??0)>0)
      return c.json({error:{code:'SCORECARDS_INCOMPLETE',message:'Every assigned judge must submit a scorecard for every participant before results can be published.',pendingScorecards:Number(counts?.pending??0)}},409);
  }

  const now=new Date().toISOString(), publishedAt=parsed.data.published?now:null;
  await db(c).batch([
    db(c).prepare('UPDATE competitions SET results_published_at=?,updated_at=? WHERE organization_id=? AND id=?')
      .bind(publishedAt,now,organizationId,competitionId),
    db(c).prepare(`INSERT INTO competition_scoring_audit
      (id,organization_id,competition_id,entry_id,scorecard_id,actor_user_id,action,details_json,created_at)
      VALUES (?,?,?,NULL,NULL,?,?,?,?)`)
      .bind(crypto.randomUUID(),organizationId,competitionId,c.get('user').id,
        parsed.data.published?'results_published':'results_unpublished',JSON.stringify({published:parsed.data.published}),now),
  ]);
  return c.json({published:parsed.data.published,publishedAt});
});

scoringRoutes.get('/organizations/:organizationId/competitions/:competitionId/scoring-history', async (c) => {
  const organizationId=c.req.param('organizationId'),competitionId=c.req.param('competitionId');
  const m=await member(c,organizationId);
  if(!m) return c.json({error:{code:'ORGANIZATION_NOT_FOUND',message:'Organization not found.'}},404);
  if(!manager(m.role)) return c.json({error:{code:'FORBIDDEN',message:'Only organization managers can view scoring history.'}},403);
  const rows=await db(c).prepare(`SELECT a.id,a.entry_id,a.scorecard_id,a.actor_user_id,u.name AS actor_name,
      a.action,a.details_json,a.created_at
    FROM competition_scoring_audit a INNER JOIN user u ON u.id=a.actor_user_id
    WHERE a.organization_id=? AND a.competition_id=? ORDER BY a.created_at DESC LIMIT 500`)
    .bind(organizationId,competitionId).all();
  return c.json({history:rows.results});
});
