import { useCallback, useEffect, useState, type FormEvent } from 'react';
type Member = { id: string; userId: string; name: string; email: string; role: string; joinedAt: string };
type Invitation = { id: string; email: string; role: string; expiresAt: string; createdAt: string; invitedBy: string };
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';
async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, { ...options, credentials: 'include', headers: { 'Content-Type': 'application/json', ...options.headers } });
  const data = await response.json().catch(() => ({})) as T & { error?: { message?: string } };
  if (!response.ok) throw new Error(data.error?.message ?? `Request failed (${response.status})`);
  return data;
}
const dateLabel = (value: string) => new Date(value).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' });
export default function Members({ organizationId, currentRole }: { organizationId: string; currentRole: string }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('judge');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [inviteLink, setInviteLink] = useState('');
  const canManage = ['owner', 'admin'].includes(currentRole);
  const base = `/api/v1/organizations/${organizationId}`;
  const load = useCallback(async () => {
    if (!organizationId || !canManage) return;
    const [m, i] = await Promise.all([request<{members:Member[]}>(`${base}/members`), request<{invitations:Invitation[]}>(`${base}/invitations`)]);
    setMembers(m.members); setInvitations(i.invitations);
  }, [organizationId, canManage]);
  useEffect(() => { load().catch((err:Error) => setError(err.message)); }, [load]);
  async function invite(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setNotice(''); setInviteLink('');
    try {
      const result = await request<{invitation:{token:string;email:string;expiresAt:string}}>(`${base}/invitations`, {method:'POST',body:JSON.stringify({email,role})});
      setInviteLink(`${window.location.origin}/?invite=${encodeURIComponent(result.invitation.token)}`);
      setEmail(''); await load();
      setNotice(`Invitation created for ${result.invitation.email}. Share the secure link below; it expires on ${dateLabel(result.invitation.expiresAt)}.`);
    } catch(err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  async function removeMember(member:Member) {
    if (!window.confirm(`Remove ${member.name} (${member.email}) from this organization? Their account will remain intact.`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await request(`${base}/members/${member.id}`,{method:'DELETE'}); await load(); setNotice(`${member.name} was removed from this organization.`); }
    catch(err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  async function cancelInvitation(item:Invitation) {
    if (!window.confirm(`Cancel the pending invitation for ${item.email}?`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await request(`${base}/invitations/${item.id}`,{method:'DELETE'}); await load(); setNotice(`Invitation for ${item.email} was cancelled.`); }
    catch(err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  if (!canManage) return <section className="panel"><span className="section-kicker">ORGANIZATION</span><h2>Members</h2><p className="muted">Only organization owners and administrators can view and manage the member directory.</p></section>;
  return <section className="panel" id="members">
    <div className="panel-heading"><div><span className="section-kicker">ORGANIZATION MANAGEMENT</span><h2>Members & invitations</h2><p className="muted">Invite teammates, assign their workspace role, and manage access to this organization.</p></div><span className="status-pill status-published">{members.length} members</span></div>
    {error && <div className="alert alert-error" role="alert">{error}<button onClick={()=>setError('')}>×</button></div>}
    {notice && <div className="alert alert-success" role="status">{notice}<button onClick={()=>setNotice('')}>×</button></div>}
    <div className="competition-create"><h3>Invite a member</h3>
      <form className="competition-form" onSubmit={invite}>
        <label>Email address<input required type="email" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} placeholder="teammate@example.com"/></label>
        <label>Organization role<select value={role} onChange={e=>setRole(e.target.value)}><option value="judge">Judge</option><option value="event_manager">Event Manager</option><option value="member">Member</option><option value="admin">Admin</option></select></label>
        <button className="button button-primary" disabled={busy || !email.trim()}>{busy?'Creating invitation…':'＋ Create invitation'}</button>
      </form>
      {inviteLink && <div className="form-hint"><strong>Share this invitation link</strong><p>The invitee must sign in or create an account using the invited email address to accept it.</p><input readOnly value={inviteLink} aria-label="Invitation link"/><button className="button button-outline" type="button" onClick={()=>navigator.clipboard.writeText(inviteLink).then(()=>setNotice('Invitation link copied.')).catch(()=>setNotice('Please copy the invitation link manually.'))}>Copy invitation link</button></div>}
      <p className="form-hint">Invitations expire after 7 days. EventPilot creates a shareable invitation link; invitation emails are not sent automatically.</p>
    </div>
    <div className="plans-section"><div className="panel-heading"><div><span className="section-kicker">ACTIVE ACCESS</span><h3>Organization members</h3></div></div>
      {members.length ? <div className="participant-table-wrap"><table className="participant-table"><thead><tr><th>Member</th><th>Role</th><th>Joined</th><th>Actions</th></tr></thead><tbody>{members.map(m=><tr key={m.id}><td><strong>{m.name}</strong><small>{m.email}</small></td><td><span className="status-pill status-published">{m.role.replace('_',' ')}</span></td><td>{dateLabel(m.joinedAt)}</td><td>{m.role!=='owner' && m.userId!=='' && <button className="small-action danger-action" disabled={busy} onClick={()=>removeMember(m)}>Remove</button>}</td></tr>)}</tbody></table></div>:<p className="muted">No organization members found.</p>}
    </div>
    <div className="plans-section"><div className="panel-heading"><div><span className="section-kicker">AWAITING ACCEPTANCE</span><h3>Pending invitations</h3></div><span className="status-pill">{invitations.length} pending</span></div>
      {invitations.length ? <div className="participant-table-wrap"><table className="participant-table"><thead><tr><th>Email</th><th>Role</th><th>Invited by</th><th>Expires</th><th>Actions</th></tr></thead><tbody>{invitations.map(i=><tr key={i.id}><td><strong>{i.email}</strong></td><td>{i.role.replace('_',' ')}</td><td>{i.invitedBy}</td><td>{dateLabel(i.expiresAt)}</td><td><button className="small-action danger-action" disabled={busy} onClick={()=>cancelInvitation(i)}>Cancel</button></td></tr>)}</tbody></table></div>:<p className="muted">There are no pending invitations.</p>}
    </div>
  </section>;
}
