import { useEffect, useState, type FormEvent } from 'react';
import CompetitionResults from './CompetitionResults';

type EventOption = { id: string; title: string };
type ParticipantOption = { id: string; fullName: string; email: string; teamName: string; eventId: string };
type Competition = { id: string; eventId: string; eventTitle: string; name: string; description: string; competitionType: string; status: string; categoryCount: number; entryCount: number; judgeCount: number };
type Category = { id: string; name: string; description: string };
type Criterion = { id: string; name: string; description: string; max_score: number; weight_percent: number };
type Judge = { id: string; name: string; email: string };
type Entry = { id: string; categoryId: string; registrationId: string; fullName: string; email: string; teamName: string; affiliation: string };
type Detail = { competition: Competition; categories: Category[]; criteria: Criterion[]; judges: Judge[]; entries: Entry[]; availableParticipants: ParticipantOption[] };

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';
async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options, credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const data = await response.json().catch(() => ({})) as T & { error?: { message?: string } };
  if (!response.ok) throw new Error(data.error?.message ?? `Request failed (${response.status})`);
  return data;
}

export default function Competitions({ organizationId, events }: { organizationId: string; events: EventOption[] }) {
  const [items, setItems] = useState<Competition[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [judges, setJudges] = useState<Judge[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [create, setCreate] = useState({ eventId: '', name: '', description: '', competitionType: 'individual' });
  const [category, setCategory] = useState({ name: '', description: '' });
  const [criterion, setCriterion] = useState({ name: '', description: '', maxScore: '100', weightPercent: '' });
  const [entry, setEntry] = useState({ registrationId: '', categoryId: '' });
  const [judgeId, setJudgeId] = useState('');

  const base = `/api/v1/organizations/${organizationId}`;
  async function loadList(preferredId = selectedId) {
    if (!organizationId) { setItems([]); setDetail(null); return; }
    const result = await request<{ competitions: Competition[] }>(`${base}/competitions`);
    setItems(result.competitions);
    const nextId = result.competitions.some((x) => x.id === preferredId) ? preferredId : result.competitions[0]?.id ?? '';
    setSelectedId(nextId);
    if (nextId) await loadDetail(nextId);
    else setDetail(null);
  }
  async function loadDetail(id: string) {
    const result = await request<Detail>(`${base}/competitions/${id}`);
    setDetail(result);
    setEntry((current) => ({ ...current, categoryId: current.categoryId && result.categories.some((x) => x.id === current.categoryId) ? current.categoryId : result.categories[0]?.id ?? '' }));
    setEntry((current) => ({ ...current, registrationId: result.availableParticipants[0]?.id ?? '' }));
  }
  useEffect(() => {
    let active = true;
    if (!organizationId) return;
    Promise.all([
      request<{ competitions: Competition[] }>(`/api/v1/organizations/${organizationId}/competitions`),
      request<{ judges: Judge[] }>(`/api/v1/organizations/${organizationId}/competition-judges`),
    ]).then(async ([list, judgeList]) => {
      if (!active) return;
      setItems(list.competitions);
      setJudges(judgeList.judges);
      const first = list.competitions[0]?.id ?? '';
      setSelectedId(first);
      if (first) {
        const data = await request<Detail>(`/api/v1/organizations/${organizationId}/competitions/${first}`);
        if (active) setDetail(data);
      } else setDetail(null);
    }).catch((err: Error) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [organizationId]);

  async function run(action: () => Promise<void>, message: string) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); setNotice(message); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  async function createCompetition(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      const result = await request<{ competition: { id: string } }>(`${base}/competitions`, { method: 'POST', body: JSON.stringify(create) });
      setCreate({ eventId: '', name: '', description: '', competitionType: 'individual' });
      await loadList(result.competition.id);
    }, 'Competition created.');
  }
  async function addCategory(event: FormEvent) {
    event.preventDefault(); if (!selectedId) return;
    await run(async () => {
      await request(`${base}/competitions/${selectedId}/categories`, { method: 'POST', body: JSON.stringify(category) });
      setCategory({ name: '', description: '' }); await loadDetail(selectedId); await loadList(selectedId);
    }, 'Category added.');
  }
  async function addCriterion(event: FormEvent) {
    event.preventDefault(); if (!selectedId) return;
    await run(async () => {
      await request(`${base}/competitions/${selectedId}/criteria`, { method: 'POST', body: JSON.stringify({ ...criterion, maxScore: Number(criterion.maxScore), weightPercent: Number(criterion.weightPercent) }) });
      setCriterion({ name: '', description: '', maxScore: '100', weightPercent: '' }); await loadDetail(selectedId);
    }, 'Judging criterion added.');
  }
  async function assignJudge(event: FormEvent) {
    event.preventDefault(); if (!selectedId || !judgeId) return;
    await run(async () => {
      await request(`${base}/competitions/${selectedId}/judges`, { method: 'POST', body: JSON.stringify({ userId: judgeId }) });
      setJudgeId(''); await loadDetail(selectedId); await loadList(selectedId);
    }, 'Judge assigned.');
  }
  async function addEntry(event: FormEvent) {
    event.preventDefault(); if (!selectedId) return;
    await run(async () => {
      await request(`${base}/competitions/${selectedId}/entries`, { method: 'POST', body: JSON.stringify(entry) });
      await loadDetail(selectedId); await loadList(selectedId);
    }, 'Participant added to competition.');
  }
  async function updateStatus(status: string) {
    if (!selectedId) return;
    await run(async () => {
      await request(`${base}/competitions/${selectedId}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await loadDetail(selectedId); await loadList(selectedId);
    }, 'Competition status updated.');
  }
  async function removeCompetition() {
    if (!selectedId || !window.confirm('Delete this competition and its categories, criteria, assignments, and entries? Event registrations will remain unchanged.')) return;
    await run(async () => {
      await request(`${base}/competitions/${selectedId}`, { method: 'DELETE' });
      await loadList('');
    }, 'Competition deleted.');
  }
  async function editCompetition() {
    if (!selectedId || !detail) return;
    const name = window.prompt('Competition name', detail.competition.name); if (name === null) return;
    const description = window.prompt('Competition description', detail.competition.description); if (description === null) return;
    await run(async () => { await request(base + '/competitions/' + selectedId, { method: 'PUT', body: JSON.stringify({ name, description, competitionType: detail.competition.competitionType }) }); await loadDetail(selectedId); await loadList(selectedId); }, 'Competition details updated.');
  }
  async function editCategory(item: Category) {
    if (!selectedId) return;
    const name = window.prompt('Category name', item.name); if (name === null) return;
    const description = window.prompt('Category description', item.description); if (description === null) return;
    await run(async () => { await request(base + '/competitions/' + selectedId + '/categories/' + item.id, { method: 'PUT', body: JSON.stringify({ name, description }) }); await loadDetail(selectedId); }, 'Category updated.');
  }
  async function removeCategory(id: string) {
    if (!selectedId || !window.confirm('Delete this category? Contestant entries assigned to it will also be removed.')) return;
    await run(async () => { await request(base + '/competitions/' + selectedId + '/categories/' + id, { method: 'DELETE' }); await loadDetail(selectedId); await loadList(selectedId); }, 'Category deleted.');
  }
  async function editCriterion(item: Criterion) {
    if (!selectedId) return;
    const name = window.prompt('Criterion name', item.name); if (name === null) return;
    const description = window.prompt('Criterion description', item.description); if (description === null) return;
    const maxScore = window.prompt('Maximum score', String(item.max_score)); if (maxScore === null) return;
    const weightPercent = window.prompt('Weight (%)', String(item.weight_percent)); if (weightPercent === null) return;
    await run(async () => { await request(base + '/competitions/' + selectedId + '/criteria/' + item.id, { method: 'PUT', body: JSON.stringify({ name, description, maxScore: Number(maxScore), weightPercent: Number(weightPercent) }) }); await loadDetail(selectedId); }, 'Judging criterion updated.');
  }
  async function removeCriterion(id: string) {
    if (!selectedId || !window.confirm('Delete this judging criterion?')) return;
    await run(async () => { await request(base + '/competitions/' + selectedId + '/criteria/' + id, { method: 'DELETE' }); await loadDetail(selectedId); }, 'Judging criterion deleted.');
  }
  async function removeJudge(id: string) {
    if (!selectedId || !window.confirm('Remove this judge from the competition?')) return;
    await run(async () => { await request(base + '/competitions/' + selectedId + '/judges/' + id, { method: 'DELETE' }); await loadDetail(selectedId); await loadList(selectedId); }, 'Judge removed.');
  }
  async function removeEntry(id: string) {
    if (!selectedId) return;
    await run(async () => {
      await request(`${base}/competitions/${selectedId}/entries/${id}`, { method: 'DELETE' });
      await loadDetail(selectedId); await loadList(selectedId);
    }, 'Participant removed from competition.');
  }

  return <section className="panel" id="competitions">
    <div className="panel-heading"><div><span className="section-kicker">COMPETITION MANAGEMENT</span><h2>Competitions</h2><p className="muted">Set up competitions, categories, participants, judging criteria, and judges for your events.</p></div></div>
    {error && <div className="alert alert-error" role="alert">{error}<button onClick={() => setError('')}>×</button></div>}
    {notice && <div className="alert alert-success" role="status">{notice}<button onClick={() => setNotice('')}>×</button></div>}
    <div className="competition-create">
      <h3>Create a competition</h3>
      {events.length ? <form className="competition-form" onSubmit={createCompetition}>
        <label>Event<select required value={create.eventId} onChange={(e) => setCreate({ ...create, eventId: e.target.value })}><option value="">Select event</option>{events.map((event) => <option key={event.id} value={event.id}>{event.title}</option>)}</select></label>
        <label>Competition name<input required minLength={2} maxLength={160} value={create.name} onChange={(e) => setCreate({ ...create, name: e.target.value })} placeholder="e.g. Vocal Solo Competition" /></label>
        <label>Entry type<select value={create.competitionType} onChange={(e) => setCreate({ ...create, competitionType: e.target.value })}><option value="individual">Individual</option><option value="team">Team</option><option value="both">Individual and team</option></select></label>
        <label>Description<input maxLength={5000} value={create.description} onChange={(e) => setCreate({ ...create, description: e.target.value })} placeholder="Optional description" /></label>
        <button className="button button-primary" disabled={busy || !create.eventId || !create.name.trim()}>{busy ? 'Saving…' : '＋ Create competition'}</button>
      </form> : <p className="muted">Create an event first before adding competitions.</p>}
    </div>
    {items.length > 0 && <div className="competition-workspace">
      <div className="competition-list"><h3>Your competitions</h3>{items.map((item) => <button type="button" key={item.id} className={`competition-select ${selectedId === item.id ? 'active' : ''}`} onClick={() => { setSelectedId(item.id); loadDetail(item.id).catch((err: Error) => setError(err.message)); }}><strong>{item.name}</strong><small>{item.eventTitle}</small><span>{item.categoryCount} categories · {item.entryCount} entries · {item.judgeCount} judges</span></button>)}</div>
      {detail && <div className="competition-detail">
        <div className="panel-heading"><div><span className="section-kicker">{detail.competition.eventTitle}</span><h3>{detail.competition.name}</h3><p className="muted">{detail.competition.description || 'No description provided.'} · {detail.competition.competitionType} entries</p></div><div className="competition-status-actions"><select aria-label="Competition status" value={detail.competition.status} disabled={busy} onChange={(e) => updateStatus(e.target.value)}><option value="draft">Draft</option><option value="open">Open</option><option value="closed">Closed</option><option value="completed">Completed</option></select><button className="small-action" disabled={busy} onClick={editCompetition}>Edit</button><button className="small-action danger-action" disabled={busy} onClick={removeCompetition}>Delete</button></div></div>
        <div className="competition-columns">
          <div className="competition-block"><h4>Categories <span>{detail.categories.length}</span></h4><form onSubmit={addCategory}><label>Category name<input required minLength={2} maxLength={120} value={category.name} onChange={(e) => setCategory({ ...category, name: e.target.value })} placeholder="e.g. Junior Division" /></label><label>Description<input value={category.description} onChange={(e) => setCategory({ ...category, description: e.target.value })} placeholder="Optional" /></label><button className="button button-outline" disabled={busy || !category.name.trim()}>Add category</button></form>{detail.categories.map((x) => <div className="competition-item" key={x.id}><strong>{x.name}</strong><small>{x.description || 'No description'}</small><div><button className="small-action" disabled={busy} onClick={() => editCategory(x)}>Edit</button> <button className="small-action danger-action" disabled={busy} onClick={() => removeCategory(x.id)}>Delete</button></div></div>)}</div>
          <div className="competition-block"><h4>Judging criteria <span>{detail.criteria.length}</span></h4><form onSubmit={addCriterion}><label>Criterion<input required minLength={2} maxLength={120} value={criterion.name} onChange={(e) => setCriterion({ ...criterion, name: e.target.value })} placeholder="e.g. Technical Skill" /></label><label>Description<input value={criterion.description} onChange={(e) => setCriterion({ ...criterion, description: e.target.value })} placeholder="Optional" /></label><div className="form-two"><label>Maximum score<input required type="number" min="0.01" max="1000" step="0.01" value={criterion.maxScore} onChange={(e) => setCriterion({ ...criterion, maxScore: e.target.value })} /></label><label>Weight (%)<input required type="number" min="0.01" max="100" step="0.01" value={criterion.weightPercent} onChange={(e) => setCriterion({ ...criterion, weightPercent: e.target.value })} /></label></div><button className="button button-outline" disabled={busy || !criterion.name.trim() || !criterion.weightPercent}>Add criterion</button></form>{detail.criteria.map((x) => <div className="competition-item" key={x.id}><strong>{x.name}</strong><small>Max {x.max_score} · Weight {x.weight_percent}%</small><div><button className="small-action" disabled={busy} onClick={() => editCriterion(x)}>Edit</button> <button className="small-action danger-action" disabled={busy} onClick={() => removeCriterion(x.id)}>Delete</button></div></div>)}<p className="form-hint">Current criteria weight: {detail.criteria.reduce((sum, item) => sum + Number(item.weight_percent), 0).toFixed(2)}%. The total must equal exactly 100% before judges can submit scorecards and results can be published.</p></div>
        </div>
        <div className="competition-columns">
          <div className="competition-block"><h4>Assigned judges <span>{detail.judges.length}</span></h4><form onSubmit={assignJudge}><label>Organization judge<select value={judgeId} onChange={(e) => setJudgeId(e.target.value)}><option value="">Select a judge</option>{judges.filter((j) => !detail.judges.some((a) => a.id === j.id)).map((j) => <option key={j.id} value={j.id}>{j.name} · {j.email}</option>)}</select></label><button className="button button-outline" disabled={busy || !judgeId}>Assign judge</button></form>{detail.judges.map((j) => <div className="competition-item" key={j.id}><strong>{j.name}</strong><small>{j.email}</small><button className="small-action danger-action" disabled={busy} onClick={() => removeJudge(j.id)}>Remove</button></div>)}{!judges.length && <p className="form-hint">No organization members have the Judge role yet. Invite a member as a Judge in organization management first.</p>}</div>
          <div className="competition-block"><h4>Contestants / entries <span>{detail.entries.length}</span></h4><form onSubmit={addEntry}><label>Confirmed participant<select required value={entry.registrationId} onChange={(e) => setEntry({ ...entry, registrationId: e.target.value })}><option value="">Select participant</option>{detail.availableParticipants.map((p) => <option key={p.id} value={p.id}>{p.fullName}{p.teamName ? ` · ${p.teamName}` : ''}</option>)}</select></label><label>Competition category<select required value={entry.categoryId} onChange={(e) => setEntry({ ...entry, categoryId: e.target.value })}><option value="">Select category</option>{detail.categories.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label><button className="button button-outline" disabled={busy || !entry.registrationId || !entry.categoryId}>Add contestant</button></form>{detail.entries.map((x) => <div className="competition-item" key={x.id}><strong>{x.fullName}{x.teamName ? ` · ${x.teamName}` : ''}</strong><small>{detail.categories.find((c) => c.id === x.categoryId)?.name ?? 'Category'} · {x.affiliation || x.email}</small><button className="small-action danger-action" disabled={busy} onClick={() => removeEntry(x.id)}>Remove</button></div>)}{!detail.availableParticipants.length && <p className="form-hint">No unassigned confirmed participants are available for this event. Review registrations under Participants.</p>}</div>
        </div>
      </div>}
    </div>}
    {selectedId && detail && <CompetitionResults organizationId={organizationId} competitionId={selectedId} competitionStatus={detail.competition.status} />}
    {!items.length && <div className="empty-events"><strong>No competitions yet</strong><p>Create your first competition using the form above.</p></div>}
  </section>;
}
