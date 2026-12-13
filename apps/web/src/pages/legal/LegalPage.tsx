import { Link, useLocation } from 'react-router-dom';
import {
  ArrowLeft,
  FileText,
  LockKeyhole,
  ShieldCheck,
} from 'lucide-react';

const LAST_UPDATED = '9 November 2026';

export default function LegalPage() {
  const location = useLocation();
  const isPrivacy = location.pathname === '/privacy';

  return (
    <main className="auth-shell legal-shell">
      <div className="auth-atmosphere" aria-hidden="true">
        <span className="auth-orb auth-orb-violet" />
        <span className="auth-orb auth-orb-cyan" />
        <span className="auth-grid" />
      </div>

      <header className="auth-topbar">
        <Link to="/" className="auth-brand" aria-label="Kims Bot home">
          <span className="auth-brand-mark">
            <ShieldCheck size={20} />
          </span>
          <span className="auth-brand-name">
            KIMS<span>BOT</span>
          </span>
        </Link>
        <Link to="/register" className="legal-header-link">
          Back to registration
        </Link>
      </header>

      <section className="legal-main">
        <article className="legal-card">
          <div className="legal-eyebrow">
            {isPrivacy ? <LockKeyhole size={14} /> : <FileText size={14} />}
            KIMS BOT · LEGAL
          </div>

          <h1>{isPrivacy ? 'Privacy Policy' : 'Terms of Service'}</h1>

          <p className="legal-updated">Last updated: {LAST_UPDATED}</p>

          {isPrivacy ? (
            <>
              <p className="legal-intro">
                This policy explains the information Kims Bot may process
                when you create an account and use its development
                workspace. The exact services and processing involved
                depend on which features are enabled in your deployment.
              </p>

              <section className="legal-section">
                <h2>1. Information associated with your account</h2>
                <p>
                  When you register or sign in, the authentication service
                  may process your email address, authentication credentials,
                  account identifier, verification status and account
                  metadata such as your display name.
                </p>
              </section>

              <section className="legal-section">
                <h2>2. Authentication and session storage</h2>
                <p>
                  Kims Bot uses Supabase Authentication in its current
                  frontend architecture. Depending on your Remember me
                  selection, the browser session is stored in session
                  storage or persistent local storage. Signing out removes
                  the locally stored authentication session.
                </p>
              </section>

              <section className="legal-section">
                <h2>3. Local agent and project files</h2>
                <p>
                  The local agent is designed to run on your own computer.
                  When you explicitly queue a project, the project files
                  you submit are sent to the local agent configured in
                  your application. The agent may write those files into
                  its configured project directory.
                </p>
                <p>
                  Do not queue files containing passwords, private keys,
                  access tokens or other secrets unless you have first
                  removed or protected them.
                </p>
              </section>

              <section className="legal-section">
                <h2>4. AI-assisted features</h2>
                <p>
                  AI-assisted planning may process the prompts,
                  descriptions and requirements you submit. The providers,
                  processing locations and retention practices depend on
                  the AI service configured by the operator of your
                  deployment. Review that deployment's configuration
                  before submitting confidential information.
                </p>
              </section>

              <section className="legal-section">
                <h2>5. Security</h2>
                <p>
                  We aim to use appropriate technical safeguards, including
                  authenticated access and protected service configuration.
                  No internet-connected system or local device can be
                  guaranteed completely secure. Keep your credentials and
                  devices protected.
                </p>
              </section>

              <section className="legal-section">
                <h2>6. Data retention and third-party services</h2>
                <p>
                  Retention periods and the handling of information by
                  infrastructure, authentication, email and AI providers
                  are determined by the services and policies configured
                  for the deployed application. Consult those providers'
                  applicable policies for their processing details.
                </p>
              </section>

              <section className="legal-section">
                <h2>7. Your choices</h2>
                <p>
                  You can stop using the application and sign out. For
                  account-data access or deletion requests, use the
                  support channel published by the operator of your
                  deployment. Do not send passwords or secret tokens
                  when making a request.
                </p>
              </section>

              <section className="legal-section">
                <h2>8. Changes to this policy</h2>
                <p>
                  This policy may be updated as Kims Bot features and
                  service providers change. The updated version should
                  be published here with its revised date.
                </p>
              </section>
            </>
          ) : (
            <>
              <p className="legal-intro">
                These terms describe the basic conditions for using Kims
                Bot, an AI-assisted development workspace with a local
                coding agent. By creating an account or using the
                application, you agree to use it responsibly and in
                accordance with applicable law.
              </p>

              <section className="legal-section">
                <h2>1. Your account</h2>
                <p>
                  You are responsible for providing accurate registration
                  information, protecting your sign-in credentials and
                  activity performed through your account. Notify the
                  application operator if you believe your account has
                  been accessed without permission.
                </p>
              </section>

              <section className="legal-section">
                <h2>2. Acceptable use</h2>
                <p>
                  You must have the rights and permissions needed to
                  submit, modify and generate the code and other materials
                  you use with Kims Bot. Do not use the application to
                  violate laws, infringe another person's rights,
                  distribute malicious software or gain unauthorized
                  access to systems or data.
                </p>
              </section>

              <section className="legal-section">
                <h2>3. Project files and local execution</h2>
                <p>
                  Kims Bot's local agent can create or modify files in
                  its configured project directory when you queue work.
                  Review the project and the target directory before
                  starting a task. Maintain backups of important files.
                  You are responsible for reviewing changes before
                  running or deploying generated code.
                </p>
              </section>

              <section className="legal-section">
                <h2>4. AI-generated output</h2>
                <p>
                  AI-generated plans, code and recommendations can be
                  incomplete, inaccurate, insecure or unsuitable for
                  your use case. You must independently review, test
                  and validate all output. Do not rely on generated
                  output as a substitute for professional review where
                  that review is necessary.
                </p>
              </section>

              <section className="legal-section">
                <h2>5. Your content</h2>
                <p>
                  You retain the rights you have in the content and
                  project materials you submit. You authorize the
                  application and the services you configure to process
                  that content only as needed to provide the features
                  you use. You are responsible for ensuring you have
                  the right to submit that content.
                </p>
              </section>

              <section className="legal-section">
                <h2>6. Availability and changes</h2>
                <p>
                  Features may depend on your internet connection,
                  local computer, configured providers and deployment.
                  Features may change, become unavailable or require
                  updates. No uninterrupted availability or particular
                  AI-generated result is guaranteed.
                </p>
              </section>

              <section className="legal-section">
                <h2>7. Suspension and termination</h2>
                <p>
                  Access may be restricted where necessary to protect
                  the application, its users or connected systems, or
                  where use violates these terms or applicable law.
                  You may stop using the application at any time.
                </p>
              </section>

              <section className="legal-section">
                <h2>8. Limitation and applicable law</h2>
                <p>
                  To the extent permitted by applicable law, Kims Bot
                  is provided without a guarantee that generated
                  output will meet your requirements. Nothing in these
                  terms excludes rights or remedies that cannot
                  lawfully be excluded. Applicable legal requirements
                  depend on the operator and deployment.
                </p>
              </section>

              <section className="legal-section">
                <h2>9. Changes to these terms</h2>
                <p>
                  These terms may be updated as the product develops.
                  The latest version and revision date will be
                  published on this page.
                </p>
              </section>
            </>
          )}

          <div className="legal-notice">
            <ShieldCheck size={17} />
            <p>
              These are initial product terms and privacy disclosures.
              The operator should review them against the final
              deployment, providers, data practices and applicable
              legal requirements before public launch.
            </p>
          </div>

          <div className="legal-actions">
            <Link to="/register" className="legal-back-link">
              <ArrowLeft size={15} />
              Return to registration
            </Link>
            <Link
              to={isPrivacy ? '/terms' : '/privacy'}
              className="legal-switch-link"
            >
              {isPrivacy ? 'Terms of Service' : 'Privacy Policy'}
            </Link>
          </div>
        </article>
      </section>

      <footer className="auth-footer">
        <span>© {new Date().getFullYear()} Kims Bot</span>
        <span className="auth-footer-divider">·</span>
        <span>AI-powered development workspace</span>
      </footer>
    </main>
  );
}
