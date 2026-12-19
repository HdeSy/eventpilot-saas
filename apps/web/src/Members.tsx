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
  const [invitationLinks, setInvitationLinks] = useState<Record<string, string>>({});
  const canManage = ['owner', 'admin'].includes(currentRole);
  const base = `/api/v1/organizations/${organizationId}`;
  const load = useCallback(async () => {
    if (!organizationId || !canManage) return;
    const [m, i] = await Promise.all([request<{members:Member[]}>(`${base}/members`), request<{invitations:Invitation[]}>(`${base}/invitations`)]);
    setMembers(m.members); setInvitations(i.invitations);
  }, [organizationId, canManage]);
  useEffect(() => { load().catch((err:Error) => setError(err.message)); }, [load]);
  function buildInvitationLink(token: string) {
    const url = new URL(window.location.href);
    url.searchParams.set('invite', token);
    url.hash = '';
    return url.toString();
  }
  async function copyInvitationLink(invitationId: string) {
    const link = invitationLinks[invitationId];
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setNotice('Invitation link copied. Share it only with the invited person.');
    } catch {
      window.prompt('Copy this secure invitation link:', link);
    }
  }
  async function invite(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const result = await request<{invitation:{id:string;email:string;expiresAt:string;emailSent:boolean;token:string}}>(`${base}/invitations`, {method:'POST',body:JSON.stringify({email,role})});
      setInvitationLinks(previous => ({...previous, [result.invitation.id]: buildInvitationLink(result.invitation.token)}));
      setEmail(''); await load();
      setNotice(result.invitation.emailSent
        ? `Invitation email sent to ${result.invitation.email}. A backup link is ready below. Expires ${dateLabel(result.invitation.expiresAt)}.`
        : `Invitation created for ${result.invitation.email}, but email delivery is not configured. Copy the secure link from Pending invitations and share it manually. Expires ${dateLabel(result.invitation.expiresAt)}.`);
    } catch(err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  async function resendInvitation(item:Invitation) {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await request<{expiresAt:string;token:string;emailSent:boolean}>(`${base}/invitations/${item.id}/resend`,{method:'POST'});
      setInvitationLinks(previous => ({...previous, [item.id]: buildInvitationLink(result.token)}));
      await load();
      setNotice(result.emailSent
        ? `A new invitation email was sent to ${item.email}. The refreshed link is also available to copy. Expires ${dateLabel(result.expiresAt)}.`
        : `Email delivery is unavailable. A refreshed invitation link for ${item.email} is ready to copy. The previous link is now invalid. Expires ${dateLabel(result.expiresAt)}.`);
    } catch(err) { setError((err as Error).message); }
    finally { setBusy(false); }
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
  return <section className="panel members-workspace" id="members" aria-busy={busy}>
    <div className="panel-heading"><div><span className="section-kicker">ORGANIZATION MANAGEMENT</span><h2>Members & invitations</h2><p className="muted">Invite teammates, assign their workspace role, and manage access to this organization.</p></div><span className="status-pill status-published">{members.length} members</span></div>
    {error && <div className="alert alert-error" role="alert">{error}<button onClick={()=>setError('')}>×</button></div>}
    {notice && <div className="alert alert-success" role="status">{notice}<button onClick={()=>setNotice('')}>×</button></div>}
    <div className="competition-create members-invite-card"><div className="members-card-intro"><span className="members-card-icon" aria-hidden="true">＋</span><div><span className="section-kicker">BUILD YOUR TEAM</span><h3>Invite a member</h3><p className="muted">Give a teammate the right level of access to help run your organization.</p></div></div>
      <form className="competition-form members-invite-form" onSubmit={invite}>
        <label>Email address<input required type="email" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} placeholder="teammate@example.com"/></label>
        <label>Organization role<select value={role} onChange={e=>setRole(e.target.value)}><option value="judge">Judge</option><option value="event_manager">Event Manager</option><option value="member">Member</option><option value="admin">Admin</option></select></label>
        <button className="button button-primary" disabled={busy || !email.trim()}>{busy?'Creating invitation…':'＋ Create invitation'}</button>
      </form>
      <p className="form-hint">EventPilot will email the invitation when delivery is configured. Otherwise, you can copy and share a secure link manually. The recipient can register or sign in using the invited email address. Links expire after 7 days.</p>
    </div>
    <div className="plans-section members-directory"><div className="panel-heading"><div><span className="section-kicker">ACTIVE ACCESS</span><h3>Organization members</h3><p className="muted">People who currently have access to this organization.</p></div></div>
      {members.length ? <div className="participant-table-wrap"><table className="participant-table"><thead><tr><th>Member</th><th>Role</th><th>Joined</th><th>Actions</th></tr></thead><tbody>{members.map(m=><tr key={m.id}><td data-label="Member"><strong>{m.name}</strong><small>{m.email}</small></td><td data-label="Role"><span className="status-pill status-published">{m.role.replace('_',' ')}</span></td><td data-label="Joined">{dateLabel(m.joinedAt)}</td><td data-label="Actions">{m.role!=='owner' && m.userId!=='' && <button className="small-action danger-action" disabled={busy} onClick={()=>removeMember(m)}>Remove</button>}</td></tr>)}</tbody></table></div>:<p className="muted">No organization members found.</p>}
    </div>
    <div className="plans-section members-pending"><div className="panel-heading"><div><span className="section-kicker">AWAITING ACCEPTANCE</span><h3>Pending invitations</h3><p className="muted">Invitees must accept using the email address the invitation was sent to.</p></div><span className="status-pill">{invitations.length} pending</span></div>
      {invitations.length ? <div className="participant-table-wrap"><table className="participant-table"><thead><tr><th>Email</th><th>Role</th><th>Invited by</th><th>Expires</th><th>Actions</th></tr></thead><tbody>{invitations.map(i=><tr key={i.id}><td data-label="Email"><strong>{i.email}</strong></td><td data-label="Role">{i.role.replace('_',' ')}</td><td data-label="Invited by">{i.invitedBy}</td><td data-label="Expires">{dateLabel(i.expiresAt)}</td><td data-label="Actions"><div className="event-actions">{invitationLinks[i.id] && <button className="small-action" disabled={busy} onClick={()=>copyInvitationLink(i.id)}>Copy link</button>}<button className="small-action" disabled={busy} onClick={()=>resendInvitation(i)}>{invitationLinks[i.id]?'Renew link / resend':'Generate link / resend'}</button><button className="small-action danger-action" disabled={busy} onClick={()=>cancelInvitation(i)}>Cancel</button></div></td></tr>)}</tbody></table></div>:<p className="muted">There are no pending invitations.</p>}
    </div>
  </section>;
}
