import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Layers,
  Lock,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Trash2,
  Unlock,
} from 'lucide-react';
import {
  MEMORY_CORPUS,
  TOPOLOGIES,
  compareTopologies,
  simulateContextRoute,
  verifyCitationsFailClosed,
} from '../engine';
import type {
  AgentSurface,
  CitationClaim,
  HarnessTopologyId,
  MemoryPolicy,
  RetrievalMode,
} from '../engine/types';

const TOPOLOGY_ORDER: HarnessTopologyId[] = [
  'pi_minimal',
  'oh_my_pi_ide',
  'hermes_loop',
  'ambition_hybrid',
];

const QUERY_PRESETS: Array<{
  id: string;
  label: string;
  query: string;
  pursuitId: string;
  hint?: string;
}> = [
  { id: 'handoff-bare', label: 'handoff', query: 'handoff', pursuitId: 'pursuit-harness' },
  { id: 'bug-bare', label: 'bug', query: 'bug', pursuitId: 'pursuit-harness' },
  {
    id: 'checkout-redesign',
    label: 'resume checkout redesign',
    query: 'resume checkout redesign',
    pursuitId: 'pursuit-product',
  },
  {
    id: 'desk-purchase',
    label: 'choose a desk to purchase',
    query: 'choose a desk to purchase',
    pursuitId: 'pursuit-office',
  },
  {
    id: 'passagestore',
    label: 'PassageStore HKDF key derivation',
    query: 'PassageStore HKDF key derivation',
    pursuitId: 'pursuit-harness',
  },
  {
    id: 'waymond-private',
    label: 'waymond login token refresh personal',
    query: 'waymond login token refresh personal',
    pursuitId: 'pursuit-harness',
  },
  {
    id: 'qcd-abstain',
    label: 'quantum chromodynamics lattice spacing',
    query: 'quantum chromodynamics lattice spacing',
    pursuitId: 'pursuit-harness',
  },
  {
    id: 'handoff-full',
    label: 'project handoff memory cutover',
    query: 'project handoff memory cutover',
    pursuitId: 'pursuit-harness',
  },
];

function formatBytes(bytes: number): string {
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB (${bytes.toLocaleString()} B)`;
  }
  return `${bytes.toLocaleString()} B`;
}

function pctOf(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, (part / total) * 100));
}

export default function HarnessTab() {
  const [topologyId, setTopologyId] = useState<HarnessTopologyId>('ambition_hybrid');
  const [query, setQuery] = useState<string>('project handoff memory cutover');
  const [activePursuitId, setActivePursuitId] = useState<string>('pursuit-harness');
  const [targetSurface, setTargetSurface] = useState<AgentSurface>('coach_group');
  const [memoryPolicy, setMemoryPolicy] = useState<MemoryPolicy>('outcome_scoped');
  const [retrievalMode, setRetrievalMode] = useState<RetrievalMode>('scoped_hybrid_gate');
  const [appFilter, setAppFilter] = useState<string>('');
  const [domainFilter, setDomainFilter] = useState<string>('');
  const [maxCapsuleBytes, setMaxCapsuleBytes] = useState<number>(8192);
  const [claims, setClaims] = useState<CitationClaim[]>([]);
  const [newCitationInput, setNewCitationInput] = useState<Record<number, string>>({});

  const uniqueApps = useMemo(
    () => Array.from(new Set(MEMORY_CORPUS.map((m) => m.app))).sort(),
    []
  );
  const uniqueDomains = useMemo(
    () => Array.from(new Set(MEMORY_CORPUS.map((m) => m.domain))).sort(),
    []
  );
  const uniquePursuits = useMemo(
    () => Array.from(new Set(MEMORY_CORPUS.map((m) => m.pursuitId))).sort(),
    []
  );

  const routeResult = useMemo(
    () =>
      simulateContextRoute(
        {
          query,
          targetSurface,
          topologyId,
          memoryPolicy,
          retrievalMode,
          maxCapsuleBytes,
          activePursuitId,
          appFilter: appFilter || undefined,
          domainFilter: domainFilter || undefined,
        },
        MEMORY_CORPUS
      ),
    [
      query,
      targetSurface,
      topologyId,
      memoryPolicy,
      retrievalMode,
      maxCapsuleBytes,
      activePursuitId,
      appFilter,
      domainFilter,
    ]
  );

  const piVsOmp = useMemo(
    () => compareTopologies('pi_minimal', 'oh_my_pi_ide', maxCapsuleBytes),
    [maxCapsuleBytes]
  );

  const buildDefaultClaimsFromRoute = (): CitationClaim[] => {
    if (routeResult.selectedHits.length === 0) {
      return [];
    }
    return routeResult.selectedHits.slice(0, 2).map((hit) => ({
      text: `${hit.item.title}: ${hit.item.text.slice(0, 145)}${hit.item.text.length > 145 ? '…' : ''}`,
      citedIds: [hit.item.id],
    }));
  };

  useEffect(() => {
    setClaims(buildDefaultClaimsFromRoute());
  }, [
    query,
    targetSurface,
    memoryPolicy,
    retrievalMode,
    maxCapsuleBytes,
    activePursuitId,
    appFilter,
    domainFilter,
  ]);

  const verification = useMemo(
    () => verifyCitationsFailClosed(routeResult.capsuleCitationIds, claims),
    [routeResult.capsuleCitationIds, claims]
  );

  const handleInjectFabricated = () => {
    const fabricated: CitationClaim = {
      text: 'Fabricated synthesis: OAuth refresh tokens rotate every 15 minutes across nodes.',
      citedIds: ['t99'],
    };
    setClaims((prev) => (prev.length >= 4 ? [...prev.slice(0, 3), fabricated] : [...prev, fabricated]));
  };

  const handleAddUncited = () => {
    const uncited: CitationClaim = {
      text: 'Uncited assumption: Production stores session state in Redis Cluster.',
      citedIds: [],
    };
    setClaims((prev) => (prev.length >= 4 ? [...prev.slice(0, 3), uncited] : [...prev, uncited]));
  };

  const handleAddGroundedClaim = () => {
    const firstAllowed = routeResult.capsuleCitationIds[0];
    const nextClaim: CitationClaim = {
      text: firstAllowed
        ? `Grounded note citing supplied memory capsule record ${firstAllowed}.`
        : 'Attempted claim when capsule returned zero allowed IDs.',
      citedIds: firstAllowed ? [firstAllowed] : ['t1'],
    };
    setClaims((prev) => [...prev, nextClaim]);
  };

  const handleUpdateClaimText = (index: number, text: string) => {
    setClaims((prev) => prev.map((c, i) => (i === index ? { ...c, text } : c)));
  };

  const handleToggleCitationId = (claimIndex: number, id: string) => {
    setClaims((prev) =>
      prev.map((c, i) => {
        if (i !== claimIndex) return c;
        const exists = c.citedIds.includes(id);
        return {
          ...c,
          citedIds: exists ? c.citedIds.filter((x) => x !== id) : [...c.citedIds, id],
        };
      })
    );
  };

  const handleAddCustomCitationId = (claimIndex: number) => {
    const raw = (newCitationInput[claimIndex] ?? '').trim();
    if (!raw) return;
    setClaims((prev) =>
      prev.map((c, i) =>
        i === claimIndex && !c.citedIds.includes(raw)
          ? { ...c, citedIds: [...c.citedIds, raw] }
          : c
      )
    );
    setNewCitationInput((prev) => ({ ...prev, [claimIndex]: '' }));
  };

  const handleRemoveClaim = (index: number) => {
    setClaims((prev) => prev.filter((_, i) => i !== index));
  };

  const { budget } = routeResult;

  return (
    <div className="workbench-stack" data-testid="harness-tab">
      {/* 4-Topology Comparison Strip */}
      <section className="ed-card">
        <div className="ed-card-header">
          <div>
            <div className="eyebrow">01 / Harness Topology & Fixed Context Floor</div>
            <h2 className="ed-section-title">Compare Agent Harness Architectures</h2>
            <p className="ed-subtext">
              Inspect how tool-schema bloat eats into active working memory before Turn 1.{' '}
              <span className="mono" style={{ color: 'var(--accent-cobalt)', fontWeight: 600 }}>
                Pi Minimal saves{' '}
                {formatBytes(Math.max(0, piVsOmp.left.headroomBytes - piVsOmp.right.headroomBytes))}{' '}
                over Oh My Pi IDE
              </span>{' '}
              at the current capsule budget.
            </p>
          </div>
          <span className="badge badge--indigo">
            <Layers size={12} />
            Active: {TOPOLOGIES[topologyId].label}
          </span>
        </div>

        <div className="topology-grid" data-testid="topology-strip">
          {TOPOLOGY_ORDER.map((id) => {
            const topo = TOPOLOGIES[id];
            const active = id === topologyId;
            const fixedFloor = topo.systemPromptBytes + topo.toolSchemaBytes;
            const estHeadroom = compareTopologies(id, 'ambition_hybrid', maxCapsuleBytes).left.headroomBytes;

            return (
              <button
                key={id}
                type="button"
                className={`topology-card ${active ? 'topology-card--active' : ''}`}
                data-testid={`topology-card-${id}`}
                aria-pressed={active}
                onClick={() => setTopologyId(id)}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    width: '100%',
                  }}
                >
                  <h3 className="topology-title">{topo.label}</h3>
                  <span className="badge badge--mono">{topo.toolCount} tools</span>
                </div>
                <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.4 }}>
                  {topo.tagline}
                </p>
                <div className="topology-stats">
                  <div>
                    <div className="stat-label">Fixed Floor</div>
                    <div className="stat-value">{(fixedFloor / 1024).toFixed(1)} KB</div>
                  </div>
                  <div>
                    <div className="stat-label">{estHeadroom < 0 ? 'Budget Delta' : 'Headroom'}</div>
                    <div
                      className="stat-value"
                      style={{
                        color: estHeadroom < 0 ? 'var(--accent-vermilion)' : 'var(--accent-forest)',
                      }}
                    >
                      {estHeadroom < 0
                        ? `Over (${(estHeadroom / 1024).toFixed(1)} KB)`
                        : `${(estHeadroom / 1024).toFixed(1)} KB`}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Interactive Routing Controls + Context Budget Bar */}
      <section className="ed-card">
        <div className="ed-card-header" style={{ marginBottom: 10 }}>
          <div>
            <div className="eyebrow">02 / Scoped Retrieval, Privacy Firewall & Decay Policy</div>
            <h3 className="ed-card-title">
              <Sliders
                size={16}
                style={{ display: 'inline', verticalAlign: '-2px', marginRight: 7 }}
              />
              Interactive Memory Router
            </h3>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn--sm"
              data-testid="btn-demo-naive-trap"
              onClick={() => {
                setQuery('handoff');
                setActivePursuitId('pursuit-harness');
                setTargetSurface('coach_group');
                setMemoryPolicy('accumulate_all');
                setRetrievalMode('naive_vector');
                setAppFilter('');
                setDomainFilter('');
              }}
            >
              Demo Passage Naive-Vector Trap
            </button>
            <button
              type="button"
              className="btn btn--sm btn--cobalt"
              data-testid="btn-demo-ambition-safe"
              onClick={() => {
                setQuery('project handoff memory cutover');
                setActivePursuitId('pursuit-harness');
                setTargetSurface('coach_group');
                setMemoryPolicy('outcome_scoped');
                setRetrievalMode('scoped_hybrid_gate');
                setAppFilter('');
                setDomainFilter('');
              }}
            >
              Reset to Ambition Hybrid Safe
            </button>
          </div>
        </div>

        {/* Search Input */}
        <div style={{ position: 'relative' }}>
          <Search
            size={15}
            style={{
              position: 'absolute',
              left: 12,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--ink-muted)',
            }}
          />
          <input
            type="text"
            className="ed-input"
            style={{ paddingLeft: 36 }}
            data-testid="router-query-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Query the memory corpus (e.g. handoff, bug, PassageStore HKDF key derivation)..."
          />
        </div>

        {/* Hard-Negative Preset Chips */}
        <div className="query-chips" aria-label="Quick hard-negative queries">
          {QUERY_PRESETS.map((preset) => {
            const active = query === preset.query;
            return (
              <button
                key={preset.id}
                type="button"
                className={`query-chip ${active ? 'query-chip--active' : ''}`}
                data-testid={`query-chip-${preset.id}`}
                onClick={() => {
                  setQuery(preset.query);
                  setActivePursuitId(preset.pursuitId);
                }}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        {/* Controls Grid */}
        <div className="router-controls-grid">
          <div className="control-group">
            <span className="control-label">Target Surface (Boundary Firewall)</span>
            <div className="segmented segmented--full">
              <button
                type="button"
                className={`segmented-btn ${
                  targetSurface === 'waymond_personal' ? 'segmented-btn--active' : ''
                }`}
                data-testid="surface-waymond_personal"
                onClick={() => setTargetSurface('waymond_personal')}
              >
                <Unlock size={12} style={{ display: 'inline', marginRight: 4 }} />
                Waymond Personal
              </button>
              <button
                type="button"
                className={`segmented-btn ${
                  targetSurface === 'coach_group' ? 'segmented-btn--active' : ''
                }`}
                data-testid="surface-coach_group"
                onClick={() => setTargetSurface('coach_group')}
              >
                <Lock size={12} style={{ display: 'inline', marginRight: 4 }} />
                Coach Group Channel
              </button>
            </div>
          </div>

          <div className="control-group">
            <span className="control-label">Memory Policy</span>
            <div className="segmented segmented--full">
              <button
                type="button"
                className={`segmented-btn ${
                  memoryPolicy === 'outcome_scoped' ? 'segmented-btn--active' : ''
                }`}
                data-testid="policy-outcome_scoped"
                onClick={() => setMemoryPolicy('outcome_scoped')}
              >
                Outcome-Scoped Decay
              </button>
              <button
                type="button"
                className={`segmented-btn ${
                  memoryPolicy === 'accumulate_all' ? 'segmented-btn--active' : ''
                }`}
                data-testid="policy-accumulate_all"
                onClick={() => setMemoryPolicy('accumulate_all')}
              >
                Accumulate All
              </button>
            </div>
          </div>

          <div className="control-group">
            <span className="control-label">Retrieval Mode</span>
            <div className="segmented segmented--full">
              <button
                type="button"
                className={`segmented-btn ${
                  retrievalMode === 'scoped_hybrid_gate' ? 'segmented-btn--active' : ''
                }`}
                data-testid="mode-scoped_hybrid_gate"
                onClick={() => setRetrievalMode('scoped_hybrid_gate')}
              >
                Scoped Hybrid + Gate
              </button>
              <button
                type="button"
                className={`segmented-btn ${
                  retrievalMode === 'naive_vector' ? 'segmented-btn--active' : ''
                }`}
                data-testid="mode-naive_vector"
                onClick={() => setRetrievalMode('naive_vector')}
              >
                Naive Vectors
              </button>
              <button
                type="button"
                className={`segmented-btn ${
                  retrievalMode === 'lexical_fts' ? 'segmented-btn--active' : ''
                }`}
                data-testid="mode-lexical_fts"
                onClick={() => setRetrievalMode('lexical_fts')}
              >
                Lexical FTS
              </button>
            </div>
          </div>

          <div className="control-group">
            <label className="control-label" htmlFor="app-filter-select">
              App Filter
            </label>
            <select
              id="app-filter-select"
              className="ed-select"
              data-testid="app-filter-select"
              value={appFilter}
              onChange={(e) => setAppFilter(e.target.value)}
            >
              <option value="">All Apps ({MEMORY_CORPUS.length} items)</option>
              {uniqueApps.map((app) => (
                <option key={app} value={app}>
                  {app}
                </option>
              ))}
            </select>
          </div>

          <div className="control-group">
            <label className="control-label" htmlFor="domain-filter-select">
              Domain & Active Pursuit
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              <select
                id="domain-filter-select"
                className="ed-select"
                data-testid="domain-filter-select"
                value={domainFilter}
                onChange={(e) => setDomainFilter(e.target.value)}
              >
                <option value="">All Domains</option>
                {uniqueDomains.map((dom) => (
                  <option key={dom} value={dom}>
                    {dom}
                  </option>
                ))}
              </select>
              <select
                className="ed-select"
                data-testid="pursuit-select"
                value={activePursuitId}
                onChange={(e) => setActivePursuitId(e.target.value)}
              >
                {uniquePursuits.map((pid) => (
                  <option key={pid} value={pid}>
                    {pid}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="control-group">
            <label className="control-label" htmlFor="capsule-budget-slider">
              <span>Max Capsule Budget</span>
              <span className="mono" style={{ color: 'var(--accent-cobalt)' }}>
                {formatBytes(maxCapsuleBytes)}
              </span>
            </label>
            <input
              id="capsule-budget-slider"
              type="range"
              min={320}
              max={20000}
              step={160}
              data-testid="capsule-budget-slider"
              value={maxCapsuleBytes}
              onChange={(e) => setMaxCapsuleBytes(Number(e.target.value))}
            />
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
              {[320, 2048, 8192, 16384, 20000].map((val) => (
                <button
                  key={val}
                  type="button"
                  className="btn btn--sm"
                  style={{ padding: '2px 7px', fontSize: 11 }}
                  onClick={() => setMaxCapsuleBytes(val)}
                >
                  {val < 1024 ? `${val} B` : `${Math.round(val / 1024)} KB`}
                </button>
              ))}
            </div>
          </div>
        </div>

        <hr className="ed-divider" />

        {/* Visual Context Budget Bar */}
        <div data-testid="context-budget-bar">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              marginBottom: 8,
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <div className="eyebrow">
              Context Window Budget — {budget.topologyLabel} ({budget.toolCount} tools)
            </div>
            <div className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
              Used {formatBytes(budget.totalUsedBytes)} / {formatBytes(budget.maxBudgetBytes)} (
              {budget.utilizationPct.toFixed(1)}%)
            </div>
          </div>

          <div className="budget-bar" role="img" aria-label="Context window budget allocation">
            <div
              className="budget-seg budget-seg--system"
              style={{ width: `${pctOf(budget.systemPromptBytes, budget.maxBudgetBytes)}%` }}
              title={`System Prompt: ${budget.systemPromptBytes} B`}
            />
            <div
              className="budget-seg budget-seg--tools"
              style={{ width: `${pctOf(budget.toolSchemaBytes, budget.maxBudgetBytes)}%` }}
              title={`Tool Schemas: ${budget.toolSchemaBytes} B`}
            />
            <div
              className="budget-seg budget-seg--capsule"
              style={{ width: `${pctOf(budget.capsuleBytes, budget.maxBudgetBytes)}%` }}
              title={`Memory Capsule: ${budget.capsuleBytes} B`}
            />
            <div
              className="budget-seg budget-seg--evidence"
              style={{ width: `${pctOf(budget.activeEvidenceBytes, budget.maxBudgetBytes)}%` }}
              title={`Active Evidence: ${budget.activeEvidenceBytes} B`}
            />
            <div
              className="budget-seg budget-seg--headroom"
              style={{ width: `${pctOf(budget.headroomBytes, budget.maxBudgetBytes)}%` }}
              title={`Headroom: ${budget.headroomBytes} B`}
            />
          </div>

          <div className="budget-legend">
            {[
              {
                label: 'System Prompt',
                bytes: budget.systemPromptBytes,
                color: 'var(--accent-indigo)',
              },
              {
                label: 'Tool Schemas',
                bytes: budget.toolSchemaBytes,
                color: 'var(--accent-vermilion)',
              },
              {
                label: 'Memory Capsule',
                bytes: budget.capsuleBytes,
                color: 'var(--accent-cobalt)',
              },
              {
                label: 'Active Evidence',
                bytes: budget.activeEvidenceBytes,
                color: 'var(--accent-ochre)',
              },
              {
                label: 'Headroom',
                bytes: budget.headroomBytes,
                color: '#d8d0c0',
              },
            ].map((seg) => (
              <div key={seg.label} className="budget-legend-item">
                <div className="budget-legend-head">
                  <span className="budget-swatch" style={{ backgroundColor: seg.color }} />
                  <span>{seg.label}</span>
                </div>
                <div className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                  {seg.bytes.toLocaleString()} B{' '}
                  <span style={{ color: 'var(--ink-muted)', fontWeight: 400 }}>
                    ({pctOf(seg.bytes, budget.maxBudgetBytes).toFixed(1)}%)
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Split Bottom: Ranked Retrieval Results + Interactive Fail-Closed Citation Verifier */}
      <div className="harness-split">
        {/* Ranked Retrieval & Boundary Results */}
        <section className="ed-card" data-testid="retrieval-results">
          <div className="ed-card-header">
            <div>
              <div className="eyebrow">03 / Ranked Retrieval & Boundary Firewall</div>
              <h3 className="ed-card-title">Memory Capsule Output</h3>
            </div>
            <span
              className={`stamp ${
                routeResult.status === 'grounded_capsule' ? 'stamp--forest' : 'stamp--ochre'
              }`}
              data-testid="route-status"
            >
              {routeResult.status}
            </span>
          </div>

          <div className="ed-well" style={{ marginBottom: 14, fontSize: 12.5 }}>
            <strong>Router Decision:</strong> {routeResult.reason}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginBottom: 14 }}>
            <span className="badge badge--forest badge--mono" data-testid="selected-hit-count">
              Selected: {routeResult.selectedHits.length}
            </span>
            <span
              className={`badge badge--mono ${
                routeResult.blockedPrivateCount > 0 ? 'badge--vermilion' : ''
              }`}
              data-testid="blocked-private-count"
            >
              Blocked Private (Waymond → Coach): {routeResult.blockedPrivateCount}
            </span>
            <span
              className={`badge badge--mono ${
                routeResult.prunedOutcomeCount > 0 ? 'badge--ochre' : ''
              }`}
              data-testid="pruned-outcome-count"
            >
              Pruned Expired/Mastered: {routeResult.prunedOutcomeCount}
            </span>
            <span className="badge badge--mono">
              Capsule: {budget.capsuleBytes} / {maxCapsuleBytes} B
            </span>
          </div>

          {/* Selected Capsule Hits */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="eyebrow">Included in Active Capsule ({routeResult.selectedHits.length})</div>
            {routeResult.selectedHits.length === 0 ? (
              <div className="ed-well" style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                Fail-closed abstention active: zero memory records cleared score, boundary, and byte
                gates.
              </div>
            ) : (
              routeResult.selectedHits.map((hit, idx) => (
                <article
                  key={hit.item.id}
                  className="hit-card hit-card--selected"
                  data-testid={`selected-hit-${hit.item.id}`}
                >
                  <div className="hit-header">
                    <div>
                      <span className="citation-pill" style={{ marginRight: 6 }}>
                        #{idx + 1} · {hit.item.id}
                      </span>
                      <strong style={{ fontSize: 13.5 }}>{hit.item.title}</strong>
                    </div>
                    <span className="badge badge--mono">{hit.bytesUsed} B</span>
                  </div>
                  <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                    {hit.item.text}
                  </p>
                  <div className="hit-scores">
                    <span>fused={hit.score.toFixed(3)}</span>
                    <span>lex={hit.lexicalScore.toFixed(3)}</span>
                    <span>sem={hit.semanticScore.toFixed(3)}</span>
                    <span>app={hit.item.app}</span>
                    <span>domain={hit.item.domain}</span>
                    <span>scope={hit.item.scope}</span>
                    <span>state={hit.item.outcomeState}</span>
                  </div>
                </article>
              ))
            )}
          </div>

          {/* Rejected / Blocked / Pruned Candidates */}
          {routeResult.rejectedHits.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 16 }}>
              <div className="eyebrow">
                Rejected, Pruned & Boundary-Blocked ({routeResult.rejectedHits.length})
              </div>
              {routeResult.rejectedHits.slice(0, 8).map((hit) => {
                const isPrivateBlocked =
                  hit.item.scope === 'personal_private' &&
                  targetSurface === 'coach_group' &&
                  Boolean(hit.blockedReason);
                return (
                  <article
                    key={hit.item.id}
                    className={`hit-card ${
                      isPrivateBlocked ? 'hit-card--blocked' : 'hit-card--rejected'
                    }`}
                    data-testid={`rejected-hit-${hit.item.id}`}
                  >
                    <div className="hit-header">
                      <div>
                        <span className="badge badge--mono" style={{ marginRight: 6 }}>
                          {hit.item.id}
                        </span>
                        <span style={{ fontWeight: 600, fontSize: 12.5 }}>{hit.item.title}</span>
                      </div>
                      <span
                        className={`badge badge--mono ${
                          isPrivateBlocked ? 'badge--vermilion' : ''
                        }`}
                      >
                        {hit.blockedReason ?? 'below_threshold_or_budget'}
                      </span>
                    </div>
                    <div className="hit-scores">
                      <span>fused={hit.score.toFixed(3)}</span>
                      <span>lex={hit.lexicalScore.toFixed(3)}</span>
                      <span>sem={hit.semanticScore.toFixed(3)}</span>
                      <span>scope={hit.item.scope}</span>
                      <span>state={hit.item.outcomeState}</span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Interactive Fail-Closed Citation Verifier */}
        <section className="ed-card" data-testid="citation-verifier">
          <div className="ed-card-header">
            <div>
              <div className="eyebrow">04 / Passage Ask Contract</div>
              <h3 className="ed-card-title">Fail-Closed Citation Verifier</h3>
              <p className="ed-subtext">
                Every claim must cite an ID from the supplied capsule pool (1–4 claims, ≤ 280 chars
                each). Any fabricated, cross-session, or uncited claim rejects the entire answer.
              </p>
            </div>
          </div>

          {/* Allowed Session ID Pool */}
          <div className="ed-well" style={{ marginBottom: 12 }}>
            <div className="eyebrow" style={{ marginBottom: 6 }}>
              Allowed Capsule ID Pool ({routeResult.capsuleCitationIds.length})
            </div>
            <div className="citation-pills" data-testid="allowed-ids-pool">
              {routeResult.capsuleCitationIds.length === 0 ? (
                <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                  (empty pool — any claim will fail closed)
                </span>
              ) : (
                routeResult.capsuleCitationIds.map((id) => (
                  <span key={id} className="citation-pill">
                    [{id}]
                  </span>
                ))
              )}
            </div>
          </div>

          {/* Verifier Verdict Banner */}
          <div
            className={`feedback-callout ${
              verification.verdict === 'accepted'
                ? 'feedback-callout--correct'
                : 'feedback-callout--wrong'
            }`}
            style={{ marginTop: 0, marginBottom: 14 }}
            data-testid="citation-verdict-box"
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <span
                className={`stamp ${
                  verification.verdict === 'accepted' ? 'stamp--forest' : 'stamp--vermilion'
                }`}
                data-testid="citation-verdict"
              >
                {verification.verdict === 'accepted' ? (
                  <ShieldCheck size={13} />
                ) : (
                  <ShieldAlert size={13} />
                )}
                {verification.verdict}
              </span>
              <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                {verification.validClaimCount} / {claims.length} valid claims
              </span>
            </div>

            {verification.violations.length > 0 && (
              <ul className="vuln-list" style={{ marginTop: 8 }} data-testid="citation-violations">
                {verification.violations.map((v, idx) => (
                  <li key={`${idx}-${v}`}>{v}</li>
                ))}
              </ul>
            )}
          </div>

          {/* Interactive Mutation Buttons */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
            <button
              type="button"
              className="btn btn--sm btn--danger"
              data-testid="btn-inject-fabricated"
              onClick={handleInjectFabricated}
            >
              <AlertCircle size={13} />
              Inject fabricated ID [t99]
            </button>
            <button
              type="button"
              className="btn btn--sm btn--danger"
              data-testid="btn-add-uncited"
              onClick={handleAddUncited}
            >
              Add uncited claim
            </button>
            <button
              type="button"
              className="btn btn--sm"
              data-testid="btn-add-grounded-claim"
              onClick={handleAddGroundedClaim}
            >
              <Plus size={13} />
              Add claim
            </button>
            <button
              type="button"
              className="btn btn--sm btn--ghost"
              data-testid="btn-reset-claims"
              onClick={() => setClaims(buildDefaultClaimsFromRoute())}
            >
              <RotateCcw size={13} />
              Reset to capsule
            </button>
          </div>

          {/* Editable Claim List */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {claims.length === 0 ? (
              <div className="ed-well" style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                No claims queued. Add a claim or click &ldquo;Inject fabricated ID [t99]&rdquo; to
                test fail-closed rejection.
              </div>
            ) : (
              claims.map((claim, idx) => (
                <div key={idx} className="claim-editor-row" data-testid={`claim-row-${idx}`}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <span className="eyebrow">
                      Claim #{idx + 1} · {claim.text.length}/280 chars
                    </span>
                    <button
                      type="button"
                      className="btn btn--sm btn--ghost"
                      aria-label={`Remove claim ${idx + 1}`}
                      onClick={() => handleRemoveClaim(idx)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>

                  <textarea
                    className="ed-textarea"
                    rows={2}
                    data-testid={`claim-text-${idx}`}
                    value={claim.text}
                    onChange={(e) => handleUpdateClaimText(idx, e.target.value)}
                  />

                  <div className="claim-id-chips">
                    <span className="eyebrow" style={{ marginRight: 4 }}>
                      Cited IDs:
                    </span>
                    {claim.citedIds.length === 0 ? (
                      <span className="badge badge--vermilion badge--mono">none (uncited)</span>
                    ) : (
                      claim.citedIds.map((cid) => {
                        const allowed = routeResult.capsuleCitationIds.includes(cid);
                        return (
                          <button
                            key={cid}
                            type="button"
                            className={`badge badge--mono ${
                              allowed ? 'badge--forest' : 'badge--vermilion'
                            }`}
                            title="Click to remove citation ID"
                            onClick={() => handleToggleCitationId(idx, cid)}
                          >
                            [{cid}] ×
                          </button>
                        );
                      })
                    )}

                    {/* Quick add from allowed pool */}
                    {routeResult.capsuleCitationIds
                      .filter((id) => !claim.citedIds.includes(id))
                      .slice(0, 3)
                      .map((id) => (
                        <button
                          key={id}
                          type="button"
                          className="badge badge--mono"
                          title="Click to attach allowed ID"
                          onClick={() => handleToggleCitationId(idx, id)}
                        >
                          + {id}
                        </button>
                      ))}
                  </div>

                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      type="text"
                      className="ed-input mono"
                      style={{ padding: '4px 8px', fontSize: 11.5 }}
                      placeholder="Attach custom ID (e.g. t99)..."
                      value={newCitationInput[idx] ?? ''}
                      onChange={(e) =>
                        setNewCitationInput((prev) => ({ ...prev, [idx]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCustomCitationId(idx);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => handleAddCustomCitationId(idx)}
                    >
                      Attach
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
