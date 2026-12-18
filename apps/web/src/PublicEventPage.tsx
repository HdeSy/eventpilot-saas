import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import QrCode from './QrCode';

type PublicEvent = {
  id: string;
  title: string;
  slug: string;
  description: string;
  eventType: string;
  venue: string;
  startsAt: string;
  endsAt: string;
  remainingSlots: number | null;
  registrationOpen: boolean;
};
type Registration = {
  id?: string;
  reference?: string;
  fullName: string;
  email: string;
  affiliation?: string;
  category?: string;
  teamName?: string;
  status: string;
  registeredAt: string;
  eventTitle: string;
};
type ApiFailure = { error?: { code?: string; message?: string } };
type Ticket = { participantName: string; eventTitle: string; eventStartsAt: string; eventEndsAt: string; venue: string; status: string; checkedInAt: string | null; qrPayload: string };
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';

async function publicApi<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const data = await response.json().catch(() => ({})) as T & ApiFailure;
  if (!response.ok) {
    const code = data.error?.code;
    const message = data.error?.message ?? `Request failed (${response.status})`;
    const friendly: Record<string, string> = {
      EVENT_UNAVAILABLE: 'This event is not currently accepting registrations. Please check with the organizer.',
      ALREADY_REGISTERED: 'This email address is already registered for this event.',
      EVENT_FULL: 'Registration is closed because the event has reached its capacity.',
      PLAN_LIMIT_REACHED: 'The organizer has reached the monthly registration limit. Please contact the organizer.',
      REGISTRATION_NOT_FOUND: 'We could not find a registration with that event and reference number.',
    };
    throw new Error(friendly[code ?? ''] ?? message);
  }
  return data;
}

const formatDate = (value: string) => new Date(value).toLocaleString('en-PH', {
  dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Manila',
});

export default function PublicEventPage({ slug }: { slug: string }) {
  const [event, setEvent] = useState<PublicEvent | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState<Registration | null>(null);
  const [reference, setReference] = useState('');
  const [lookupResult, setLookupResult] = useState<Registration | null>(null);
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [form, setForm] = useState({
    fullName: '', email: '', contactNumber: '', affiliation: '', category: '', teamName: '',
  });

  useEffect(() => {
    let active = true;
    publicApi<{ event: PublicEvent }>(`/api/v1/public/events/${encodeURIComponent(slug)}`)
      .then((result) => { if (active) setEvent(result.event); })
      .catch((err: Error) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [slug]);

  async function submitRegistration(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const result = await publicApi<{ registration: Registration }>(
        `/api/v1/public/events/${encodeURIComponent(slug)}/register`,
        { method: 'POST', body: JSON.stringify(form) },
      );
      setSuccess(result.registration);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function findRegistration(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(''); setLookupResult(null); setTicket(null);
    try {
      const result = await publicApi<{ registration: Registration }>(
        `/api/v1/public/events/${encodeURIComponent(slug)}/registration/${encodeURIComponent(reference.trim())}`,
      );
      setLookupResult(result.registration);
      if (result.registration.status === 'confirmed') {
        const ticketResult = await publicApi<{ ticket: Ticket }>(
          `/api/v1/public/events/${encodeURIComponent(slug)}/ticket/${encodeURIComponent(reference.trim())}`,
        );
        setTicket(ticketResult.ticket);
      }
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  if (loading) return <main className="public-loading"><div className="loader" /><p>Loading event details…</p></main>;

  return (
    <main className="public-page">
      <header className="public-header"><a className="brand" href="/"><span className="brand-mark">E</span><span>EventPilot</span></a><span>PUBLIC EVENT REGISTRATION</span></header>
      <div className="public-content">
        {error && <div className="alert alert-error" role="alert">{error}<button onClick={() => setError('')}>×</button></div>}
        {event ? <>
          <section className="public-event-hero">
            <span className="section-kicker">{event.eventType.replace(/_/g, ' ').toUpperCase()}</span>
            <h1>{event.title}</h1>
            {event.description && <p>{event.description}</p>}
            <div className="public-event-meta"><span>◷ {formatDate(event.startsAt)} – {formatDate(event.endsAt)}</span><span>⌖ {event.venue || 'Venue to be announced'}</span><span>↗ {event.remainingSlots === null ? 'Open capacity' : `${event.remainingSlots} slot(s) remaining`}</span></div>
          </section>

          {success ? <section className="public-card public-confirmation">
            <div className="public-success-mark">✓</div><span className="section-kicker">REGISTRATION SUBMITTED</span>
            <h2>You're on the list, {success.fullName}!</h2><p>Your registration for <strong>{success.eventTitle}</strong> has been received and is <strong>pending organizer review</strong>. You will be confirmed only after the organizer approves it. Keep this reference number to look up your registration later.</p>
            <div className="reference-box"><small>YOUR REGISTRATION REFERENCE</small><strong>{success.reference}</strong><button className="button button-outline" type="button" onClick={() => navigator.clipboard?.writeText(success.reference ?? '')}>Copy reference</button></div>
            <button className="text-button" onClick={() => { setSuccess(null); setForm({ fullName: '', email: '', contactNumber: '', affiliation: '', category: '', teamName: '' }); }}>Back to event page</button>
          </section> : <div className="public-columns">
            <section className="public-card">
              <span className="section-kicker">SAVE YOUR PLACE</span><h2>Participant registration</h2>
              {event.registrationOpen ? <form onSubmit={submitRegistration} className="public-form">
                <label>Full name *<input required minLength={2} maxLength={160} autoComplete="name" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} /></label>
                <label>Email address *<input required type="email" maxLength={254} autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
                <label>Contact number<input maxLength={40} autoComplete="tel" value={form.contactNumber} onChange={(e) => setForm({ ...form, contactNumber: e.target.value })} /></label>
                <label>Affiliation<input maxLength={160} placeholder="School, company, or organization" value={form.affiliation} onChange={(e) => setForm({ ...form, affiliation: e.target.value })} /></label>
                <div className="public-form-two"><label>Category<input maxLength={100} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} /></label><label>Team name<input maxLength={160} value={form.teamName} onChange={(e) => setForm({ ...form, teamName: e.target.value })} /></label></div>
                <p className="public-privacy">Your information will be submitted to the event organizer for event administration.</p>
                <button className="button button-primary button-wide" disabled={busy}>{busy ? 'Submitting…' : 'Complete registration'}</button>
              </form> : <div className="public-closed"><strong>Registration is currently unavailable.</strong><p>Registration may not have opened yet, may have closed, or the event may be full.</p></div>}
            </section>
            <aside className="public-card public-side-card"><span className="section-kicker">ALREADY REGISTERED?</span><h2>Find your registration</h2><p className="muted">Enter the reference number you received after registering.</p>
              <form onSubmit={findRegistration} className="public-form"><label>Registration reference<input required minLength={16} maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Paste your reference number" /></label><button className="button button-outline button-wide" disabled={busy}>{busy ? 'Searching…' : 'Look up registration'}</button></form>
              {lookupResult && <div className="lookup-result"><strong>{lookupResult.fullName}</strong><span>{lookupResult.eventTitle}</span><span>Status: {lookupResult.status === 'pending' ? 'Pending organizer review' : lookupResult.status === 'confirmed' ? 'Confirmed' : lookupResult.status === 'rejected' ? 'Rejected' : 'Waitlisted'}</span><small>Registered {formatDate(lookupResult.registeredAt)}</small></div>}
              {ticket && <section className="public-card public-ticket-card">
                <span className="section-kicker">YOUR EVENTPILOT TICKET</span><h3>{ticket.eventTitle}</h3>
                <p>Show this QR code to the event organizer at check-in.</p>
                <QrCode value={ticket.qrPayload} />
                <p><strong>{ticket.participantName}</strong></p>
                <small>{formatDate(ticket.eventStartsAt)} · {ticket.venue || 'Venue to be announced'}</small>
                {ticket.status === 'checked_in' && <p className="alert alert-success">Already checked in{ticket.checkedInAt ? ` at ${formatDate(ticket.checkedInAt)}` : ''}.</p>}
                <button className="button button-outline" type="button" onClick={() => window.print()}>Print ticket</button>
              </section>}
            </aside>
          </div>}
        </> : <section className="public-card public-not-found"><span className="section-kicker">EVENT NOT AVAILABLE</span><h1>This event page is unavailable</h1><p>It may be unpublished, outside its registration period, or the link may be incorrect. Please contact the event organizer for assistance.</p><a className="button button-outline" href="/">Go to EventPilot</a></section>}
      </div>
      <footer className="public-footer">© {new Date().getFullYear()} EventPilot · All-in-One Event Management and Competition Platform</footer>
    </main>
  );
}
