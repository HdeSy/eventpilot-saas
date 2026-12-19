import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import PublicEventPage from './PublicEventPage';
import Competitions from './Competitions';
import JudgePortal from './JudgePortal';
import Members from './Members';
import Attendance from './Attendance';
import SuperAdminPage from './SuperAdminPage';

type User = { id: string; name: string; email: string };
type Organization = { id: string; name: string; slug: string; role?: string };
type EventItem = {
  id: string; title: string; slug: string; description: string; eventType: string;
  venue: string; startsAt: string; endsAt: string; status: string; createdAt?: string;
};
type Plan = { code: string; name: string; monthlyPricePhp: number; annualPricePhp: number;
  maxMembers: number; registrationsPerMonth: number; storageMb: number; apiCallsPerDay: number;
  entitlements: { maxActiveEvents: number; maxParticipantsPerEvent: number; maxCompetitionCategories: number;
    maxJudgesPerEvent: number; maxCertificates: number; maxSavedTemplates: number;
    liveResults: boolean; csvExport: boolean; reportsLevel: 'none' | 'basic' | 'standard' | 'advanced' } };
type ApiError = { error?: { message?: string; code?: string } };
type Subscription = { plan_code: string; plan_name: string; status: string; billing_cycle: string; trial_ends_at: string | null; current_period_end: string; cancel_at_period_end: number };
type Invoice = { id: string; plan_code: string; billing_cycle: string; amount_php: number; status: string; reference_code: string; description: string; issued_at: string; paid_at: string | null };
type Participant = { id: string; fullName: string; email: string; contactNumber: string; affiliation: string; category: string; teamName: string; status: 'pending' | 'confirmed' | 'rejected' | 'waitlisted'; registeredAt: string; eventId: string; eventTitle: string };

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

async function hasPlatformAdminAccess(): Promise<boolean> {
  try {
    const response = await fetch(API_BASE + '/api/v1/super-admin/overview', { credentials: 'include' });
    return response.ok;
  } catch {
    return false;
  }
}

function DashboardApp() {
  const checkoutKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [organizationId, setOrganizationId] = useState('');
  const [events, setEvents] = useState<EventItem[]>([]);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [participantFilter, setParticipantFilter] = useState('all');
  const [participantSearch, setParticipantSearch] = useState('');
  const [plans, setPlans] = useState<Plan[]>([]);
  // The internal free fallback is not a customer-selectable subscription plan.
  const availablePlans = plans.filter((plan) => plan.code !== 'free');
  const [usage, setUsage] = useState<{ plan: string; usage: Record<string, { used: number; limit: number }> } | null>(null);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [activeSection, setActiveSection] = useState('overview');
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

  const loadParticipants = useCallback(async (id: string) => {
    if (!id) { setParticipants([]); return; }
    const result = await api<{ participants: Participant[] }>(`/api/v1/organizations/${id}/participants?limit=200`);
    setParticipants(result.participants);
  }, []);

  const updateParticipantStatus = useCallback(async (participant: Participant, status: 'confirmed' | 'rejected' | 'waitlisted') => {
    if (!organizationId) return;
    setBusy(true); setError('');
    try {
      await api(`/api/v1/organizations/${organizationId}/participants/${participant.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await loadParticipants(organizationId);
      setNotice(status === 'confirmed' ? `${participant.fullName} has been confirmed.` : status === 'rejected' ? `${participant.fullName} was rejected.` : `${participant.fullName} was waitlisted.`);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }, [organizationId, loadParticipants]);

  const loadBilling = useCallback(async (id: string) => {
    if (!id) { setUsage(null); setSubscription(null); setInvoices([]); return; }
    try {
      // Subscription and invoice endpoints remain available to the owner after expiry.
      // Usage is intentionally separate because expired organizations cannot access it.
      const [subscriptionResult, invoiceResult] = await Promise.all([
        api<{ subscription: Subscription }>(`/api/v1/organizations/${id}/subscription`),
        api<{ invoices: Invoice[] }>(`/api/v1/organizations/${id}/invoices`),
      ]);
      setSubscription(subscriptionResult.subscription);
      setInvoices(invoiceResult.invoices);
      setBillingCycle(subscriptionResult.subscription.billing_cycle === 'annual' ? 'annual' : 'monthly');

      if (!['active', 'trialing'].includes(subscriptionResult.subscription.status)) {
        setUsage(null);
        setActiveSection('subscription');
        return;
      }

      try {
        const usageResult = await api<{ plan: string; usage: Record<string, { used: number; limit: number }> }>(
          `/api/v1/organizations/${id}/usage`,
        );
        setUsage(usageResult);
      } catch {
        setUsage(null);
      }
    } catch (err) {
      setUsage(null); setSubscription(null); setInvoices([]);
      setError((err as Error).message);
    }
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
      if (session.user) {
        const platformAdmin = await hasPlatformAdminAccess();
        if (!active) return;
        setIsPlatformAdmin(platformAdmin);
        await loadOrganizations();
      }
    }).catch((err: Error) => {
      if (active) setError(err.message);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadOrganizations]);

  const [pendingInviteToken, setPendingInviteToken] = useState(() => new URLSearchParams(window.location.search).get('invite') ?? '');

  async function acceptOrganizationInvitation() {
    if (!pendingInviteToken || !user) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await api<{ accepted: boolean; role: string }>('/api/v1/organizations/invitations/accept', {
        method: 'POST', body: JSON.stringify({ token: pendingInviteToken }),
      });
      window.history.replaceState({}, '', window.location.pathname);
      setPendingInviteToken('');
      await loadOrganizations();
      setNotice(`Organization invitation accepted. Your role is ${result.role.replace('_', ' ')}.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!organizationId) return;
    loadEvents(organizationId).catch((err: Error) => setError(err.message));
    loadBilling(organizationId);
    if (selectedOrganization && ['owner', 'admin', 'event_manager'].includes(selectedOrganization.role ?? '')) {
      loadParticipants(organizationId).catch((err: Error) => setError(err.message));
    } else {
      setParticipants([]);
    }
  }, [organizationId, selectedOrganization, loadEvents, loadBilling, loadParticipants]);

  async function handleAuth(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const endpoint = authMode === 'signup' ? '/api/auth/sign-up/email' : '/api/auth/sign-in/email';
      const payload = authMode === 'signup'
        ? { name: authForm.name, email: authForm.email, password: authForm.password }
        : { email: authForm.email, password: authForm.password };
      const result = await api<{ user: User }>(endpoint, { method: 'POST', body: JSON.stringify(payload) });
      setUser(result.user);
      const platformAdmin = authMode === 'signin' && await hasPlatformAdminAccess();
      setIsPlatformAdmin(platformAdmin);
      if (platformAdmin) {
        window.location.assign('/super-admin');
        return;
      }
      await loadOrganizations();
      setNotice(new URLSearchParams(window.location.search).has('invite')
        ? 'Your account is ready. EventPilot is accepting your organization invitation…'
        : authMode === 'signup' ? 'Your account is ready. Create your organization to get started.' : 'Welcome back.');
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function handleSignOut() {
    setBusy(true);
    try {
      await api('/api/auth/sign-out', { method: 'POST', body: JSON.stringify({}) });
      setUser(null); setOrganizations([]); setEvents([]); setParticipants([]); setOrganizationId(''); setUsage(null); setSubscription(null); setInvoices([]);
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
      const startTime = Date.parse(eventForm.startsAt);
      const endTime = Date.parse(eventForm.endsAt);
      if (slug.length < 3) { setError('The event title must produce a public URL slug with at least 3 letters or numbers.'); setBusy(false); return; }
      if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime <= startTime) { setError('The event end date and time must be later than the start date and time.'); setBusy(false); return; }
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
    catch { setNotice(`Copy this public event link: ${link}`); }
  }

  async function startCheckout(plan: Plan) {
    if (!organizationId || selectedOrganization?.role !== 'owner') return;
    if (!window.confirm(`Continue with the simulated ${billingCycle} ${plan.name} subscription? No real payment will be collected.`)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const fingerprint = JSON.stringify({ planCode: plan.code, billingCycle });
      if (!checkoutKeyRef.current || checkoutKeyRef.current.fingerprint !== fingerprint) {
        checkoutKeyRef.current = { fingerprint, key: crypto.randomUUID() };
      }
      const result = await api<{ message: string; invoice: { referenceCode: string; amountPhp: number } }>(
        `/api/v1/organizations/${organizationId}/checkout`,
        { method: 'POST', headers: { 'Idempotency-Key': checkoutKeyRef.current.key }, body: JSON.stringify({ planCode: plan.code, billingCycle }) },
      );
      checkoutKeyRef.current = null;
      await loadBilling(organizationId);
      setNotice(`${result.message} Reference: ${result.invoice.referenceCode}.`);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function cancelSubscription() {
    if (!organizationId || !window.confirm(subscription?.status === 'trialing' ? 'Cancel the trial subscription now and move this organization to the free plan?' : 'Cancel this subscription at the end of the current paid period?')) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/api/v1/organizations/${organizationId}/cancel`, { method: 'POST', body: JSON.stringify({}) });
      await loadBilling(organizationId);
      setNotice('Subscription cancellation request saved.');
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function reactivateSubscription() {
    if (!organizationId) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/api/v1/organizations/${organizationId}/reactivate`, { method: 'POST', body: JSON.stringify({}) });
      await loadBilling(organizationId);
      setNotice('Subscription reactivated.');
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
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
          <p className="muted">{new URLSearchParams(window.location.search).has('invite')
            ? 'You have an organization invitation. Sign in or create an account using the email address that received the invitation.'
            : authMode === 'signin' ? 'Sign in to manage your organization and events.' : 'Start organizing your events with EventPilot.'}</p>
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
      {pendingInviteToken && <section className="panel" role="region" aria-labelledby="invite-accept-title" style={{ margin: '1rem', border: '1px solid var(--border, #d8dee8)' }}>
        <span className="section-kicker">ORGANIZATION INVITATION</span>
        <h2 id="invite-accept-title">You have been invited to join an organization</h2>
        <p className="muted">You are signed in as {user.email}. Accept the invitation to join with the role assigned by the organization.</p>
        <button className="button button-primary" disabled={busy} onClick={acceptOrganizationInvitation}>
          {busy ? 'Accepting invitation…' : 'Accept Invitation'}
        </button>
      </section>}
      <aside className="sidebar">
        <a className="brand" href="/"><span className="brand-mark">E</span><span>EventPilot</span></a>
        <div className="workspace-label">WORKSPACE</div>
        <div className="workspace-select">
          <span className="workspace-avatar">{selectedOrganization?.name?.slice(0, 1).toUpperCase() ?? '＋'}</span>
          <select className="workspace-switcher" aria-label="Switch organization" value={organizationId} onChange={(e) => { if (e.target.value === '__create__') setShowOrgForm(true); else setOrganizationId(e.target.value); }}>
            {organizations.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.role ?? 'member'})</option>)}
            <option value="__create__">＋ Create organization</option>
          </select>
        </div>
        <nav className="side-nav">
          <span className="nav-caption">MANAGE</span>
          <button className={`nav-link ${activeSection === 'overview' ? 'active' : ''}`} onClick={() => setActiveSection('overview')}><span>▦</span> Overview</button>
          <button className={`nav-link ${activeSection === 'events' ? 'active' : ''}`} onClick={() => setActiveSection('events')}><span>▣</span> Events <small>{events.length}</small></button>
          <button className={`nav-link ${activeSection === 'participants' ? 'active' : ''}`} onClick={() => setActiveSection('participants')}><span>♧</span> Participants <small>{participants.length}</small></button>
          {['owner','admin','event_manager'].includes(selectedOrganization?.role ?? '') && <button className={`nav-link ${activeSection === 'attendance' ? 'active' : ''}`} onClick={() => setActiveSection('attendance')}><span>▣</span> Attendance</button>}
          <button className={`nav-link ${activeSection === 'competitions' ? 'active' : ''}`} onClick={() => setActiveSection('competitions')}><span>♜</span> Competitions</button>
          <button className={`nav-link ${activeSection === 'reports' ? 'active' : ''}`} onClick={() => setActiveSection('reports')}><span>▤</span> Reports</button>
          {selectedOrganization?.role === 'judge' && <button className={activeSection === 'judging' ? 'nav-link active' : 'nav-link'} onClick={() => setActiveSection('judging')}><span>✓</span> Judge scoring</button>}
          <span className="nav-caption nav-caption-spaced">ORGANIZATION</span>
          <button className={`nav-link ${activeSection === 'subscription' ? 'active' : ''}`} onClick={() => setActiveSection('subscription')}><span>◇</span> Plan & usage</button>
          {['owner','admin'].includes(selectedOrganization?.role ?? '') && <button className={`nav-link ${activeSection === 'members' ? 'active' : ''}`} onClick={() => setActiveSection('members')}><span>♙</span> Members</button>}
          <button className={`nav-link ${activeSection === 'settings' ? 'active' : ''}`} onClick={() => setActiveSection('settings')}><span>⚙</span> Settings</button>
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><span className="help-icon">✦</span><strong>Ready for your next event?</strong><p>Create an event and share its registration link with participants.</p><button onClick={() => setShowEventForm(true)}>Create an event <span>↗</span></button></div>
          <div className="profile-row"><div className="profile-avatar">{user.name.slice(0, 1).toUpperCase()}</div><div className="profile-copy"><strong>{user.name}</strong><small>{user.email}</small></div><button className="icon-button" title="Sign out" onClick={handleSignOut}>↗</button></div>
        </div>
      </aside>

      <main className="main-area">
        <header className="main-header">
          <div className="header-copy"><p className="breadcrumb">{selectedOrganization?.name ?? "Workspace"} <span>/</span> {activeSection.charAt(0).toUpperCase() + activeSection.slice(1)}</p><h1>Good day, {user.name.split(' ')[0]} <span>✦</span></h1><div className="header-subline"><p className="muted">Here’s what’s happening in your organization.</p>{selectedOrganization?.role && <span className="role-chip">{selectedOrganization.role.replace(/_/g, " ")}</span>}</div></div>
          <div className="header-actions"><span className="date-chip">{new Date().toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'Asia/Manila' })}</span>{isPlatformAdmin && <a className="small-action platform-admin-link" href="/super-admin">Open Super Admin ↗</a>}<button className="button button-primary" onClick={() => setShowEventForm(true)}>＋ New event</button></div>
        </header>

        {error && <div className="alert alert-error" role="alert">{error}<button onClick={() => setError('')}>×</button></div>}
        {notice && <div className="alert alert-success" role="status">{notice}<button onClick={() => setNotice('')}>×</button></div>}

        {!organizations.length ? (
          <section className="empty-workspace"><div className="empty-art">✦</div><p className="eyebrow">YOUR EVENT WORKSPACE STARTS HERE</p><h2>Create your organization</h2><p>Set up an organization to invite your team, create events, and manage registrations in one place.</p><button className="button button-primary" onClick={() => setShowOrgForm(true)}>＋ Create organization</button></section>
        ) : (
          <>
            {activeSection === 'overview' && <><section className="metric-grid" id="overview">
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

            </>}
            {activeSection === 'events' && <section className="panel" id="events-page"><div className="panel-heading"><div><span className="section-kicker">EVENT MANAGEMENT</span><h2>All events</h2><p className="muted">Manage and publish your organization's events.</p></div><button className="button button-primary" onClick={() => setShowEventForm(true)}>＋ New event</button></div>{events.length ? <div className="event-list">{events.map((item) => <article className="event-row" key={item.id}><div className="event-info"><strong>{item.title}</strong><span>{item.venue || item.eventType} · {dateLabel(item.startsAt)}</span></div><span className={`status-pill status-${item.status}`}>{item.status}</span><div className="event-actions">{item.status === 'draft' && <button className="small-action" disabled={busy} onClick={() => updateEventStatus(item, 'published')}>Publish</button>}{item.status === 'published' && <button className="small-action" onClick={() => copyPublicLink(item.slug)}>Copy link</button>}</div></article>)}</div> : <p className="muted">No events have been created yet.</p>}</section>}
            {activeSection === 'participants' && <section className="panel" id="participants"><div className="panel-heading"><div><span className="section-kicker">REGISTRATION MANAGEMENT</span><h2>Participants</h2><p className="muted">Review registrations and confirm participants when ready.</p></div><span className="status-pill status-published">{participants.length} total</span></div><div className="metric-grid participant-summary"><article className="metric-card"><span>Pending review</span><strong>{participants.filter((p) => p.status === 'pending').length}</strong></article><article className="metric-card"><span>Confirmed</span><strong>{participants.filter((p) => p.status === 'confirmed').length}</strong></article><article className="metric-card"><span>Waitlisted</span><strong>{participants.filter((p) => p.status === 'waitlisted').length}</strong></article><article className="metric-card"><span>Rejected</span><strong>{participants.filter((p) => p.status === 'rejected').length}</strong></article></div><div className="participant-tools"><input aria-label="Search participants" placeholder="Search name, email, event, or team" value={participantSearch} onChange={(e) => setParticipantSearch(e.target.value)} /><select aria-label="Filter participant status" value={participantFilter} onChange={(e) => setParticipantFilter(e.target.value)}><option value="all">All statuses</option><option value="pending">Pending</option><option value="confirmed">Confirmed</option><option value="rejected">Rejected</option><option value="waitlisted">Waitlisted</option></select></div>{participants.filter((p) => (participantFilter === 'all' || p.status === participantFilter) && [p.fullName,p.email,p.eventTitle,p.teamName,p.affiliation].some((v) => v.toLowerCase().includes(participantSearch.toLowerCase()))).length ? <div className="participant-table-wrap"><table className="participant-table"><thead><tr><th>Participant</th><th>Event / Category</th><th>Team / Affiliation</th><th>Registered</th><th>Status</th><th>Actions</th></tr></thead><tbody>{participants.filter((p) => (participantFilter === 'all' || p.status === participantFilter) && [p.fullName,p.email,p.eventTitle,p.teamName,p.affiliation].some((v) => v.toLowerCase().includes(participantSearch.toLowerCase()))).map((p) => <tr key={p.id}><td><strong>{p.fullName}</strong><small>{p.email}</small>{p.contactNumber && <small>{p.contactNumber}</small>}</td><td>{p.eventTitle}<small>{p.category || '—'}</small></td><td>{p.teamName || '—'}<small>{p.affiliation || '—'}</small></td><td>{dateLabel(p.registeredAt)}</td><td><span className={`status-pill status-${p.status === 'pending' ? 'draft' : p.status === 'confirmed' ? 'published' : 'cancelled'}`}>{p.status}</span></td><td><div className="event-actions">{p.status !== 'confirmed' && <button className="small-action" disabled={busy} onClick={() => updateParticipantStatus(p, 'confirmed')}>Confirm</button>}{p.status !== 'rejected' && <button className="small-action danger-action" disabled={busy} onClick={() => updateParticipantStatus(p, 'rejected')}>Reject</button>}{p.status !== 'waitlisted' && <button className="small-action" disabled={busy} onClick={() => updateParticipantStatus(p, 'waitlisted')}>Waitlist</button>}</div></td></tr>)}</tbody></table></div> : <div className="empty-events"><strong>No participants found</strong><p>New public registrations will appear here as pending.</p></div>}</section>}
            {activeSection === 'attendance' && ['owner','admin','event_manager'].includes(selectedOrganization?.role ?? '') && <Attendance organizationId={organizationId} events={events} />}
            {activeSection === 'judging' && selectedOrganization?.role === 'judge' && <JudgePortal organizationId={organizationId} />}
            {activeSection === 'competitions' && (['owner','admin','event_manager'].includes(selectedOrganization?.role ?? '') ? <Competitions organizationId={organizationId} events={events} /> : <section className="panel"><h2>Competition management</h2><p className="muted">Only organization owners, administrators, and event managers can configure competitions.</p></section>)}
            {activeSection === 'reports' && <section className="panel" id="reports"><span className="section-kicker">ORGANIZATION REPORTS</span><h2>Registration overview</h2><p className="muted">A live summary of participant registrations in this organization.</p><div className="metric-grid"><article className="metric-card"><span>All registrations</span><strong>{participants.length}</strong></article><article className="metric-card"><span>Pending review</span><strong>{participants.filter((p) => p.status === 'pending').length}</strong></article><article className="metric-card"><span>Confirmed</span><strong>{participants.filter((p) => p.status === 'confirmed').length}</strong></article><article className="metric-card"><span>Rejected / waitlisted</span><strong>{participants.filter((p) => p.status === 'rejected' || p.status === 'waitlisted').length}</strong></article></div><button className="button button-outline" onClick={() => { const rows = [['Name','Email','Event','Category','Team','Status','Registered'],...participants.map((p) => [p.fullName,p.email,p.eventTitle,p.category,p.teamName,p.status,p.registeredAt])]; const csv = rows.map((row) => row.map((v) => `"${String(v).replace(/"/g,'""')}"`).join(',')).join('\n'); const url = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})); const link = document.createElement('a'); link.href=url; link.download='eventpilot-participants.csv'; link.click(); URL.revokeObjectURL(url); }}>Export participants CSV</button></section>}
            {activeSection === 'members' && <Members organizationId={organizationId} currentRole={selectedOrganization?.role ?? ''} />}
            {activeSection === 'settings' && <section className="panel" id="settings"><span className="section-kicker">ORGANIZATION SETTINGS</span><h2>Settings</h2><p className="muted">Workspace details and team settings are not yet editable in this release. Your current organization is:</p><p><strong>{selectedOrganization?.name ?? 'No organization selected'}</strong></p><p className="muted">Signed in as {user.email}. Organization membership and access are enforced by the server.</p></section>}
            {activeSection === 'subscription' && <>
              <section className="panel plan-panel" id="subscription">
                <span className="section-kicker">SUBSCRIPTION</span><h2>Plan & usage</h2>
                <p className="muted">Manage your organization's subscription and monitor its current limits.</p>
                <div className="plan-name"><span className="plan-symbol">◇</span><div><strong>{subscription?.plan_name ?? usage?.plan ?? 'Loading plan'}</strong><small>{subscription?.status ?? 'Subscription status unavailable'} · {subscription?.billing_cycle ?? '—'} billing</small></div></div>
                {subscription?.status === 'trialing' && subscription.trial_ends_at && <p className="form-hint">Your trial ends on {dateLabel(subscription.trial_ends_at)}.</p>}
                {subscription?.current_period_end && <p className="form-hint">Current period ends: {dateLabel(subscription.current_period_end)}{subscription.cancel_at_period_end ? ' · Cancellation scheduled' : ''}</p>}
                {usage ? Object.entries(usage.usage).filter(([key]) => key !== 'apiCallsToday').map(([key,item]) => <div className="usage-item" key={key}><div><span>{key === 'members' ? 'Team members' : key === 'registrations' ? 'Registrations this month' : 'Storage'}</span><strong>{item.used} / {item.limit < 0 ? 'Unlimited' : key === 'storageMb' ? `${item.limit} MB` : item.limit}</strong></div><div className="usage-track"><span style={{width:`${item.limit < 0 ? 0 : Math.min(100,item.used/Math.max(1,item.limit)*100)}%`}} /></div></div>) : <p className="muted">Usage data is not available yet.</p>}
                <div className="plan-footnote">Payments are simulated for this academic project. No real payment is collected.</div>
                {selectedOrganization?.role === 'owner' && <div className="subscription-actions">
                  {subscription?.status === 'active' && Number(subscription.cancel_at_period_end) === 1
                    ? <button className="button button-outline" disabled={busy} onClick={reactivateSubscription}>Reactivate subscription</button>
                    : (subscription?.status === 'active' || subscription?.status === 'trialing') && <button className="button button-outline danger-action" disabled={busy} onClick={cancelSubscription}>Cancel subscription</button>}
                </div>}
              </section>
              <section className="panel plans-section">
                <div className="panel-heading"><div><span className="section-kicker">AVAILABLE PLANS</span><h2>Plans built for your team</h2><p className="muted">Choose monthly or annual simulated billing.</p></div>
                  <select aria-label="Billing cycle" value={billingCycle} onChange={(e) => setBillingCycle(e.target.value as 'monthly' | 'annual')}><option value="monthly">Monthly</option><option value="annual">Annual</option></select>
                </div>
                <div className="plan-cards">{availablePlans.map((plan) => <article className={`price-card ${plan.code === usage?.plan ? 'price-current' : ''}`} key={plan.code}>
                  <span className="plan-label">{plan.name}</span><strong>{money(billingCycle === 'annual' ? plan.annualPricePhp : plan.monthlyPricePhp)}<small> / {billingCycle === 'annual' ? 'year' : 'month'}</small></strong>
                  <p>{plan.maxMembers < 0 ? 'Unlimited' : plan.maxMembers} members · {plan.registrationsPerMonth < 0 ? 'Unlimited' : plan.registrationsPerMonth.toLocaleString('en-PH')} registrations/month</p>
                  {plan.code === usage?.plan ? <span className="current-plan-tag">CURRENT PLAN</span> : plan.code === 'free' ? <span className="plan-footnote">Free fallback plan</span> : plan.code === 'trial' ? <span className="plan-footnote">14-day trial for new organizations</span> : <button className="button button-primary button-wide" disabled={busy || selectedOrganization?.role !== 'owner'} onClick={() => startCheckout(plan)}>{busy ? 'Please wait…' : `Choose ${plan.name}`}</button>}
                </article>)}</div>
                {selectedOrganization?.role !== 'owner' && <p className="form-hint">Only the organization owner can change the subscription.</p>}
              </section>
              <section className="panel plans-section"><div className="panel-heading"><div><span className="section-kicker">BILLING HISTORY</span><h2>Simulated invoices</h2><p className="muted">Records generated by test checkouts. These are not real payment receipts.</p></div></div>
                {invoices.length ? <div className="participant-table-wrap"><table className="participant-table"><thead><tr><th>Reference</th><th>Plan</th><th>Amount</th><th>Status</th><th>Issued</th></tr></thead><tbody>{invoices.map((invoice) => <tr key={invoice.id}><td><strong>{invoice.reference_code}</strong><small>{invoice.description}</small></td><td>{invoice.plan_code} · {invoice.billing_cycle}</td><td>{money(invoice.amount_php)}</td><td>{invoice.status}</td><td>{dateLabel(invoice.issued_at)}</td></tr>)}</tbody></table></div> : <p className="muted">No simulated invoices yet.</p>}
              </section>
            </>}
            {activeSection === 'overview' && <section className="panel plans-section"><div className="panel-heading"><div><span className="section-kicker">GROW WITH EVENTPILOT</span><h2>Plans built for your team</h2><p className="muted">Choose the capacity that fits your organization's activities.</p></div></div><div className="plan-cards">{availablePlans.map((plan) => <article className={`price-card ${plan.code === usage?.plan ? 'price-current' : ''}`} key={plan.code}><span className="plan-label">{plan.name}</span><strong>{money(plan.monthlyPricePhp)}<small> / month</small></strong><p>{plan.maxMembers < 0 ? 'Unlimited' : plan.maxMembers} members · {plan.registrationsPerMonth < 0 ? 'Unlimited' : plan.registrationsPerMonth.toLocaleString('en-PH')} registrations/month</p>{plan.code === usage?.plan && <span className="current-plan-tag">CURRENT PLAN</span>}</article>)}</div></section>}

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
  if (pathSegments[0] === 'super-admin') return <SuperAdminPage />;
  return <DashboardApp />;
}
