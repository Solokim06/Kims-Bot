import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bot,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  CircleX,
  FileCode2,
  FolderKanban,
  KeyRound,
  LifeBuoy,
  LockKeyhole,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff,
  Wrench,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAgent } from '../../hooks/useAgent';

type HelpTopic = {
  title: string;
  description: string;
  icon: typeof BookOpen;
  steps: string[];
};

const HELP_TOPICS: HelpTopic[] = [
  {
    title: 'Getting started',
    description: 'Understand the main areas of Kims Bot and how they work together.',
    icon: BookOpen,
    steps: [
      'Open Studio to view your workspace and current project activity.',
      'Create a project by describing what you want Kims Bot to build.',
      'Review the generated project plan and its files before starting execution.',
      'Open Projects to monitor progress and inspect generated files.',
      'Use Activity to monitor active tasks and recent project states.',
    ],
  },
  {
    title: 'Creating and managing projects',
    description: 'Learn how to plan, inspect, execute, and manage coding projects.',
    icon: FolderKanban,
    steps: [
      'Give each project a descriptive title.',
      'Describe the expected behaviour, requirements, and constraints clearly.',
      'Review the generated files before queueing a project.',
      'Check that your local agent is connected before starting local execution.',
      'Open a project to inspect its files, progress, and execution status.',
    ],
  },
  {
    title: 'Connecting the local agent',
    description: 'Troubleshoot communication between the web application and your computer.',
    icon: Bot,
    steps: [
      'Start the Kims Bot Python agent on your Windows computer.',
      'Confirm that the local bridge is listening at http://127.0.0.1:8765.',
      'Use the Local Agent connection controls to test the bridge.',
      'Complete pairing using the pairing code displayed by your local agent.',
      'Confirm that the VS Code extension is installed and available.',
    ],
  },
  {
    title: 'Account and authentication',
    description: 'Manage your account, password, and sign-in security.',
    icon: KeyRound,
    steps: [
      'Use Profile settings to update your display name and profile information.',
      'Use Security settings to change your password.',
      'Verify your email address when prompted.',
      'Use the password recovery flow if you cannot sign in.',
      'Sign out when using a shared computer.',
    ],
  },
  {
    title: 'Privacy and security',
    description: 'Understand important security considerations when using Kims Bot.',
    icon: ShieldCheck,
    steps: [
      'Never share your passwords, API keys, pairing codes, or agent session tokens.',
      'Keep private credentials in environment variables or a secure secrets manager.',
      'Review project descriptions and generated files before executing tasks.',
      'Only pair the local agent with a Kims Bot application instance you trust.',
      'Keep your browser, Python installation, and VS Code extension updated.',
    ],
  },
];

const FAQS = [
  {
    question: 'Why is my local agent showing as offline?',
    answer:
      'The local agent runs on your computer, independently of the web application. Make sure the Python agent is running, the local bridge is listening on port 8765, and your browser can reach 127.0.0.1. Then run the connection test again.',
  },
  {
    question: 'Why can’t I queue a project?',
    answer:
      'A project must have a valid plan and generated files before it can be queued. Check the project details for validation errors. Also confirm that the local agent is running and paired if the task requires local execution.',
  },
  {
    question: 'Why are my notifications unavailable?',
    answer:
      'In-app notification history requires the notifications database table and its access policies to be configured on the backend. Local browser preferences are separate from remote notification delivery.',
  },
  {
    question: 'Why can’t I update my email address?',
    answer:
      'Email changes require a dedicated verification flow. Your current profile settings keep the sign-in email read-only to avoid changing account identity without confirmation.',
  },
  {
    question: 'Where are generated projects saved?',
    answer:
      'Generated projects are saved by the local agent according to its configured output directory. The web application can display project information, but your computer controls the actual local filesystem.',
  },
  {
    question: 'Can I use Kims Bot without the local agent?',
    answer:
      'You can explore the workspace and manage project information when the application backend is configured. Local coding execution, filesystem access, and VS Code integration require the local agent.',
  },
];

function HelpTopicCard({
  topic,
  expanded,
  onToggle,
}: {
  topic: HelpTopic;
  expanded: boolean;
  onToggle: () => void;
}) {
  const Icon = topic.icon;

  return (
    <article className={`help-topic${expanded ? ' is-expanded' : ''}`}>
      <button
        type="button"
        className="help-topic__trigger"
        onClick={onToggle}
        aria-expanded={expanded}
      >
        <span className="help-topic__icon">
          <Icon size={19} />
        </span>

        <span className="help-topic__copy">
          <strong>{topic.title}</strong>
          <span>{topic.description}</span>
        </span>

        <ChevronDown
          size={18}
          className="help-topic__chevron"
          aria-hidden="true"
        />
      </button>

      {expanded && (
        <div className="help-topic__content">
          <ol>
            {topic.steps.map((step, index) => (
              <li key={`${topic.title}-${index}`}>
                <span className="help-topic__step-number">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </article>
  );
}

function FAQItem({
  question,
  answer,
  expanded,
  onToggle,
}: {
  question: string;
  answer: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <article className={`help-faq${expanded ? ' is-expanded' : ''}`}>
      <button
        type="button"
        className="help-faq__trigger"
        onClick={onToggle}
        aria-expanded={expanded}
      >
        <span>{question}</span>
        <ChevronDown size={17} />
      </button>

      {expanded && <p className="help-faq__answer">{answer}</p>}
    </article>
  );
}

export default function HelpSettingsPage() {
  const navigate = useNavigate();
  const {
    connection,
    isLoading,
    isRefreshing,
    refresh,
    checkConnection,
  } = useAgent({
    autoRefresh: false,
  });

  const [expandedTopic, setExpandedTopic] = useState<string | null>(
    'Getting started',
  );
  const [expandedFaq, setExpandedFaq] = useState<string | null>(null);
  const [testingConnection, setTestingConnection] = useState(false);

  const runConnectionTest = useCallback(async () => {
    setTestingConnection(true);

    try {
      await checkConnection();
      await refresh();
    } finally {
      setTestingConnection(false);
    }
  }, [checkConnection, refresh]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const agentOnline = connection.connected;
  const agentPaired = connection.paired;
  const extensionInstalled = connection.extensionInstalled;

  return (
    <div className="settings-page help-page">
      <header className="settings-page__header help-page__header">
        <div>
          <span className="settings-eyebrow">
            <LifeBuoy size={13} />
            SUPPORT CENTRE
          </span>

          <h1>Help & Support</h1>

          <p>
            Documentation, troubleshooting, and guidance for getting the most
            out of your coding workspace.
          </p>
        </div>

        <div className="help-page__header-icon">
          <CircleHelp size={27} />
        </div>
      </header>

      <section className="help-hero">
        <div className="help-hero__content">
          <span className="help-hero__eyebrow">
            <MessageCircle size={14} />
            KIMS BOT KNOWLEDGE CENTRE
          </span>

          <h2>Build with confidence.</h2>

          <p>
            Find answers to common questions, understand your workspace, and
            troubleshoot your local development environment.
          </p>

          <button
            type="button"
            className="help-hero__button"
            onClick={() => navigate('/studio')}
          >
            Open your workspace
            <ArrowRight size={16} />
          </button>
        </div>

        <div className="help-hero__visual" aria-hidden="true">
          <div className="help-hero__orbit help-hero__orbit--outer" />
          <div className="help-hero__orbit help-hero__orbit--inner" />
          <div className="help-hero__core">
            <Bot size={39} />
          </div>
          <span className="help-hero__spark help-hero__spark--one" />
          <span className="help-hero__spark help-hero__spark--two" />
          <span className="help-hero__spark help-hero__spark--three" />
        </div>
      </section>

      <section className="help-agent-card">
        <div className="help-agent-card__heading">
          <div className="help-agent-card__identity">
            <span className="help-agent-card__icon">
              <Activity size={19} />
            </span>

            <div>
              <h2>Local agent diagnostics</h2>
              <p>Check the connection to your development machine.</p>
            </div>
          </div>

          <button
            type="button"
            className="settings-button settings-button--secondary"
            onClick={() => void runConnectionTest()}
            disabled={testingConnection || isLoading || isRefreshing}
          >
            <RefreshCw
              size={15}
              className={
                testingConnection || isRefreshing
                  ? 'help-spin'
                  : undefined
              }
            />
            {testingConnection || isRefreshing ? 'Testing...' : 'Test connection'}
          </button>
        </div>

        <div className="help-agent-card__status">
          <div className="help-agent-card__main-status">
            <span
              className={`help-agent-card__status-dot ${
                agentOnline ? 'is-online' : 'is-offline'
              }`}
            />

            <div>
              <strong>
                {isLoading
                  ? 'Checking connection'
                  : agentOnline
                    ? 'Agent is reachable'
                    : 'Agent is not reachable'}
              </strong>
              <span>
                {agentOnline
                  ? 'The local bridge responded to the latest status check.'
                  : 'Start the local Python agent and check the bridge address.'}
              </span>
            </div>
          </div>

          <div className="help-agent-card__checks">
            <div>
              {agentOnline ? (
                <CheckCircle2 size={16} />
              ) : (
                <WifiOff size={16} />
              )}
              <span>Bridge connection</span>
              <strong>{agentOnline ? 'Online' : 'Offline'}</strong>
            </div>

            <div>
              {agentPaired ? (
                <CheckCircle2 size={16} />
              ) : (
                <CircleX size={16} />
              )}
              <span>Agent pairing</span>
              <strong>{agentPaired ? 'Paired' : 'Not paired'}</strong>
            </div>

            <div>
              {extensionInstalled ? (
                <CheckCircle2 size={16} />
              ) : (
                <CircleX size={16} />
              )}
              <span>VS Code extension</span>
              <strong>{extensionInstalled ? 'Detected' : 'Not detected'}</strong>
            </div>
          </div>
        </div>

        {connection.error && (
          <div className="settings-alert settings-alert--error">
            <CircleX size={16} />
            <span>{connection.error}</span>
          </div>
        )}

        <div className="help-agent-card__footer">
          <span>
            <Wifi size={14} />
            Local address: 127.0.0.1:8765
          </span>

          <button
            type="button"
            onClick={() => navigate('/agent')}
            className="help-inline-link"
          >
            Open agent controls
            <ArrowRight size={14} />
          </button>
        </div>
      </section>

      <section className="help-section">
        <div className="help-section__heading">
          <div>
            <span className="settings-eyebrow">LEARNING CENTRE</span>
            <h2>Explore the guides</h2>
            <p>Step-by-step guidance for the main Kims Bot features.</p>
          </div>

          <span className="help-section__count">
            {HELP_TOPICS.length} guides
          </span>
        </div>

        <div className="help-topics">
          {HELP_TOPICS.map((topic) => (
            <HelpTopicCard
              key={topic.title}
              topic={topic}
              expanded={expandedTopic === topic.title}
              onToggle={() =>
                setExpandedTopic((current) =>
                  current === topic.title ? null : topic.title,
                )
              }
            />
          ))}
        </div>
      </section>

      <section className="help-section help-section--faq">
        <div className="help-section__heading">
          <div>
            <span className="settings-eyebrow">QUICK ANSWERS</span>
            <h2>Frequently asked questions</h2>
            <p>Solutions to common setup and workspace issues.</p>
          </div>

          <span className="help-section__count">
            {FAQS.length} answers
          </span>
        </div>

        <div className="help-faq-list">
          {FAQS.map((faq) => (
            <FAQItem
              key={faq.question}
              question={faq.question}
              answer={faq.answer}
              expanded={expandedFaq === faq.question}
              onToggle={() =>
                setExpandedFaq((current) =>
                  current === faq.question ? null : faq.question,
                )
              }
            />
          ))}
        </div>
      </section>

      <section className="help-shortcuts">
        <div className="help-shortcuts__heading">
          <span className="settings-eyebrow">QUICK NAVIGATION</span>
          <h2>Go directly to a workspace area</h2>
        </div>

        <div className="help-shortcuts__grid">
          <button type="button" onClick={() => navigate('/projects')}>
            <FolderKanban size={18} />
            <span>
              <strong>Projects</strong>
              <small>Manage your coding projects</small>
            </span>
            <ArrowRight size={15} />
          </button>

          <button type="button" onClick={() => navigate('/activity')}>
            <Activity size={18} />
            <span>
              <strong>Activity</strong>
              <small>Monitor project execution</small>
            </span>
            <ArrowRight size={15} />
          </button>

          <button type="button" onClick={() => navigate('/settings/security')}>
            <LockKeyhole size={18} />
            <span>
              <strong>Security</strong>
              <small>Manage account protection</small>
            </span>
            <ArrowRight size={15} />
          </button>

          <button
            type="button"
            onClick={() => navigate('/settings/notifications')}
          >
            <MessageCircle size={18} />
            <span>
              <strong>Notifications</strong>
              <small>Review notification settings</small>
            </span>
            <ArrowRight size={15} />
          </button>
        </div>
      </section>

      <footer className="help-page__footer">
        <div>
          <Wrench size={16} />
          <span>
            Need more help? Check the connection and review the troubleshooting
            guides above.
          </span>
        </div>

        <span className="help-page__footer-note">
          <FileCode2 size={14} />
          Kims Bot Support Centre
        </span>
      </footer>
    </div>
  );
}
