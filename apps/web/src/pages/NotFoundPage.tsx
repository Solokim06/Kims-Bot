import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Compass, Home, Search } from 'lucide-react';
import './NotFoundPage.css';

export default function NotFoundPage() {
  const location = useLocation();

  return (
    <main className="not-found">
      <div className="not-found__atmosphere" aria-hidden="true">
        <span className="not-found__orb not-found__orb--one" />
        <span className="not-found__orb not-found__orb--two" />
        <span className="not-found__grid" />
      </div>

      <div className="not-found__content">
        <Link to="/" className="not-found__brand" aria-label="Kims Bot home">
          <span className="not-found__brand-icon">
            <Compass size={19} />
          </span>
          <span>Kims <strong>Bot</strong></span>
        </Link>

        <div className="not-found__visual" aria-hidden="true">
          <span className="not-found__visual-ring not-found__visual-ring--outer" />
          <span className="not-found__visual-ring not-found__visual-ring--inner" />
          <span className="not-found__visual-core">
            <Search size={34} strokeWidth={1.5} />
          </span>
          <span className="not-found__visual-code">404</span>
          <span className="not-found__visual-dot not-found__visual-dot--one" />
          <span className="not-found__visual-dot not-found__visual-dot--two" />
        </div>

        <p className="not-found__eyebrow">
          <span /> ROUTE NOT FOUND
        </p>

        <h1>
          This path leads
          <br />
          <span>nowhere.</span>
        </h1>

        <p className="not-found__description">
          The page may have moved, been removed, or the address may be
          incorrect. Let's get you back on track.
        </p>

        <div className="not-found__path">
          <span>REQUESTED PATH</span>
          <code>{location.pathname}</code>
        </div>

        <div className="not-found__actions">
          <Link to="/studio" className="not-found__primary">
            <Home size={17} />
            Back to workspace
            <ArrowRight size={16} />
          </Link>

          <button
            type="button"
            className="not-found__secondary"
            onClick={() => window.history.back()}
          >
            <ArrowLeft size={16} />
            Go back
          </button>
        </div>

        <p className="not-found__footer">
          KIMS BOT <span>·</span> DEVELOPMENT WORKSPACE
        </p>
      </div>
    </main>
  );
}
