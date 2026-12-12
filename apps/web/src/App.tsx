import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import PublicEventPage from './PublicEventPage';

type User = { id: string; name: string; email: string };
type Organization = { id: string; name: string; slug: string; role?: string };
type EventItem = {
  id: string; title: string; slug: string; description: string; eventType: string;
  venue: string; startsAt: string; endsAt: string; status: string; createdAt?: string;
};
type Plan = { code: string; name: string; monthlyPricePhp: number; annualPricePhp: number;
  maxMembers: number; registrationsPerMonth: number; storageMb: number; apiCallsPerDay: number };
type ApiError = { error?: { message?: string; code?: string } };

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';
const money = (value: number) => new Intl.NumberFormat('en-PH', {
  style: 'currency', currency: 'PHP', maximumFractionDigits: 0,
}).format(value);
const dateLabel = (value: string) => new Date(value).toLocaleDateString('en-PH', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila',
});
const slugify = (value: string) => value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options, credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const data = await response.json().catch(() => ({})) as T & ApiError;
  if (!response.ok) throw new Error(data.error?.message ?? `Request failed (${response.status})`);
  return data;
}

function DashboardApp() {
  const [user, setUser] = useState<User | null>(null);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [organizationId, setOrganizationId] = useState('');
  const [events, setEvents] = useState<EventItem[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [usage, setUsage] = useState<{ plan: string; usage: Record<string, { used: number; limit: number }> } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' });
  const [orgName, setOrgName] = useState('');
  const [showOrgForm, setShowOrgForm] = useState(false);
  const [showEventForm, setShowEventForm] = useState(false);
  const [eventForm, setEventForm] = useState({
    title: '', eventType: 'seminar', description: '', venue: '',
    startsAt: '', endsAt: '', status: 'draft',
  });

  const selectedOrganization = useMemo(
    () => organizations.find((item) => item.id === organizationId) ?? null,
    [organizations, organizationId],
  );

  const loadOrganizations = useCallback(async () => {
    const result = await api<{ organizations: Organization[] }>('/api/v1/organizations');
    setOrganizations(result.organizations);
    setOrganizationId((current) => current && result.organizations.some((o) => o.id === current)
      ? current : result.organizations[0]?.id ?? '');
  }, []);

  const loadEvents = useCallback(async (id: string) => {
    if (!id) { setEvents([]); return; }
    const result = await api<{ events: EventItem[] }>(`/api/v1/organizations/${id}/events`);
    setEvents(result.events);
  }, []);

  const loadBilling = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const result = await api<{ plan: string; usage: Record<string, { used: number; limit: number }> }>(`/api/v1/organizations/${id}/usage`);
      setUsage(result);
    } catch { setUsage(null); }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      api<{ user: User | null }>('/api/auth/get-session'),
      api<{ plans: Plan[] }>('/api/v1/plans').catch(() => ({ plans: [] })),
    ]).then(async ([session, planResult]) => {
      if (!active) return;
      setUser(session.user);
      setPlans(planResult.plans);
      if (session.user) await loadOrganizations();
    }).catch((err: Error) => {
      if (active) setError(err.message);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadOrganizations]);

  useEffect(() => {
    if (!organizationId) return;
    loadEvents(organizationId).catch((err: Error) => setError(err.message));
    loadBilling(organizationId);
  }, [organizationId, loadEvents, loadBilling]);

  async function handleAuth(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const endpoint = authMode === 'signup' ? '/api/auth/sign-up/email' : '/api/auth/sign-in/email';
      const payload = authMode === 'signup'
        ? { name: authForm.name, email: authForm.email, password: authForm.password }
        : { email: authForm.email, password: authForm.password };
      const result = await api<{ user: User }>(endpoint, { method: 'POST', body: JSON.stringify(payload) });
      setUser(result.user);
      await loadOrganizations();
      setNotice(authMode === 'signup' ? 'Your account is ready. Create your organization to get started.' : 'Welcome back.');
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function handleSignOut() {
    setBusy(true);
    try {
      await api('/api/auth/sign-out', { method: 'POST', body: JSON.stringify({}) });
      setUser(null); setOrganizations([]); setEvents([]); setOrganizationId(''); setUsage(null);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function createOrganization(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const baseSlug = slugify(orgName) || 'organization';
      const slug = `${baseSlug.slice(0, 39)}-${crypto.randomUUID().slice(0, 8)}`;
      await api('/api/v1/organizations', { method: 'POST', body: JSON.stringify({ name: orgName, slug }) });
      setOrgName(''); setShowOrgForm(false); await loadOrganizations();
      setNotice('Organization created successfully.');
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function createEvent(event: FormEvent) {
    event.preventDefault();
    if (!organizationId) return;
    setBusy(true); setError('');
    try {
      const slug = slugify(eventForm.title);
      await api(`/api/v1/organizations/${organizationId}/events`, {
        method: 'POST',
        body: JSON.stringify({
          ...eventForm, slug,
          startsAt: new Date(eventForm.startsAt).toISOString(),
          endsAt: new Date(eventForm.endsAt).toISOString(),
        }),
      });
      setShowEventForm(false);
      setEventForm({ title: '', eventType: 'seminar', description: '', venue: '', startsAt: '', endsAt: '', status: 'draft' });
      await loadEvents(organizationId);
      setNotice('Event created. Publish it when registration is ready.');
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function updateEventStatus(item: EventItem, status: string) {
    if (!organizationId) return;
    setBusy(true); setError('');
    try {
      await api(`/api/v1/organizations/${organizationId}/events/${item.id}`, {
        method: 'PATCH', body: JSON.stringify({ status }),
      });
      await loadEvents(organizationId);
      setNotice(status === 'published' ? 'Event published. Its public registration page is now available.' : 'Event updated.');
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function copyPublicLink(slug: string) {
    const link = `${window.location.origin}/events/${slug}`;
    try { await navigator.clipboard.writeText(link); setNotice('Public event link copied.'); }
    catch { setNotice(link); }
  }

  if (loading) return <main className="loading-screen"><div className="loader" /><p>Preparing your workspace…</p></main>;

  if (!user) return (
    <main className="auth-layout">
      <section className="auth-story">
        <a className="brand brand-light" href="/"><span className="brand-mark">E</span><span>EventPilot</span></a>
        <div className="story-content">
          <p className="eyebrow">THE EVENT OPERATIONS WORKSPACE</p>
          <h1>Make every event <span>run smoothly.</span></h1>
          <p>One place for registration, teams, attendance, competitions, and results. Built for organizations that bring people together.</p>
          <div className="story-points"><span>01 / Plan events</span><span>02 / Welcome participants</span><span>03 / Deliver results</span></div>
        </div>
        <p className="story-foot">© {new Date().getFullYear()} EventPilot · All-in-One Event Management</p>
      </section>
      <section className="auth-panel">
        <form className="auth-card" onSubmit={handleAuth}>
          <span className="form-kicker">{authMode === 'signin' ? 'YOUR WORKSPACE AWAITS' : 'GET STARTED'}</span>
          <h2>{authMode === 'signin' ? 'Welcome back' : 'Create your account'}</h2>
          <p className="muted">{authMode === 'signin' ? 'Sign in to manage your organization and events.' : 'Start organizing your events with EventPilot.'}</p>
          {authMode === 'signup' && <label>Full name<input required minLength={2} value={authForm.name} onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })} placeholder="Your name" /></label>}
          <label>Email address<input required type="email" value={authForm.email} onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })} placeholder="you@example.com" autoComplete="email" /></label>
          <label>Password<input required type="password" minLength={12} value={authForm.password} onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })} placeholder="At least 12 characters" autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'} /></label>
          <button className="button button-primary button-wide" disabled={busy}>{busy ? 'Please wait…' : authMode === 'signin' ? 'Sign in' : 'Create account'}</button>
          <p className="switch-auth">{authMode === 'signin' ? 'New to EventPilot?' : 'Already have an account?'} <button type="button" className="text-button" onClick={() => { setAuthMode(authMode === 'signin' ? 'signup' : 'signin'); setError(''); }}> {authMode === 'signin' ? 'Create an account' : 'Sign in'}</button></p>
          <p className="privacy-note">By continuing, you agree to use generated or authorized event data only. Review the organization privacy notice before collecting participant information.</p>
          {error && <p className="alert alert-error">{error}</p>}
        </form>
      </section>
    </main>
  );

  return (
    <div className="app-layout">
      <aside className="sidebar">
        <a className="brand" href="/"><span className="brand-mark">E</span><span>EventPilot</span></a>
        <div className="workspace-label">WORKSPACE</div>
        <button className="workspace-select" onClick={() => setShowOrgForm(true)}>
          <span className="workspace-avatar">{selectedOrganization?.name?.slice(0, 1).toUpperCase() ?? '＋'}</span>
          <span className="workspace-name"><strong>{selectedOrganization?.name ?? 'Create organization'}</strong><small>{selectedOrganization?.role ?? 'Set up your workspace'}</small></span>
          <span className="chevron">⌄</span>
        </button>
        <nav className="side-nav">
          <span className="nav-caption">MANAGE</span>
          <a className="nav-link active" href="#overview"><span>▦</span> Overview</a>
          <a className="nav-link" href="#events"><span>▣</span> Events <small>{events.length}</small></a>
          <a className="nav-link" href="#participants"><span>♧</span> Participants</a>
          <a className="nav-link" href="#competitions"><span>♜</span> Competitions</a>
          <a className="nav-link" href="#reports"><span>▤</span> Reports</a>
          <span className="nav-caption nav-caption-spaced">ORGANIZATION</span>
          <a className="nav-link" href="#subscription"><span>◇</span> Plan & usage</a>
          <a className="nav-link" href="#settings"><span>⚙</span> Settings</a>
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><span className="help-icon">✦</span><strong>Ready for your next event?</strong><p>Create an event and share its registration link with participants.</p><button onClick={() => setShowEventForm(true)}>Create an event <span>↗</span></button></div>
          <div className="profile-row"><div className="profile-avatar">{user.name.slice(0, 1).toUpperCase()}</div><div className="profile-copy"><strong>{user.name}</strong><small>{user.email}</small></div><button className="icon-button" title="Sign out" onClick={handleSignOut}>↗</button></div>
        </div>
      </aside>

      <main className="main-area">
        <header className="main-header">
          <div><p className="breadcrumb">Workspace <span>/</span> Overview</p><h1>Good day, {user.name.split(' ')[0]} <span>✦</span></h1><p className="muted">Here’s what’s happening in your organization.</p></div>
          <div className="header-actions"><span className="date-chip">{new Date().toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'Asia/Manila' })}</span><button className="button button-primary" onClick={() => setShowEventForm(true)}>＋ New event</button></div>
        </header>

        {error && <div className="alert alert-error" role="alert">{error}<button onClick={() => setError('')}>×</button></div>}
        {notice && <div className="alert alert-success" role="status">{notice}<button onClick={() => setNotice('')}>×</button></div>}

        {!organizations.length ? (
          <section className="empty-workspace"><div className="empty-art">✦</div><p className="eyebrow">YOUR EVENT WORKSPACE STARTS HERE</p><h2>Create your organization</h2><p>Set up an organization to invite your team, create events, and manage registrations in one place.</p><button className="button button-primary" onClick={() => setShowOrgForm(true)}>＋ Create organization</button></section>
        ) : (
          <>
            <section className="metric-grid" id="overview">
              <article className="metric-card"><div className="metric-top"><span>Total events</span><span className="metric-icon">▣</span></div><strong>{events.length.toString().padStart(2, '0')}</strong><small>In this organization</small></article>
              <article className="metric-card"><div className="metric-top"><span>Published events</span><span className="metric-icon teal">↗</span></div><strong>{events.filter((e) => e.status === 'published').length.toString().padStart(2, '0')}</strong><small>Open or publicly visible</small></article>
              <article className="metric-card"><div className="metric-top"><span>Draft events</span><span className="metric-icon amber">◷</span></div><strong>{events.filter((e) => e.status === 'draft').length.toString().padStart(2, '0')}</strong><small>Still being prepared</small></article>
              <article className="metric-card"><div className="metric-top"><span>Current plan</span><span className="metric-icon violet">◇</span></div><strong className="plan-metric">{usage?.plan ?? '—'}</strong><small>Organization subscription</small></article>
            </section>

            <section className="content-grid">
              <div className="panel events-panel" id="events">
                <div className="panel-heading"><div><span className="section-kicker">YOUR ORGANIZATION</span><h2>Recent events</h2><p className="muted">Create, publish, and manage your event pages.</p></div><button className="button button-outline" onClick={() => setShowEventForm(true)}>＋ Create event</button></div>
                {events.length ? <div className="event-list">{events.slice(0, 6).map((item) => (
                  <article className="event-row" key={item.id}>
                    <div className="event-date"><strong>{new Date(item.startsAt).toLocaleDateString('en-PH', { day: '2-digit', timeZone: 'Asia/Manila' })}</strong><small>{new Date(item.startsAt).toLocaleDateString('en-PH', { month: 'short', timeZone: 'Asia/Manila' }).toUpperCase()}</small></div>
                    <div className="event-info"><strong>{item.title}</strong><span>{item.venue || item.eventType} · {dateLabel(item.startsAt)}</span></div>
                    <span className={`status-pill status-${item.status}`}>{item.status}</span>
                    <div className="event-actions">{item.status === 'draft' && <button className="small-action" disabled={busy} onClick={() => updateEventStatus(item, 'published')}>Publish</button>}{item.status === 'published' && <button className="small-action" onClick={() => copyPublicLink(item.slug)}>Copy link</button>}</div>
                  </article>
                ))}</div> : <div className="empty-events"><span>▣</span><strong>No events yet</strong><p>Your upcoming events will appear here.</p><button className="text-button" onClick={() => setShowEventForm(true)}>Create your first event →</button></div>}
              </div>
              <aside className="panel plan-panel" id="subscription"><span className="section-kicker">SUBSCRIPTION</span><h2>Plan & usage</h2><p className="muted">Keep track of your organization's current limits.</p>
                <div className="plan-name"><span className="plan-symbol">◇</span><div><strong>{usage?.plan ?? 'Loading plan'}</strong><small>Current subscription</small></div></div>
                {usage ? Object.entries(usage.usage).filter(([key]) => key !== 'apiCallsToday').map(([key, item]) => {
                  const pct = item.limit < 0 ? 0 : Math.min(100, item.used / Math.max(1, item.limit) * 100);
                  return <div className="usage-item" key={key}><div><span>{key === 'members' ? 'Team members' : key === 'registrations' ? 'Registrations this month' : 'Storage'}</span><strong>{item.used} / {item.limit < 0 ? 'Unlimited' : key === 'storageMb' ? `${item.limit} MB` : item.limit}</strong></div><div className="usage-track"><span style={{ width: `${item.limit < 0 ? 0 : pct}%` }} /></div></div>;
                }) : <p className="muted">Usage data is not available yet.</p>}
                <div className="plan-footnote">Payments are simulated for this academic project. No real payment is collected.</div>
              </aside>
            </section>

            <section className="panel plans-section" id="reports"><div className="panel-heading"><div><span className="section-kicker">GROW WITH EVENTPILOT</span><h2>Plans built for your team</h2><p className="muted">Choose the capacity that fits your organization's activities.</p></div></div><div className="plan-cards">{plans.map((plan) => <article className={`price-card ${plan.code === usage?.plan ? 'price-current' : ''}`} key={plan.code}><span className="plan-label">{plan.name}</span><strong>{money(plan.monthlyPricePhp)}<small> / month</small></strong><p>{plan.maxMembers < 0 ? 'Unlimited' : plan.maxMembers} members · {plan.registrationsPerMonth < 0 ? 'Unlimited' : plan.registrationsPerMonth.toLocaleString('en-PH')} registrations/month</p>{plan.code === usage?.plan && <span className="current-plan-tag">CURRENT PLAN</span>}</article>)}</div></section>
          </>
        )}
        <footer className="app-footer"><span>© {new Date().getFullYear()} EventPilot</span><span>All-in-One Event Management and Competition Platform · Asia/Manila</span></footer>
      </main>

      {(showOrgForm || showEventForm) && <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) { setShowOrgForm(false); setShowEventForm(false); } }}>
        <section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
          <div className="modal-heading"><div><span className="section-kicker">{showOrgForm ? 'WORKSPACE SETUP' : 'EVENT MANAGEMENT'}</span><h2 id="modal-title">{showOrgForm ? 'Create organization' : 'Create a new event'}</h2></div><button className="icon-button" onClick={() => { setShowOrgForm(false); setShowEventForm(false); }}>×</button></div>
          {showOrgForm ? <form onSubmit={createOrganization}><label>Organization name<input required minLength={2} maxLength={120} value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="e.g. University Events Office" /></label><p className="form-hint">You will become the owner of this organization.</p><button className="button button-primary button-wide" disabled={busy}>{busy ? 'Creating…' : 'Create organization'}</button></form> : <form onSubmit={createEvent}>
            <label>Event title<input required minLength={3} maxLength={160} value={eventForm.title} onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })} placeholder="e.g. Annual Research Conference" /></label>
            <label>Event type<select value={eventForm.eventType} onChange={(e) => setEventForm({ ...eventForm, eventType: e.target.value })}>{['seminar','conference','academic','sports','competition','training','government','cultural','organizational','other'].map((v) => <option key={v} value={v}>{v.charAt(0).toUpperCase() + v.slice(1)}</option>)}</select></label>
            <label>Venue<input maxLength={250} value={eventForm.venue} onChange={(e) => setEventForm({ ...eventForm, venue: e.target.value })} placeholder="Venue or online" /></label>
            <div className="form-two"><label>Starts at<input required type="datetime-local" value={eventForm.startsAt} onChange={(e) => setEventForm({ ...eventForm, startsAt: e.target.value })} /></label><label>Ends at<input required type="datetime-local" value={eventForm.endsAt} onChange={(e) => setEventForm({ ...eventForm, endsAt: e.target.value })} /></label></div>
            <label>Description<textarea rows={3} maxLength={10000} value={eventForm.description} onChange={(e) => setEventForm({ ...eventForm, description: e.target.value })} placeholder="Tell participants what this event is about." /></label>
            <label>Initial status<select value={eventForm.status} onChange={(e) => setEventForm({ ...eventForm, status: e.target.value })}><option value="draft">Draft</option><option value="published">Published</option></select></label>
            <p className="form-hint">A public URL slug will be generated from the event title. Registration dates and capacity can be configured in a later event settings release.</p>
            <button className="button button-primary button-wide" disabled={busy}>{busy ? 'Saving…' : 'Create event'}</button>
          </form>}
        </section>
      </div>}
    </div>
  );
}

export default function App() {
  const pathSegments = window.location.pathname.split('/').filter(Boolean);
  if (pathSegments[0] === 'events' && pathSegments[1]) return <PublicEventPage slug={decodeURIComponent(pathSegments[1])} />;
  return <DashboardApp />;
}
