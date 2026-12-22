import { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Download,
  Search,
  Terminal,
  XCircle,
} from 'lucide-react';
import { EVAL_SUITE, buildRlvrTrajectories, trajectoriesToJsonl } from '../engine';
import type { EvalCaseSpec, EvalSuiteId, EvalSuiteSummary } from '../engine/types';

interface EvalsTabProps {
  evalSummary: EvalSuiteSummary;
}

const SUITE_ORDER: EvalSuiteId[] = [
  'hard-negative-retrieval',
  'fail-closed-citations',
  'productive-friction',
  'pii-and-boundary',
  'live-ambition-regressions',
];

const SUITE_SHORT_LABELS: Record<EvalSuiteId, string> = {
  'hard-negative-retrieval': 'RETRIEVAL',
  'fail-closed-citations': 'CITATIONS',
  'productive-friction': 'FRICTION',
  'pii-and-boundary': 'PII SAFETY',
  'live-ambition-regressions': 'LIVE AUDIT',
};

const SUITE_LABELS: Record<EvalSuiteId, string> = {
  'hard-negative-retrieval': 'Hard-Negative Retrieval',
  'fail-closed-citations': 'Fail-Closed Citations',
  'productive-friction': 'Productive Friction',
  'pii-and-boundary': 'PII & Boundary',
  'live-ambition-regressions': 'Live Ambition Regressions',
};

function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => false);
  }
  return Promise.resolve(false);
}

export default function EvalsTab({ evalSummary }: EvalsTabProps) {
  const [activeSuite, setActiveSuite] = useState<EvalSuiteId | 'all'>('all');
  const [searchText, setSearchText] = useState<string>('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [copiedDigest, setCopiedDigest] = useState<boolean>(false);
  const [copiedJsonl, setCopiedJsonl] = useState<boolean>(false);
  const [showRawJsonl, setShowRawJsonl] = useState<boolean>(false);

  const specById = useMemo(() => {
    const map = new Map<string, EvalCaseSpec>();
    for (const spec of EVAL_SUITE) {
      map.set(spec.id, spec);
    }
    return map;
  }, []);

  const filteredResults = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return evalSummary.results.filter((res) => {
      if (activeSuite !== 'all' && res.suite !== activeSuite) return false;
      if (!q) return true;
      return (
        res.id.toLowerCase().includes(q) ||
        res.title.toLowerCase().includes(q) ||
        res.suite.toLowerCase().includes(q) ||
        res.actualSummary.toLowerCase().includes(q)
      );
    });
  }, [evalSummary.results, activeSuite, searchText]);

  const trajectories = useMemo(() => buildRlvrTrajectories(), []);
  const jsonlOutput = useMemo(() => trajectoriesToJsonl(trajectories), [trajectories]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopyDigest = async () => {
    await copyTextSafe(evalSummary.canonicalDigestSha256);
    setCopiedDigest(true);
    window.setTimeout(() => setCopiedDigest(false), 1800);
  };

  const handleCopyJsonl = async () => {
    await copyTextSafe(jsonlOutput);
    setCopiedJsonl(true);
    window.setTimeout(() => setCopiedJsonl(false), 1800);
  };

  const handleDownloadJsonl = () => {
    const blob = new Blob([jsonlOutput], { type: 'application/x-ndjson;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'waymond-rlvr-trajectories.jsonl';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="workbench-stack" data-testid="evals-tab">
      {/* Top Scoreboard & SHA-256 Parity Digest */}
      <div className="eval-hero-grid">
        <section className="ed-card" data-testid="eval-scoreboard">
          <div className="eyebrow">01 / Deterministic Structured Benchmark</div>
          <div
            style={{
              display: 'flex',
              alignItems: 'baseline',
              gap: 14,
              marginTop: 8,
              flexWrap: 'wrap',
            }}
          >
            <div className="scoreboard-big">
              {evalSummary.passed}/{evalSummary.total}
            </div>
            <div>
              <div style={{ fontWeight: 600, fontSize: 16 }}>
                passed ({evalSummary.passRatePct.toFixed(0)}%)
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                {evalSummary.failed === 0
                  ? 'All 5 suites green — zero regressions across retrieval, citations, friction, PII, and live ambition.inc checks.'
                  : `${evalSummary.failed} failing cases detected.`}
              </div>
            </div>
          </div>

          <div className="suite-mini-grid">
            {SUITE_ORDER.map((suiteId) => {
              const bucket = evalSummary.bySuite[suiteId];
              return (
                <div
                  key={suiteId}
                  style={{
                    padding: '7px 8px',
                    background: 'var(--paper-canvas)',
                    border: '1px solid var(--paper-rule)',
                    borderRadius: 'var(--radius-sm)',
                  }}
                >
                  <div
                    className="mono"
                    style={{
                      fontSize: 10,
                      color: 'var(--ink-muted)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={suiteId}
                  >
                    {SUITE_SHORT_LABELS[suiteId]}
                  </div>
                  <div className="mono" style={{ fontSize: 13, fontWeight: 600, color: 'var(--accent-forest)' }}>
                    {bucket.passed}/{bucket.total}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="ed-card" data-testid="parity-digest-card">
          <div className="ed-card-header" style={{ marginBottom: 8 }}>
            <div>
              <div className="eyebrow">TypeScript ↔ Python Cross-Runtime Parity</div>
              <h3 className="ed-card-title">Verified SHA-256 Canonical Digest</h3>
            </div>
            <button
              type="button"
              className="btn btn--sm"
              data-testid="btn-copy-digest"
              onClick={handleCopyDigest}
            >
              {copiedDigest ? <Check size={13} /> : <Copy size={13} />}
              {copiedDigest ? 'Copied' : 'Copy digest'}
            </button>
          </div>

          <div className="ed-well" style={{ marginBottom: 10 }}>
            <div className="eyebrow" style={{ marginBottom: 4 }}>
              canonicalDigestSha256
            </div>
            <div
              className="mono"
              style={{ fontSize: 12.5, wordBreak: 'break-all', fontWeight: 600 }}
              data-testid="canonical-digest-value"
            >
              {evalSummary.canonicalDigestSha256}
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 12.5,
              color: 'var(--ink-secondary)',
            }}
          >
            <Terminal size={14} style={{ flexShrink: 0, color: 'var(--accent-indigo)' }} />
            <span>
              Verify exact bit-for-bit TypeScript &amp; Python backend parity from the CLI via{' '}
              <code
                style={{
                  background: 'var(--paper-well)',
                  padding: '2px 6px',
                  borderRadius: 4,
                  fontSize: 11.5,
                }}
              >
                python scripts/verify_parity.py
              </code>
              .
            </span>
          </div>
        </section>
      </div>

      {/* Filterable 60-Case Benchmark List */}
      <section className="ed-card">
        <div className="ed-card-header">
          <div>
            <div className="eyebrow">02 / Case-by-Case Inspection</div>
            <h3 className="ed-card-title">All 60 Eval Cases</h3>
          </div>
          <div style={{ position: 'relative', minWidth: 240 }}>
            <Search
              size={14}
              style={{
                position: 'absolute',
                left: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--ink-muted)',
              }}
            />
            <input
              type="text"
              className="ed-input"
              style={{ paddingLeft: 32, paddingTop: 6, paddingBottom: 6 }}
              data-testid="eval-search-input"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Filter by ID (RET-01, AMB-02) or title..."
            />
          </div>
        </div>

        {/* Suite Filter Pills */}
        <div className="suite-pills" style={{ marginBottom: 14 }}>
          <button
            type="button"
            className={`suite-pill ${activeSuite === 'all' ? 'suite-pill--active' : ''}`}
            data-testid="suite-filter-all"
            onClick={() => setActiveSuite('all')}
          >
            All ({evalSummary.passed}/{evalSummary.total})
          </button>
          {SUITE_ORDER.map((suiteId) => {
            const bucket = evalSummary.bySuite[suiteId];
            const active = activeSuite === suiteId;
            return (
              <button
                key={suiteId}
                type="button"
                className={`suite-pill ${active ? 'suite-pill--active' : ''}`}
                data-testid={`suite-filter-${suiteId}`}
                onClick={() => setActiveSuite(suiteId)}
              >
                <span>{suiteId}</span>
                <span className="mono" style={{ opacity: 0.8 }}>
                  {bucket.passed}/{bucket.total}
                </span>
              </button>
            );
          })}
        </div>

        {/* Table / Accordion List */}
        <div className="eval-table-wrap" data-testid="eval-cases-list">
          {filteredResults.length === 0 ? (
            <div style={{ padding: 18, color: 'var(--ink-muted)', fontSize: 13 }}>
              No eval cases match your filter.
            </div>
          ) : (
            filteredResults.map((res) => {
              const expanded = Boolean(expandedIds[res.id]);
              const spec = specById.get(res.id);

              return (
                <div key={res.id} className="eval-row" data-testid={`eval-row-${res.id}`}>
                  <button
                    type="button"
                    className="eval-row-trigger"
                    aria-expanded={expanded}
                    onClick={() => toggleExpand(res.id)}
                  >
                    <span className="mono" style={{ fontWeight: 600, fontSize: 12 }}>
                      {res.id}
                    </span>
                    <span className="badge eval-row-suite">{SUITE_LABELS[res.suite]}</span>
                    <span style={{ fontWeight: 500, fontSize: 13 }}>{res.title}</span>
                    <span>
                      <span
                        className={`badge badge--mono ${
                          res.passed ? 'badge--forest' : 'badge--vermilion'
                        }`}
                      >
                        {res.passed ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                        {res.passed ? 'PASS' : 'FAIL'}
                      </span>
                    </span>
                    <span
                      className="mono eval-row-summary"
                      style={{
                        fontSize: 11.5,
                        color: 'var(--ink-secondary)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {res.actualSummary}
                    </span>
                    <span style={{ color: 'var(--ink-muted)', display: 'flex', justifyContent: 'flex-end' }}>
                      {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    </span>
                  </button>

                  {expanded && (
                    <div className="eval-row-details" data-testid={`eval-details-${res.id}`}>
                      {spec && (
                        <div>
                          <strong>Specification:</strong> {spec.description}
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                        <div>
                          <strong>Expected:</strong>{' '}
                          <span className="mono" style={{ fontSize: 11.5 }}>
                            {res.expectedSummary}
                          </span>
                        </div>
                        <div>
                          <strong>Actual:</strong>{' '}
                          <span className="mono" style={{ fontSize: 11.5 }}>
                            {res.actualSummary}
                          </span>
                        </div>
                      </div>
                      <div>
                        <strong>Verifier Details:</strong> {res.details}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Post-Training Data Engine (SFT / DPO / RLVR JSONL) */}
      <section className="ed-card" data-testid="rlvr-section">
        <div className="ed-card-header">
          <div>
            <div className="eyebrow">03 / Post-Training Data Engine (SFT / DPO / RLVR)</div>
            <h3 className="ed-section-title">
              <Database
                size={18}
                style={{ display: 'inline', verticalAlign: '-2px', marginRight: 7 }}
              />
              Verifiable-Reward Trajectory Exporter
            </h3>
            <p className="ed-subtext">
              Deterministic preference pairs scored by hard verifiers (fail-closed citation
              membership, productive-friction rubrics, URL allowlists, and zero-leak scrubbing)
              ready for 8B LoRA DPO / GRPO post-training.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn--primary"
              data-testid="btn-download-jsonl"
              onClick={handleDownloadJsonl}
            >
              <Download size={14} />
              Download .jsonl ({trajectories.length} records)
            </button>
            <button
              type="button"
              className="btn"
              data-testid="btn-copy-jsonl"
              onClick={handleCopyJsonl}
            >
              {copiedJsonl ? <Check size={14} /> : <Copy size={14} />}
              {copiedJsonl ? 'Copied JSONL' : 'Copy JSONL'}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              data-testid="btn-toggle-raw-jsonl"
              onClick={() => setShowRawJsonl((prev) => !prev)}
            >
              {showRawJsonl ? 'Hide raw JSONL' : 'Inspect raw JSONL'}
            </button>
          </div>
        </div>

        {showRawJsonl && (
          <pre className="code-scroll" style={{ marginBottom: 16 }} data-testid="raw-jsonl-preview">
            {jsonlOutput}
          </pre>
        )}

        <div className="rlvr-grid">
          {trajectories.map((rec) => (
            <article key={rec.id} className="rlvr-card" data-testid={`rlvr-card-${rec.id}`}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="citation-pill">{rec.id}</span>
                  <span className="badge badge--indigo badge--mono">{rec.taskType}</span>
                </div>
                <div className="citation-pills">
                  {rec.sourceEvalIds.map((eid) => (
                    <span key={eid} className="badge badge--mono">
                      {eid}
                    </span>
                  ))}
                </div>
              </div>

              <div className="ed-well">
                <div className="eyebrow" style={{ marginBottom: 4 }}>
                  Prompt
                </div>
                <div style={{ fontSize: 12.5, whiteSpace: 'pre-wrap' }}>{rec.prompt}</div>
              </div>

              <div className="rlvr-pair-grid">
                <div className="rlvr-response-box rlvr-response-box--chosen">
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <strong style={{ color: 'var(--accent-forest)' }}>Chosen Trajectory</strong>
                    <span className="stamp stamp--forest">
                      Reward {rec.chosenReward.toFixed(1)}
                    </span>
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{rec.chosenResponse}</div>
                </div>

                <div className="rlvr-response-box rlvr-response-box--rejected">
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <strong style={{ color: 'var(--accent-vermilion)' }}>Rejected Trajectory</strong>
                    <span className="stamp stamp--vermilion">
                      Reward {rec.rejectedReward.toFixed(1)}
                    </span>
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{rec.rejectedResponse}</div>
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <span className="eyebrow" style={{ marginRight: 4 }}>
                  Verifier Checks:
                </span>
                {rec.verifierChecks.map((chk) => (
                  <span key={chk} className="badge badge--forest">
                    <CheckCircle2 size={11} />
                    {chk}
                  </span>
                ))}
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
