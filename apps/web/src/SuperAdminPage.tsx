import { useEffect, useState } from 'react';

type PlatformUser = { id: string; name: string | null; email: string; createdAt: string | number; organizationCount: number };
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
const number = (value: unknown) => Number(value ?? 0).toLocaleString('en-PH');
const date = (value: string | number | null | undefined) => {
  if (value === null || value === undefined || value === '') return '—';
  const parsed = typeof value === 'number' ? new Date(value < 1e12 ? value * 1000 : value) : new Date(value);
  return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleDateString('en-PH', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Manila' });
};
const label = (value: string | null | undefined) => (value || 'none').replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
const statusClass = (value: string) => 'admin-status admin-status-' + value.toLowerCase().replace(/[^a-z0-9]+/g, '-');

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
      .then((data) => { if (active) { setOverview(data); setError(''); } })
      .catch((err: Error) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setDirectoryLoading(true);
    const params = new URLSearchParams({ search, plan, status, limit: String(limit), offset: String(offset) });
    fetch(API_BASE + '/api/v1/super-admin/organizations?' + params, { credentials: 'include' })
      .then(async (response) => { const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error?.message ?? 'Request failed (' + response.status + ')'); return data; })
      .then((data) => { if (!active) return; setOrganizations(Array.isArray(data.organizations) ? data.organizations : []); setTotal(Number(data.pagination?.total ?? 0)); setDirectoryError(''); })
      .catch((err: Error) => { if (active) { setOrganizations([]); setDirectoryError(err.message); } })
      .finally(() => { if (active) setDirectoryLoading(false); });
    return () => { active = false; };
  }, [search, plan, status, offset]);

  useEffect(() => {
    let active = true;
    setUsersLoading(true);
    const params = new URLSearchParams({ search: userSearch, limit: String(limit), offset: String(userOffset) });
    fetch(API_BASE + '/api/v1/super-admin/users?' + params, { credentials: 'include' })
      .then(async (response) => { const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error?.message ?? 'Request failed (' + response.status + ')'); return data; })
      .then((data) => { if (!active) return; setUsers(Array.isArray(data.users) ? data.users : []); setUserTotal(Number(data.pagination?.total ?? 0)); setUsersError(''); })
      .catch((err: Error) => { if (active) { setUsers([]); setUsersError(err.message); } })
      .finally(() => { if (active) setUsersLoading(false); });
    return () => { active = false; };
  }, [userSearch, userOffset]);

  return <main className="main-area super-admin-area">
    <header className="main-header super-admin-header">
      <div className="header-copy"><p className="breadcrumb">EventPilot / Platform management</p><h1>Super Admin</h1><p className="muted">A platform-wide view of organizations, accounts, events, and subscriptions.</p></div>
      <div className="admin-header-actions"><a className="small-action" href="/">Return to organization workspace</a><button className="small-action" type="button" onClick={() => window.location.reload()}>Refresh data</button></div>
    </header>
    {loading && <section className="panel admin-message">Loading platform data…</section>}
    {error && <section className="panel admin-message" role="alert"><h2>Super Admin access unavailable</h2><p>{error}</p><p className="form-hint">Sign in using the account that has been granted platform administrator access. Your email address alone does not grant access.</p><a className="small-action" href="/">Go to sign in</a></section>}
    {overview && <>
      <section className="admin-section-intro"><div><span className="section-kicker">PLATFORM SNAPSHOT</span><h2>At a glance</h2><p className="muted">Live totals from the EventPilot database.</p></div><span className="admin-updated">Updated {new Date(overview.generatedAt).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' })}</span></section>
      <section className="metric-grid admin-metrics">
        {[
          { title: 'Organizations', value: overview.organizations, hint: 'Registered workspaces', symbol: 'ORG' },
          { title: 'Registered users', value: overview.users, hint: 'Platform accounts', symbol: 'USR' },
          { title: 'Events', value: overview.events, hint: 'Created across organizations', symbol: 'EVT' },
          { title: 'Registrations', value: overview.registrations, hint: 'Event sign-ups recorded', symbol: 'REG' },
        ].map((item) => <article className="metric-card admin-metric" key={item.title}><div className="metric-top"><span>{item.title}</span><span className="admin-metric-symbol">{item.symbol}</span></div><strong>{number(item.value)}</strong><small>{item.hint}</small></article>)}
      </section>

      <section className="admin-section-intro"><div><span className="section-kicker">SUBSCRIPTION HEALTH</span><h2>Plans and statuses</h2><p className="muted">Current subscription records grouped by plan and status.</p></div></section>
      <section className="admin-subscription-grid">
        {overview.subscriptions.length ? overview.subscriptions.map((item) => <article className="panel admin-subscription-card" key={item.status + '-' + item.planCode}><div><span className="admin-plan-name">{label(item.planCode)} plan</span><span className={statusClass(item.status)}>{label(item.status)}</span></div><strong>{number(item.total)}</strong><small>Organizations</small></article>) : <div className="panel admin-empty">No subscription records have been found.</div>}
      </section>

      <section className="panel admin-panel">
        <div className="panel-heading"><div><span className="section-kicker">ORGANIZATION DIRECTORY</span><h2>Recently created organizations</h2><p className="muted">The latest eight organizations and their current plan status.</p></div><span className="admin-total">{number(overview.recentOrganizations.length)} shown</span></div>
        {overview.recentOrganizations.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Organization</th><th>Created</th><th>Plan</th><th>Status</th></tr></thead><tbody>{overview.recentOrganizations.map((org) => <tr key={org.id}><td><strong>{org.name || 'Unnamed organization'}</strong><small>/{org.slug}</small></td><td>{date(org.createdAt)}</td><td>{label(org.planCode)}</td><td><span className={statusClass(org.subscriptionStatus)}>{label(org.subscriptionStatus)}</span></td></tr>)}</tbody></table></div> : <div className="admin-empty">No organizations have been created yet.</div>}
      </section>

      <section className="panel admin-panel">
        <div className="panel-heading"><div><span className="section-kicker">PLATFORM DIRECTORY</span><h2>All organizations</h2><p className="muted">Search and filter organizations across EventPilot.</p></div><span className="admin-total">{number(total)} total</span></div>
        <div className="admin-filter-grid">
          <label className="form-field"><span>Search by name or slug</span><input value={search} onChange={(event) => { setSearch(event.target.value); setOffset(0); }} placeholder="Enter organization name or slug" /></label>
          <label className="form-field"><span>Subscription plan</span><select value={plan} onChange={(event) => { setPlan(event.target.value); setOffset(0); }}><option value="">All plans</option><option value="free">Free</option><option value="standard">Standard</option><option value="premium">Premium</option><option value="none">No plan</option></select></label>
          <label className="form-field"><span>Subscription status</span><select value={status} onChange={(event) => { setStatus(event.target.value); setOffset(0); }}><option value="">All statuses</option><option value="trialing">Free trial</option><option value="active">Active</option><option value="past_due">Past due</option><option value="canceled">Canceled</option><option value="expired">Expired</option><option value="suspended">Suspended</option><option value="none">No subscription</option></select></label>
        </div>
        {directoryLoading && <p className="admin-inline-state">Loading organizations…</p>}
        {directoryError && <p className="admin-inline-error" role="alert">{directoryError}</p>}
        {!directoryLoading && !directoryError && (organizations.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Organization</th><th>Plan</th><th>Status</th><th>Members</th><th>Events</th><th>Created</th></tr></thead><tbody>{organizations.map((org) => <tr key={org.id}><td><strong>{org.name || 'Unnamed organization'}</strong><small>/{org.slug}</small></td><td>{label(org.planCode)}</td><td><span className={statusClass(org.subscriptionStatus)}>{label(org.subscriptionStatus)}</span></td><td>{number(org.memberCount)}</td><td>{number(org.eventCount)}</td><td>{date(org.createdAt)}</td></tr>)}</tbody></table></div> : <div className="admin-empty">No organizations match the selected search and filters.</div>)}
        <div className="admin-pagination"><span>Showing {total ? number(offset + 1) : '0'}–{number(Math.min(offset + limit, total))} of {number(total)}</span><div><button className="small-action" type="button" disabled={offset === 0 || directoryLoading} onClick={() => setOffset(Math.max(0, offset - limit))}>Previous</button><button className="small-action" type="button" disabled={offset + limit >= total || directoryLoading} onClick={() => setOffset(offset + limit)}>Next</button></div></div>
      </section>

      <section className="panel admin-panel">
        <div className="panel-heading"><div><span className="section-kicker">ACCOUNT DIRECTORY</span><h2>Registered users</h2><p className="muted">Read-only list of accounts registered on EventPilot.</p></div><span className="admin-total">{number(userTotal)} total</span></div>
        <label className="form-field admin-user-search"><span>Search by name or email</span><input value={userSearch} onChange={(event) => { setUserSearch(event.target.value); setUserOffset(0); }} placeholder="Enter a name or email address" /></label>
        {usersLoading && <p className="admin-inline-state">Loading users…</p>}
        {usersError && <p className="admin-inline-error" role="alert">{usersError}</p>}
        {!usersLoading && !usersError && (users.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>User</th><th>Organization memberships</th><th>Joined</th></tr></thead><tbody>{users.map((user) => <tr key={user.id}><td><strong>{user.name || 'Name not provided'}</strong><small>{user.email}</small></td><td>{number(user.organizationCount)}</td><td>{date(user.createdAt)}</td></tr>)}</tbody></table></div> : <div className="admin-empty">No users match this search.</div>)}
        <div className="admin-pagination"><span>Showing {userTotal ? number(userOffset + 1) : '0'}–{number(Math.min(userOffset + limit, userTotal))} of {number(userTotal)}</span><div><button className="small-action" type="button" disabled={userOffset === 0 || usersLoading} onClick={() => setUserOffset(Math.max(0, userOffset - limit))}>Previous</button><button className="small-action" type="button" disabled={userOffset + limit >= userTotal || usersLoading} onClick={() => setUserOffset(userOffset + limit)}>Next</button></div></div>
      </section>
      <p className="app-footer">EventPilot platform data · Read-only administration view</p>
    </>}
  </main>;
}
