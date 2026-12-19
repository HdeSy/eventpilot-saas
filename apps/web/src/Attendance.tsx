import { useCallback, useEffect, useRef, useState } from 'react';

type EventItem = { id: string; title: string };
type AttendanceRow = {
  id: string; registrationId: string; fullName: string; email: string;
  category: string; teamName: string; checkedInAt: string; checkedInBy: string | null;
};
type ScanResult = { rawValue: string };
type Detector = { detect: (source: HTMLVideoElement) => Promise<ScanResult[]> };
type DetectorWindow = Window & { BarcodeDetector?: new (options?: { formats: string[] }) => Detector };

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options, credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const data = await response.json().catch(() => ({})) as T & { error?: { message?: string } };
  if (!response.ok) throw new Error(data.error?.message ?? `Request failed (${response.status})`);
  return data;
}

function ticketReference(value: string): string {
  const trimmed = value.trim();
  try {
    const parsed = JSON.parse(trimmed) as { type?: string; reference?: string };
    if (parsed.type === 'eventpilot-checkin' && typeof parsed.reference === 'string') return parsed.reference;
  } catch { /* A pasted raw ticket reference is also accepted. */ }
  return trimmed;
}

export default function Attendance({ organizationId, events }: { organizationId: string; events: EventItem[] }) {
  const [eventId, setEventId] = useState(events[0]?.id ?? '');
  const [reference, setReference] = useState('');
  const [rows, setRows] = useState<AttendanceRow[]>([]);
  const [summary, setSummary] = useState({ checkedIn: 0, confirmed: 0 });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameRef = useRef<number | null>(null);
  const scanningRef = useRef(false);

  const loadAttendance = useCallback(async () => {
    if (!organizationId || !eventId) { setRows([]); setSummary({ checkedIn: 0, confirmed: 0 }); return; }
    const result = await request<{ attendance: AttendanceRow[]; summary: { checkedIn: number; confirmed: number } }>(
      `/api/v1/organizations/${organizationId}/events/${eventId}/attendance`,
    );
    setRows(result.attendance);
    setSummary(result.summary);
  }, [organizationId, eventId]);

  useEffect(() => { loadAttendance().catch((err) => setError((err as Error).message)); }, [loadAttendance]);

  const stopCamera = useCallback(() => {
    scanningRef.current = false;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraActive(false);
  }, []);
  useEffect(() => () => stopCamera(), [stopCamera]);

  const checkIn = useCallback(async (raw: string) => {
    if (!eventId) { setError('Choose an event first.'); return; }
    const parsedReference = ticketReference(raw);
    if (parsedReference.length < 16 || parsedReference.length > 80) {
      setError('The scanned value is not a valid EventPilot ticket.');
      return;
    }
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await request<{ checkedIn: boolean; attendance: { fullName: string; eventTitle: string; checkedInAt: string } }>(
        `/api/v1/organizations/${organizationId}/events/${eventId}/attendance/check-in`,
        { method: 'POST', body: JSON.stringify({ reference: parsedReference }) },
      );
      setMessage(`${result.attendance.fullName} checked in successfully.`);
      setReference('');
      await loadAttendance();
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }, [eventId, organizationId, loadAttendance]);

  const startCamera = async () => {
    setError(''); setMessage('');
    const DetectorConstructor = (window as DetectorWindow).BarcodeDetector;
    if (!DetectorConstructor) {
      setError('QR camera scanning is not supported by this browser. Use a supported Chrome-based browser or enter the ticket reference manually.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) throw new Error('Camera preview is not available.');
      video.srcObject = stream;
      await video.play();
      const detector = new DetectorConstructor({ formats: ['qr_code'] });
      scanningRef.current = true;
      setCameraActive(true);
      const scan = async () => {
        if (!scanningRef.current || !videoRef.current) return;
        try {
          const video = videoRef.current;
          if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
            frameRef.current = requestAnimationFrame(() => { void scan(); });
            return;
          }
          const found = await detector.detect(video);
          if (found[0]?.rawValue) {
            scanningRef.current = false;
            stopCamera();
            await checkIn(found[0].rawValue);
            return;
          }
        } catch { /* Continue scanning while the camera is active. */ }
        frameRef.current = requestAnimationFrame(() => { void scan(); });
      };
      frameRef.current = requestAnimationFrame(() => { void scan(); });
    } catch {
      stopCamera();
      setError('Unable to access the camera. Allow camera permission and try again.');
    }
  };

  const exportCsv = () => {
    const values = [['Participant', 'Email', 'Category', 'Team', 'Checked in at', 'Checked in by'],
      ...rows.map((row) => [row.fullName, row.email, row.category, row.teamName, row.checkedInAt, row.checkedInBy ?? ''])];
    const csv = values.map((line) => line.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = 'eventpilot-attendance.csv'; link.click();
    URL.revokeObjectURL(url);
  };

  return <section className="panel attendance-workspace" id="attendance-page">
    <div className="panel-heading"><div><span className="section-kicker">QR ATTENDANCE</span><h2>Event check-in</h2><p className="muted">Scan a confirmed participant's EventPilot ticket or enter its reference.</p></div>
      <button className="button button-outline" onClick={() => loadAttendance().catch((err) => setError((err as Error).message))}>Refresh</button>
    </div>
    <div className="participant-tools attendance-event-picker">
      <label htmlFor="attendance-event-select">Choose event</label>
      <select id="attendance-event-select" aria-label="Select event for attendance" value={eventId} onChange={(event) => setEventId(event.target.value)}>
        <option value="">Select event</option>{events.map((event) => <option key={event.id} value={event.id}>{event.title}</option>)}
      </select>
    </div>
    <div className="metric-grid attendance-metrics">
      <article className="metric-card"><span>Confirmed participants</span><strong>{summary.confirmed}</strong></article>
      <article className="metric-card"><span>Checked in</span><strong>{summary.checkedIn}</strong></article>
      <article className="metric-card"><span>Not yet checked in</span><strong>{Math.max(0, summary.confirmed - summary.checkedIn)}</strong></article>
    </div>
    <div className="panel attendance-scanner-card" style={{ marginTop: 18 }}>
      <div className="attendance-scanner-heading"><span className="attendance-scan-icon" aria-hidden="true">▦</span><div><span className="section-kicker">QUICK CHECK-IN</span><h3>Scan participant ticket</h3><p className="muted">Use the camera or enter the ticket reference manually.</p></div></div>
      <video ref={videoRef} autoPlay muted playsInline aria-label="Live QR scanner camera preview"
        style={{ display: cameraActive ? 'block' : 'none', width: '100%', maxWidth: 480, minHeight: cameraActive ? 220 : 0, objectFit: 'cover', borderRadius: 12, background: '#111' }} />
      {cameraActive && <p className="form-hint">Point the camera at the participant's EventPilot QR ticket. Keep the code inside the frame.</p>}
      <div className="participant-tools attendance-checkin-controls">
        {!cameraActive ? <button className="button button-primary" disabled={!eventId || busy} onClick={() => void startCamera()}>Start camera scanner</button> : <button className="button button-outline" onClick={stopCamera}>Stop scanner</button>}
        <input aria-label="Ticket reference" placeholder="Paste or enter ticket reference" value={reference} onChange={(event) => setReference(event.target.value)} />
        <button className="button button-primary" disabled={!eventId || busy || !reference.trim()} onClick={() => void checkIn(reference)}>{busy ? 'Checking in…' : 'Check in'}</button>
      </div>
      {message && <p className="alert alert-success">{message}</p>}
      {error && <p className="alert alert-error">{error}</p>}
    </div>
    <div className="panel-heading attendance-history-heading"><div><span className="section-kicker">CHECK-IN LOG</span><h3>Attendance history</h3><p className="muted">Each confirmed registration can be checked in once.</p></div>
      <button className="button button-outline" disabled={!rows.length} onClick={exportCsv}>Export CSV</button>
    </div>
    {rows.length ? <div className="participant-table-wrap"><table className="participant-table"><thead><tr><th>Participant</th><th>Category / Team</th><th>Checked in</th><th>Recorded by</th></tr></thead><tbody>
      {rows.map((row) => <tr key={row.id}><td data-label="Participant"><strong>{row.fullName}</strong><small>{row.email}</small></td><td data-label="Category / Team">{row.category || '—'}<small>{row.teamName || '—'}</small></td><td data-label="Checked in">{new Date(row.checkedInAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })}</td><td data-label="Recorded by">{row.checkedInBy ?? '—'}</td></tr>)}
    </tbody></table></div> : <div className="empty-events"><strong>No check-ins yet</strong><p>Attendance will appear here after a confirmed participant is checked in.</p></div>}
  </section>;
}
