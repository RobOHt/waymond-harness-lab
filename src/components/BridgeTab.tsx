import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Copy,
  Eye,
  EyeOff,
  FileEdit,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
} from 'lucide-react';
import {
  SAMPLE_SESSIONS,
  buildWaymondPrompt,
  extractTerritory,
  gradeFrictionResponse,
} from '../engine';
import type {
  Disposition,
  RedactionCategory,
  SampleSession,
  TerritoryTopic,
} from '../engine/types';

const REDACTION_CATEGORIES: Array<{ id: RedactionCategory; label: string }> = [
  { id: 'email', label: 'email' },
  { id: 'api_key', label: 'api_key' },
  { id: 'jwt', label: 'jwt' },
  { id: 'home_path', label: 'home_path' },
  { id: 'phone', label: 'phone' },
  { id: 'ip_address', label: 'ip_address' },
  { id: 'bearer_token', label: 'bearer_token' },
];

const DISPOSITIONS: Array<{ id: Disposition; label: string }> = [
  { id: 'own', label: 'Own' },
  { id: 'curious', label: 'Curious' },
  { id: 'skip', label: 'Skip' },
];

function gapColor(score: number): string {
  if (score >= 70) return '#d94826';
  if (score >= 45) return '#b57d0e';
  return '#256f42';
}

function formatScore(score: number): string {
  if (score <= 1) {
    return `${score.toFixed(2)} / 1.00`;
  }
  return `${Math.round(score)} / 100`;
}

function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => false);
  }
  return Promise.resolve(false);
}

export default function BridgeTab() {
  const defaultSession = SAMPLE_SESSIONS[0];
  const [activeSessionId, setActiveSessionId] = useState<string>(
    defaultSession?.id ?? 'sess-claude-oauth'
  );
  const [customTranscripts, setCustomTranscripts] = useState<Record<string, string>>({});
  const [showEditor, setShowEditor] = useState<boolean>(false);
  const [showScrubDiff, setShowScrubDiff] = useState<boolean>(false);
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const [dispositions, setDispositions] = useState<Record<string, Disposition>>({});
  const [selectedOptionByTopic, setSelectedOptionByTopic] = useState<Record<string, string>>({});
  const [rubricDraft, setRubricDraft] = useState<string>('');
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false);

  const activeSession: SampleSession = useMemo(
    () => SAMPLE_SESSIONS.find((s) => s.id === activeSessionId) ?? SAMPLE_SESSIONS[0],
    [activeSessionId]
  );

  const rawTranscript = customTranscripts[activeSession.id] ?? activeSession.rawTranscript;
  const isModified =
    customTranscripts[activeSession.id] !== undefined &&
    customTranscripts[activeSession.id] !== activeSession.rawTranscript;

  const extraction = useMemo(
    () =>
      extractTerritory({
        id: activeSession.id,
        harness: activeSession.harness,
        projectName: activeSession.projectName,
        rawTranscript,
      }),
    [activeSession.id, activeSession.harness, activeSession.projectName, rawTranscript]
  );

  const selectedTopic: TerritoryTopic | undefined = useMemo(() => {
    if (extraction.topics.length === 0) return undefined;
    return extraction.topics.find((t) => t.id === selectedTopicId) ?? extraction.topics[0];
  }, [extraction.topics, selectedTopicId]);

  const activeDisposition: Disposition = selectedTopic
    ? (dispositions[selectedTopic.id] ?? selectedTopic.defaultDisposition)
    : 'own';

  const firstCitation =
    selectedTopic?.citationTurnIds[0] ?? extraction.session.turns[0]?.id ?? 't1';

  useEffect(() => {
    if (!selectedTopic) {
      setRubricDraft('');
      return;
    }
    const cite = selectedTopic.citationTurnIds[0] ?? extraction.session.turns[0]?.id ?? 't1';
    setRubricDraft(
      `In [${cite}], ${selectedTopic.evidence} Before I sketch the fix, what failure mode do you predict if this invariant breaks under production input?`
    );
  }, [selectedTopic?.id, activeSession.id]);

  const categoryCounts = useMemo(() => {
    const counts: Record<RedactionCategory, number> = {
      email: 0,
      api_key: 0,
      jwt: 0,
      home_path: 0,
      phone: 0,
      ip_address: 0,
      bearer_token: 0,
    };
    for (const span of extraction.session.redactions) {
      counts[span.category] = (counts[span.category] ?? 0) + span.count;
    }
    return counts;
  }, [extraction.session.redactions]);

  const waymondPrompt = useMemo(() => {
    if (!selectedTopic) return '';
    return buildWaymondPrompt(
      activeSession.projectName,
      selectedTopic.title,
      selectedTopic.evidence,
      activeDisposition
    );
  }, [activeSession.projectName, selectedTopic, activeDisposition]);

  const rubricGrade = useMemo(
    () =>
      gradeFrictionResponse({
        disposition: activeDisposition,
        evidenceCitation: firstCitation,
        response: rubricDraft,
      }),
    [activeDisposition, firstCitation, rubricDraft]
  );

  const handleSelectSession = (sessionId: string) => {
    setActiveSessionId(sessionId);
    setSelectedTopicId(null);
  };

  const handleTranscriptChange = (value: string) => {
    setCustomTranscripts((prev) => ({ ...prev, [activeSession.id]: value }));
  };

  const handleInjectSecret = () => {
    const injectedLine = JSON.stringify({
      type: 'tool',
      turn_id: `t_sec_${extraction.session.turns.length + 1}`,
      tool: 'bash',
      had_error: true,
      content:
        'Debug env leaked key sk-live-test1234567890abcd and email reviewer@ambition.inc from /Users/tester/dev/app',
    });
    const next = rawTranscript.trim()
      ? `${rawTranscript.trim()}\n${injectedLine}`
      : injectedLine;
    handleTranscriptChange(next);
    setShowEditor(true);
  };

  const handleResetTranscript = () => {
    setCustomTranscripts((prev) => {
      const next = { ...prev };
      delete next[activeSession.id];
      return next;
    });
  };

  const handleSetDisposition = (topicId: string, disposition: Disposition) => {
    setDispositions((prev) => ({ ...prev, [topicId]: disposition }));
    setSelectedTopicId(topicId);
  };

  const handleCopyPrompt = async () => {
    if (!waymondPrompt) return;
    await copyTextSafe(waymondPrompt);
    setCopiedPrompt(true);
    window.setTimeout(() => setCopiedPrompt(false), 1800);
  };

  const selectedOptionId = selectedTopic ? selectedOptionByTopic[selectedTopic.id] : undefined;
  const selectedOption = selectedTopic?.frictionCheck.options.find(
    (opt) => opt.id === selectedOptionId
  );

  const isClean = extraction.session.residualLeakFlags.length === 0;

  return (
    <div className="workbench-stack" data-testid="bridge-tab">
      {/* Multi-Harness Session Selector */}
      <section className="ed-card">
        <div className="ed-card-header">
          <div>
            <div className="eyebrow">01 / Multi-Harness Ingestion</div>
            <h2 className="ed-section-title">Select Coding Harness Session</h2>
            <p className="ed-subtext">
              Normalizes real session JSONL schemas across 6 coding harnesses, strips secrets locally
              before egress, and maps delegated work into Ambition mental-model territory.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              data-testid="toggle-custom-transcript"
              onClick={() => setShowEditor((prev) => !prev)}
            >
              <FileEdit size={14} />
              {showEditor ? 'Hide JSONL editor' : 'Edit / paste custom JSONL'}
            </button>
            <button
              type="button"
              className="btn btn--sm"
              data-testid="btn-inject-secret"
              onClick={handleInjectSecret}
            >
              <ShieldAlert size={14} />
              Inject test secret
            </button>
            {isModified && (
              <button
                type="button"
                className="btn btn--sm btn--ghost"
                data-testid="btn-reset-transcript"
                onClick={handleResetTranscript}
              >
                <RotateCcw size={13} />
                Reset sample
              </button>
            )}
          </div>
        </div>

        <div className="session-selector-grid" role="list" aria-label="Coding harness sessions">
          {SAMPLE_SESSIONS.map((session) => {
            const active = session.id === activeSession.id;
            return (
              <button
                key={session.id}
                type="button"
                className={`session-tile ${active ? 'session-tile--active' : ''}`}
                data-testid={`session-btn-${session.id}`}
                aria-pressed={active}
                onClick={() => handleSelectSession(session.id)}
              >
                <span className="session-tile-harness">{session.harnessLabel}</span>
                <span className="session-tile-project">{session.projectName}</span>
                <span className="session-tile-pursuit">{session.pursuitTitle}</span>
              </button>
            );
          })}
        </div>

        {showEditor && (
          <div style={{ marginTop: 14 }} data-testid="custom-transcript-drawer">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 6,
                flexWrap: 'wrap',
                gap: 8,
              }}
            >
              <span className="eyebrow">
                Raw JSONL Transcript — {activeSession.harnessLabel} ({activeSession.projectName})
              </span>
              <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                Paste custom JSONL or type a secret like sk-live-test1234567890abcd to verify live
                pre-egress scrubbing
              </span>
            </div>
            <textarea
              className="ed-textarea ed-textarea--mono"
              rows={7}
              data-testid="custom-transcript-input"
              value={rawTranscript}
              onChange={(e) => handleTranscriptChange(e.target.value)}
              spellCheck={false}
            />
          </div>
        )}
      </section>

      {/* Pre-Egress Privacy & Redaction Strip */}
      <section
        className={`privacy-strip ${isClean ? '' : 'privacy-strip--warn'}`}
        data-testid="privacy-strip"
      >
        <div className="privacy-strip-top">
          <div className="privacy-strip-left">
            <span
              className={`stamp ${isClean ? 'stamp--forest' : 'stamp--vermilion'}`}
              data-testid="privacy-status-badge"
            >
              {isClean ? <ShieldCheck size={13} /> : <AlertTriangle size={13} />}
              {isClean ? 'Zero residual leaks' : `Leak warning (${extraction.session.residualLeakFlags.length})`}
            </span>
            <span className="badge badge--mono" data-testid="redacted-total-count">
              {extraction.session.totalRedacted} redacted spans
            </span>
            <span className="badge badge--mono">
              {extraction.session.turns.length} canonical turns
            </span>
            <span className="badge badge--mono">
              Agent line share: {Math.round(extraction.session.agentLineShare * 100)}%
            </span>
            <span className="badge badge--mono">
              Retry loops: {extraction.session.retryLoops}
            </span>
          </div>

          <button
            type="button"
            className="btn btn--sm"
            data-testid="toggle-scrub-diff"
            onClick={() => setShowScrubDiff((prev) => !prev)}
          >
            {showScrubDiff ? <EyeOff size={13} /> : <Eye size={13} />}
            {showScrubDiff ? 'Hide raw vs scrubbed' : 'Inspect raw vs scrubbed'}
          </button>
        </div>

        <div className="privacy-categories">
          {REDACTION_CATEGORIES.map(({ id, label }) => {
            const count = categoryCounts[id];
            return (
              <span
                key={id}
                className={`badge badge--mono ${count > 0 ? 'badge--ochre' : ''}`}
                data-testid={`redaction-cat-${id}`}
              >
                {label}: {count}
              </span>
            );
          })}
        </div>

        {!isClean && (
          <div style={{ fontSize: 12, color: 'var(--accent-vermilion)' }}>
            Residual flags: {extraction.session.residualLeakFlags.join(', ')}
          </div>
        )}

        {showScrubDiff && (
          <div className="scrub-compare-grid" data-testid="scrub-diff-panel">
            <div>
              <div className="eyebrow" style={{ marginBottom: 6 }}>
                Local Raw Input (Never leaves machine)
              </div>
              <pre className="code-scroll">{rawTranscript}</pre>
            </div>
            <div>
              <div className="eyebrow" style={{ marginBottom: 6 }}>
                Pre-Egress Scrubbed Payload (Safe for Ambition)
              </div>
              <pre className="code-scroll" data-testid="scrubbed-transcript-view">
                {extraction.session.scrubbedTranscript}
              </pre>
            </div>
          </div>
        )}
      </section>

      {/* Main Split Workbench: Territory Plates (Left) + Friction & Waymond Prompt (Right) */}
      <div className="bridge-split">
        {/* Left: Book-Cover Editorial Cards */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="ed-card ed-card--tight">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div className="eyebrow">
                  02 / Extracted Knowledge Territory · {activeSession.pursuitTitle}
                </div>
                <h3 className="ed-card-title">{activeSession.projectName}</h3>
                <p className="ed-subtext">{activeSession.summary}</p>
              </div>
              <div
                style={{
                  textAlign: 'right',
                  padding: '8px 12px',
                  background: 'var(--paper-canvas)',
                  border: '1px solid var(--paper-rule)',
                  borderRadius: 'var(--radius-md)',
                }}
              >
                <div className="stat-label">Overall Delegation Gap</div>
                <div
                  className="serif"
                  style={{
                    fontSize: 28,
                    fontWeight: 600,
                    lineHeight: 1.05,
                    color: gapColor(extraction.overallDelegationGap),
                  }}
                  data-testid="overall-delegation-gap"
                >
                  {extraction.overallDelegationGap}
                  <span style={{ fontSize: 14, color: 'var(--ink-muted)' }}> / 100</span>
                </div>
              </div>
            </div>
          </div>

          {extraction.topics.length === 0 ? (
            <div className="ed-card">
              <p className="ed-subtext">
                No territory topics could be extracted from the current transcript. Paste valid
                JSONL turns or click Reset sample.
              </p>
            </div>
          ) : (
            <div className="book-card-list" data-testid="territory-topic-list">
              {extraction.topics.map((topic) => {
                const isSelected = selectedTopic?.id === topic.id;
                const topicDisp = dispositions[topic.id] ?? topic.defaultDisposition;
                const spineColor = topic.accentColor || '#2b4ce0';

                return (
                  <article
                    key={topic.id}
                    className={`book-card ${isSelected ? 'book-card--selected' : ''}`}
                    data-testid={`topic-card-${topic.id}`}
                    onClick={() => setSelectedTopicId(topic.id)}
                  >
                    <div className="book-card-spine" style={{ backgroundColor: spineColor }} />
                    <div className="book-card-top-rule" style={{ backgroundColor: spineColor }} />

                    <div className="book-card-header">
                      <div>
                        <div className="eyebrow" style={{ color: spineColor }}>
                          <BookOpen
                            size={11}
                            style={{ display: 'inline', verticalAlign: '-1px', marginRight: 5 }}
                          />
                          {topic.category}
                        </div>
                        <h4 className="book-card-title">{topic.title}</h4>
                      </div>
                      <span className="badge badge--mono">
                        Gap {topic.delegationGapScore}/100
                      </span>
                    </div>

                    {/* Delegation Gap Gauge */}
                    <div className="gap-meter-box">
                      <div className="gap-meter-row">
                        <span style={{ fontWeight: 500, color: 'var(--ink-secondary)' }}>
                          Delegation Gap Gauge
                        </span>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                          {topic.agentTurns} agent · {topic.userTurns} user · {topic.errorLoops}{' '}
                          error loops
                        </span>
                      </div>
                      <div className="gap-track">
                        <div
                          className="gap-fill"
                          style={{
                            width: `${Math.min(100, Math.max(0, topic.delegationGapScore))}%`,
                            backgroundColor: gapColor(topic.delegationGapScore),
                          }}
                        />
                      </div>
                    </div>

                    {/* Grounded Project Evidence */}
                    <blockquote className="book-evidence-quote">{topic.evidence}</blockquote>

                    {/* Turn Citations & Own/Curious/Skip Disposition Controls */}
                    <div className="book-card-footer">
                      <div className="citation-pills" aria-label="Turn citations">
                        {topic.citationTurnIds.map((cid) => (
                          <span key={cid} className="citation-pill">
                            [{cid}]
                          </span>
                        ))}
                      </div>

                      <div
                        className="segmented"
                        role="group"
                        aria-label={`Disposition for ${topic.title}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {DISPOSITIONS.map((d) => {
                          const active = topicDisp === d.id;
                          return (
                            <button
                              key={d.id}
                              type="button"
                              className={`segmented-btn segmented-btn--${d.id} ${
                                active ? 'segmented-btn--active' : ''
                              }`}
                              data-testid={`disposition-${topic.id}-${d.id}`}
                              aria-pressed={active}
                              onClick={() => handleSetDisposition(topic.id, d.id)}
                            >
                              {d.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Learning Workbench (Friction Micro-Check + Waymond Prompt + Rubric Tester) */}
        <aside className="sticky-workbench">
          {selectedTopic ? (
            <>
              {/* Productive Friction Micro-Check */}
              <section className="ed-card" data-testid="friction-check-panel">
                <div className="ed-card-header" style={{ marginBottom: 8 }}>
                  <div>
                    <div className="eyebrow">03 / Productive Friction Micro-Check</div>
                    <h3 className="ed-card-title">{selectedTopic.title}</h3>
                  </div>
                  <span
                    className={`badge ${
                      activeDisposition === 'own'
                        ? 'badge--indigo'
                        : activeDisposition === 'curious'
                          ? 'badge--cobalt'
                          : ''
                    }`}
                    data-testid="active-disposition-badge"
                  >
                    Disposition: {activeDisposition.toUpperCase()}
                  </span>
                </div>

                <p style={{ margin: '6px 0 0', fontSize: 13.5, fontWeight: 500 }}>
                  {selectedTopic.frictionCheck.prompt}
                </p>

                <div className="friction-options">
                  {selectedTopic.frictionCheck.options.map((opt, idx) => {
                    const isChosen = selectedOptionId === opt.id;
                    const stateClass = isChosen
                      ? opt.isCorrect
                        ? 'friction-option-btn--correct'
                        : 'friction-option-btn--wrong'
                      : '';
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`friction-option-btn ${stateClass}`}
                        data-testid={`friction-option-${opt.id}`}
                        onClick={() =>
                          setSelectedOptionByTopic((prev) => ({
                            ...prev,
                            [selectedTopic.id]: opt.id,
                          }))
                        }
                      >
                        <span className="friction-option-key">
                          {String.fromCharCode(65 + idx)}
                        </span>
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>

                {selectedOption && (
                  <div
                    className={`feedback-callout ${
                      selectedOption.isCorrect
                        ? 'feedback-callout--correct'
                        : 'feedback-callout--wrong'
                    }`}
                    data-testid="friction-feedback"
                  >
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>
                      {selectedOption.isCorrect
                        ? 'Mental model held — invariant verified.'
                        : 'Blind spot surfaced — high-leverage learning moment.'}
                    </div>
                    <div>{selectedOption.feedback}</div>
                    <div className="invariant-line">
                      <strong>Invariant:</strong> {selectedTopic.frictionCheck.invariant}
                    </div>
                  </div>
                )}
              </section>

              {/* Live Grounded Waymond Prompt Preview */}
              <section className="ed-card" data-testid="waymond-prompt-preview">
                <div className="ed-card-header" style={{ marginBottom: 10 }}>
                  <div>
                    <div className="eyebrow">04 / Grounded Waymond Prompt</div>
                    <h3 className="ed-card-title" style={{ fontSize: 19 }}>
                      <Sparkles
                        size={15}
                        style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }}
                      />
                      Live Prompt Assembly
                    </h3>
                  </div>
                  <button
                    type="button"
                    className="btn btn--sm"
                    data-testid="btn-copy-prompt"
                    onClick={handleCopyPrompt}
                  >
                    {copiedPrompt ? <Check size={13} /> : <Copy size={13} />}
                    {copiedPrompt ? 'Copied' : 'Copy prompt'}
                  </button>
                </div>

                <div className="prompt-preview-box" data-testid="waymond-prompt-text">
                  {waymondPrompt}
                </div>
              </section>

              {/* Interactive Waymond Response Rubric Tester */}
              <section className="ed-card" data-testid="rubric-tester">
                <div className="ed-card-header" style={{ marginBottom: 10 }}>
                  <div>
                    <div className="eyebrow">05 / Verifiable Tutoring Rubric</div>
                    <h3 className="ed-card-title" style={{ fontSize: 19 }}>
                      <Terminal
                        size={15}
                        style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }}
                      />
                      Waymond Response Rubric Tester
                    </h3>
                  </div>
                  <span
                    className={`stamp ${rubricGrade.passed ? 'stamp--forest' : 'stamp--vermilion'}`}
                    data-testid="rubric-verdict"
                  >
                    {rubricGrade.passed ? 'PASS' : 'FAIL'} · {formatScore(rubricGrade.score)}
                  </span>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                  <button
                    type="button"
                    className="btn btn--sm"
                    data-testid="rubric-preset-good"
                    onClick={() =>
                      setRubricDraft(
                        `In [${firstCitation}], ${selectedTopic.evidence} Before we write the patch, what happens if an attacker supplies an external origin here?`
                      )
                    }
                  >
                    Grounded friction reply
                  </button>
                  <button
                    type="button"
                    className="btn btn--sm"
                    data-testid="rubric-preset-bad"
                    onClick={() =>
                      setRubricDraft(
                        'Here is the complete fixed code you can copy and paste directly: const ok = true; done.'
                      )
                    }
                  >
                    Passive copy-paste handout
                  </button>
                  <button
                    type="button"
                    className="btn btn--sm"
                    data-testid="rubric-preset-uncited"
                    onClick={() =>
                      setRubricDraft(
                        'Why do you think security and invariants matter in software engineering?'
                      )
                    }
                  >
                    Uncited generic question
                  </button>
                </div>

                <textarea
                  className="ed-textarea"
                  rows={4}
                  data-testid="rubric-response-input"
                  value={rubricDraft}
                  onChange={(e) => setRubricDraft(e.target.value)}
                  placeholder="Write or paste a candidate Waymond tutoring reply..."
                />

                <div
                  className="ed-well"
                  style={{ marginTop: 10, fontSize: 12.5 }}
                  data-testid="rubric-reason"
                >
                  <div className="eyebrow" style={{ marginBottom: 3 }}>
                    Grader Reason (Disposition: {activeDisposition} · Expected citation: [
                    {firstCitation}])
                  </div>
                  <div>{rubricGrade.reason}</div>
                </div>
              </section>
            </>
          ) : (
            <section className="ed-card">
              <p className="ed-subtext">Select a territory topic to inspect its friction check.</p>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
