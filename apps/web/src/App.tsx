const highlights = [
  {
    number: '01',
    title: 'Plan every event',
    description: 'Organize seminars, conferences, training, sports, and competitions in one workspace.',
  },
  {
    number: '02',
    title: 'Manage participants',
    description: 'Publish registration links, organize teams, and coordinate event attendance.',
  },
  {
    number: '03',
    title: 'Run competitions',
    description: 'Configure judges and scoring criteria, then calculate and publish results.',
  },
];

export default function App() {
  return (
    <main className="page-shell">
      <nav className="topbar" aria-label="Main navigation">
        <a className="brand" href="/" aria-label="EventPilot home">
          <span className="brand-mark">E</span>
          <span>EventPilot</span>
        </a>
        <span className="status-label">Platform preview</span>
      </nav>

      <section className="hero">
        <p className="eyebrow">EVENTS, WITHOUT THE CHAOS</p>
        <h1>Bring every event detail into <span>one place.</span></h1>
        <p className="hero-copy">
          Plan events, welcome participants, track attendance, manage competitions, and share results
          with one connected platform.
        </p>
        <div className="hero-actions">
          <span className="primary-action">Coming soon</span>
          <span className="secondary-action">Built for organizations</span>
        </div>
        <div className="hero-footnote">A new way to plan, manage, and experience events.</div>
      </section>

      <section className="highlights" aria-label="Platform capabilities">
        {highlights.map((item) => (
          <article className="highlight-card" key={item.number}>
            <span className="card-number">{item.number}</span>
            <h2>{item.title}</h2>
            <p>{item.description}</p>
          </article>
        ))}
      </section>

      <footer className="footer">
        <span>© {new Date().getFullYear()} EventPilot</span>
        <span>All-in-One Event Management and Competition Platform</span>
      </footer>
    </main>
  );
}
