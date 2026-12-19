import { useEffect, useState } from 'react';

type Overview = {
  organizations: number; users: number; events: number; registrations: number;
  subscriptions: { status: string; planCode: string; total: number }[];
  recentOrganizations: { id: string; name: string; slug: string; createdAt: string; planCode: string; subscriptionStatus: string }[];
  generatedAt: string;
};
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';

export default function SuperAdminPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    fetch(`${API_BASE}/api/v1/super-admin/overview`, { credentials: 'include' })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error?.message ?? `Request failed (${response.status})`);
        return data.overview as Overview;
      })
      .then((data) => { if (active) setOverview(data); })
      .catch((err: Error) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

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
          ['Organizations', overview.organizations],
          ['Registered users', overview.users],
          ['Events', overview.events],
          ['Registrations', overview.registrations],
        ].map(([label, value]) => <article className="metric-card" key={label}><div className="metric-top"><span>{label}</span></div><strong>{Number(value).toLocaleString('en-PH')}</strong><small>Live D1 database total</small></article>)}
      </section>
      <section className="content-grid" style={{ marginTop: 22 }}>
        <div className="panel">
          <div className="panel-heading"><div><span className="section-kicker">ORGANIZATION DIRECTORY</span><h2>Recently created organizations</h2><p className="muted">Platform-wide subscription and organization status. No participant contact details are exposed.</p></div></div>
          {overview.recentOrganizations.length ? <div className="event-list">{overview.recentOrganizations.map((org) => <article className="event-row" key={org.id}><div className="event-info"><strong>{org.name}</strong><span>/{org.slug} · {new Date(org.createdAt).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila' })}</span></div><span className="status-pill">{org.planCode}</span><span className={`status-pill status-${org.subscriptionStatus === 'active' || org.subscriptionStatus === 'trialing' ? 'published' : 'draft'}`}>{org.subscriptionStatus}</span></article>)}</div> : <p className="muted">No organizations have been created.</p>}
        </div>
        <aside className="panel"><span className="section-kicker">SUBSCRIPTION MONITOR</span><h2>Plans and statuses</h2>
          {overview.subscriptions.length ? overview.subscriptions.map((item) => <div className="usage-item" key={item.status + item.planCode}><div><span>{item.planCode} · {item.status}</span><strong>{item.total}</strong></div></div>) : <p className="muted">No subscriptions recorded.</p>}
        </aside>
      </section>
      <p className="app-footer">Data refreshed {new Date(overview.generatedAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })} · Read-only platform overview</p>
    </>}
  </main>;
}
