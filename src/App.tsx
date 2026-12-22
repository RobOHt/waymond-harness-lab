import { useMemo, useState } from 'react';
import { BookOpen, Cpu, CheckSquare, ShieldAlert } from 'lucide-react';
import { SAMPLE_SESSIONS, runEvalSuite } from './engine';
import BridgeTab from './components/BridgeTab';
import HarnessTab from './components/HarnessTab';
import EvalsTab from './components/EvalsTab';
import AuditTab from './components/AuditTab';

type TabId = 'bridge' | 'harness' | 'evals' | 'audit';

const TABS: Array<{ id: TabId; index: string; label: string }> = [
  { id: 'bridge', index: '01', label: 'Session → Territory' },
  { id: 'harness', index: '02', label: 'Context & Memory Router' },
  { id: 'evals', index: '03', label: '60-Case Evals & RLVR' },
  { id: 'audit', index: '04', label: 'Live ambition.inc Audit' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('bridge');

  const evalSummary = useMemo(() => runEvalSuite(), []);

  return (
    <div className="app-shell">
      <header className="masthead">
        <div className="masthead-inner">
          <div className="masthead-top">
            <div className="masthead-brand">
              <span className="eyebrow">AMBITION PRODUCT / HARNESS WORKBENCH</span>
              <h1 className="masthead-title">Waymond Harness Lab</h1>
              <p className="masthead-subtitle">
                Turning coding-agent sessions into durable mental-model territory, outcome-scoped
                memory capsules, deterministic 60-case evals, and production URL policy audits.
              </p>
            </div>

            <div className="metric-pills" aria-label="Live workbench status metrics">
              <button
                type="button"
                className="metric-pill metric-pill--forest"
                data-testid="metric-evals"
                onClick={() => setActiveTab('evals')}
              >
                <span className="metric-dot" />
                {evalSummary.passed}/{evalSummary.total} Evals
              </button>
              <button
                type="button"
                className="metric-pill metric-pill--indigo"
                data-testid="metric-parity"
                title={`SHA-256: ${evalSummary.canonicalDigestSha256}`}
                onClick={() => setActiveTab('evals')}
              >
                <span className="metric-dot" />
                SHA-256 Parity · <span className="mono">{evalSummary.canonicalDigestSha256.slice(0, 8)}</span>
              </button>
              <button
                type="button"
                className="metric-pill metric-pill--cobalt"
                data-testid="metric-harnesses"
                onClick={() => setActiveTab('bridge')}
              >
                <span className="metric-dot" />
                {SAMPLE_SESSIONS.length} Coding Harnesses
              </button>
              <button
                type="button"
                className="metric-pill metric-pill--vermilion"
                data-testid="metric-audit"
                onClick={() => setActiveTab('audit')}
              >
                <span className="metric-dot" />
                Live connect.html Audit
              </button>
            </div>
          </div>

          <nav className="tab-nav" role="tablist" aria-label="Waymond Harness Lab sections">
            {TABS.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`panel-${tab.id}`}
                  data-testid={`tab-${tab.id}`}
                  className="tab-btn"
                  onClick={() => setActiveTab(tab.id)}
                >
                  <span className="tab-index">{tab.index}</span>
                  {tab.id === 'bridge' && <BookOpen size={14} />}
                  {tab.id === 'harness' && <Cpu size={14} />}
                  {tab.id === 'evals' && <CheckSquare size={14} />}
                  {tab.id === 'audit' && <ShieldAlert size={14} />}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main
        className="workbench-main"
        id={`panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`tab-${activeTab}`}
      >
        {activeTab === 'bridge' && <BridgeTab />}
        {activeTab === 'harness' && <HarnessTab />}
        {activeTab === 'evals' && <EvalsTab evalSummary={evalSummary} />}
        {activeTab === 'audit' && <AuditTab />}
      </main>

      <footer className="colophon">
        <div className="colophon-inner">
          <span>
            Waymond Harness Lab · Paper &amp; Ink Editorial Workbench · Built for Ambition
          </span>
          <span className="mono">
            CLI Parity: python scripts/verify_parity.py · Digest{' '}
            {evalSummary.canonicalDigestSha256.slice(0, 12)}
          </span>
        </div>
      </footer>
    </div>
  );
}
