import { useEffect, useState } from 'react';

type PlatformUser = { id: string; name: string; email: string; createdAt: number; organizationCount: number };
type Organization = {
  id: string; name: string; slug: string; createdAt: string;
  planCode: string; subscriptionStatus: string; memberCount: number; eventCount: number;
};
type Overview = {
  organizations: number; users: number; events: number; registrations: number;
  subscriptions: { status: string; planCode: string; total: number }[];
  recentOrganizations: { id: string; name: string; slug: string; createdAt: string; planCode: string; subscriptionStatus: string }[];
  generatedAt: string;
};
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';

export default function SuperAdminPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [total, setTotal] = useState(0);
  const [users, setUsers] = useState<PlatformUser[]>([]);
  const [userTotal, setUserTotal] = useState(0);
  const [userSearch, setUserSearch] = useState('');
  const [userOffset, setUserOffset] = useState(0);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState('');
  const [search, setSearch] = useState('');
  const [plan, setPlan] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [error, setError] = useState('');
  const [directoryError, setDirectoryError] = useState('');
  const [offset, setOffset] = useState(0);
  const limit = 25;

  useEffect(() => {
    let active = true;
    fetch(API_BASE + '/api/v1/super-admin/overview', { credentials: 'include' })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error?.message ?? 'Request failed (' + response.status + ')');
        return data.overview as Overview;
      })
      .then((data) => { if (active) setOverview(data); })
      .catch((err: Error) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setDirectoryLoading(true);
    const params = new URLSearchParams({ search, plan, status, limit: String(limit), offset: String(offset) });
    fetch(API_BASE + '/api/v1/super-admin/organizations?' + params, { credentials: 'include' })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error?.message ?? 'Request failed (' + response.status + ')');
        return data;
      })
      .then((data) => {
        if (!active) return;
        setOrganizations(data.organizations ?? []);
        setTotal(data.pagination?.total ?? 0);
        setDirectoryError('');
      })
      .catch((err: Error) => { if (active) setDirectoryError(err.message); })
      .finally(() => { if (active) setDirectoryLoading(false); });
    return () => { active = false; };
  }, [search, plan, status, offset]);


  useEffect(() => {
    let active = true;
    setUsersLoading(true);
    const params = new URLSearchParams({ search: userSearch, limit: String(limit), offset: String(userOffset) });
    fetch(API_BASE + '/api/v1/super-admin/users?' + params, { credentials: 'include' })
      .then(async (response) => { const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error?.message ?? 'Request failed (' + response.status + ')'); return data; })
      .then((data) => { if (!active) return; setUsers(data.users ?? []); setUserTotal(data.pagination?.total ?? 0); setUsersError(''); })
      .catch((err: Error) => { if (active) setUsersError(err.message); })
      .finally(() => { if (active) setUsersLoading(false); });
    return () => { active = false; };
  }, [userSearch, userOffset]);

  return <main className="main-area" style={{ minHeight: '100svh', maxWidth: 1180, margin: '0 auto' }}>
    <header className="main-header">
      <div className="header-copy"><p className="breadcrumb">EventPilot / Platform</p><h1>Super Admin</h1><p className="muted">Platform-wide operations and organization overview.</p></div>
      <a className="small-action" href="/">Return to organization workspace</a>
    </header>
    {loading && <section className="panel"><p>Loading platform statistics…</p></section>}
    {error && <section className="panel" role="alert"><h2>Super Admin access unavailable</h2><p className="muted">{error}</p><p className="form-hint">Sign in with an account that has been explicitly granted platform administrator access. An email address alone does not grant access.</p><a className="small-action" href="/">Go to sign in</a></section>}
    {overview && <>
      <section className="metric-grid">
        {[
          ['Organizations', overview.organizations], ['Registered users', overview.users],
          ['Events', overview.events], ['Registrations', overview.registrations],
        ].map(([label, value]) => <article className="metric-card" key={label}><div className="metric-top"><span>{label}</span></div><strong>{Number(value).toLocaleString('en-PH')}</strong><small>Live D1 database total</small></article>)}
      </section>
      <section className="content-grid" style={{ marginTop: 22 }}>
        <div className="panel">
          <div className="panel-heading"><div><span className="section-kicker">ORGANIZATION DIRECTORY</span><h2>Recently created organizations</h2><p className="muted">Latest organizations and their subscription information.</p></div></div>
          {overview.recentOrganizations.length ? <div className="event-list">{overview.recentOrganizations.map((org) => <article className="event-row" key={org.id}><div className="event-info"><strong>{org.name}</strong><span>/{org.slug} · {new Date(org.createdAt).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila' })}</span></div><span className="status-pill">{org.planCode}</span><span className="status-pill">{org.subscriptionStatus}</span></article>)}</div> : <p className="muted">No organizations have been created.</p>}
        </div>
        <aside className="panel"><span className="section-kicker">SUBSCRIPTION MONITOR</span><h2>Plans and statuses</h2>
          {overview.subscriptions.length ? overview.subscriptions.map((item) => <div className="usage-item" key={item.status + item.planCode}><div><span>{item.planCode} · {item.status}</span><strong>{item.total}</strong></div></div>) : <p className="muted">No subscriptions recorded.</p>}
        </aside>
      </section>
      <section className="panel" style={{ marginTop: 22 }}>
        <div className="panel-heading"><div><span className="section-kicker">PLATFORM DIRECTORY</span><h2>All organizations</h2><p className="muted">Search and filter every organization across EventPilot.</p></div><strong>{total.toLocaleString('en-PH')} total</strong></div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, margin: '16px 0' }}>
          <label className="form-field"><span>Search organizations</span><input value={search} onChange={(event) => { setSearch(event.target.value); setOffset(0); }} placeholder="Name or slug" /></label>
          <label className="form-field"><span>Plan</span><select value={plan} onChange={(event) => { setPlan(event.target.value); setOffset(0); }}><option value="">All plans</option><option value="free">Free</option><option value="standard">Standard</option><option value="premium">Premium</option><option value="none">No plan</option></select></label>
          <label className="form-field"><span>Subscription status</span><select value={status} onChange={(event) => { setStatus(event.target.value); setOffset(0); }}><option value="">All statuses</option><option value="trialing">Free trial</option><option value="active">Active</option><option value="past_due">Past due</option><option value="canceled">Canceled</option><option value="expired">Expired</option><option value="suspended">Suspended</option><option value="none">No subscription</option></select></label>
        </div>
        {directoryLoading && <p className="muted">Loading organizations…</p>}
        {directoryError && <p role="alert" className="muted">{directoryError}</p>}
        {!directoryLoading && !directoryError && (organizations.length ? <div className="event-list">{organizations.map((org) => <article className="event-row" key={org.id} style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="event-info" style={{ minWidth: 180, flex: '1 1 220px' }}><strong>{org.name}</strong><span>/{org.slug} · Created {new Date(org.createdAt).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila' })}</span></div>
          <span className="status-pill">{org.planCode}</span><span className="status-pill">{org.subscriptionStatus}</span>
          <span className="muted">{org.memberCount} members · {org.eventCount} events</span>
        </article>)}</div> : <p className="muted">No organizations match these filters.</p>)}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginTop: 18 }}>
          <span className="muted">Showing {total ? offset + 1 : 0}–{Math.min(offset + limit, total)} of {total}</span>
          <div style={{ display: 'flex', gap: 8 }}><button className="small-action" type="button" disabled={offset === 0 || directoryLoading} onClick={() => setOffset(Math.max(0, offset - limit))}>Previous</button><button className="small-action" type="button" disabled={offset + limit >= total || directoryLoading} onClick={() => setOffset(offset + limit)}>Next</button></div>
        </div>
      </section>

      <section className="panel" style={{ marginTop: 22 }}>
        <div className="panel-heading"><div><span className="section-kicker">PLATFORM DIRECTORY</span><h2>Registered users</h2><p className="muted">Read-only account directory.</p></div><strong>{userTotal.toLocaleString('en-PH')} total</strong></div>
        <label className="form-field" style={{ display: 'block', maxWidth: 420, margin: '16px 0' }}><span>Search users</span><input value={userSearch} onChange={(event) => { setUserSearch(event.target.value); setUserOffset(0); }} placeholder="Name or email address" /></label>
        {usersLoading && <p className="muted">Loading users…</p>}{usersError && <p role="alert" className="muted">{usersError}</p>}
        {!usersLoading && !usersError && (users.length ? <div className="event-list">{users.map((user) => <article className="event-row" key={user.id} style={{ alignItems: 'center', flexWrap: 'wrap' }}><div className="event-info" style={{ minWidth: 180, flex: '1 1 220px' }}><strong>{user.name}</strong><span>{user.email}</span></div><span className="muted">{user.organizationCount} organization memberships</span><span className="muted">Joined {new Date(user.createdAt).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila' })}</span></article>)}</div> : <p className="muted">No users match this search.</p>)}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginTop: 18 }}><span className="muted">Showing {userTotal ? userOffset + 1 : 0}–{Math.min(userOffset + limit, userTotal)} of {userTotal}</span><div style={{ display: 'flex', gap: 8 }}><button className="small-action" type="button" disabled={userOffset === 0 || usersLoading} onClick={() => setUserOffset(Math.max(0, userOffset - limit))}>Previous</button><button className="small-action" type="button" disabled={userOffset + limit >= userTotal || usersLoading} onClick={() => setUserOffset(userOffset + limit)}>Next</button></div></div>
      </section>
      <p className="app-footer">Data refreshed {new Date(overview.generatedAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })} · Platform data is read-only in this release.</p>
    </>}
  </main>;
}
