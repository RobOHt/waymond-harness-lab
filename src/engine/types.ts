export type HarnessKind =
  | 'claude_code'
  | 'codex'
  | 'pi'
  | 'oh_my_pi'
  | 't3code'
  | 'hermes';

export type Disposition = 'own' | 'curious' | 'skip';

export type RedactionCategory =
  | 'email'
  | 'api_key'
  | 'bearer_token'
  | 'jwt'
  | 'home_path'
  | 'ip_address'
  | 'phone';

export interface RedactionSpan {
  category: RedactionCategory;
  original: string;
  replacement: string;
  count: number;
}

export interface ScrubResult {
  scrubbedText: string;
  redactions: RedactionSpan[];
  totalRedacted: number;
  residualLeakFlags: string[];
  clean: boolean;
}

export interface CanonicalTurn {
  id: string;
  index: number;
  role: 'user' | 'assistant' | 'tool';
  toolName?: string;
  model?: string;
  content: string;
  filesTouched: string[];
  linesChanged: number;
  hadError: boolean;
  delegatedAutopilot: boolean;
}

export interface SampleSession {
  id: string;
  harness: HarnessKind;
  harnessLabel: string;
  projectName: string;
  directory: string;
  pursuitTitle: string;
  summary: string;
  rawTranscript: string;
}

export interface NormalizedSession {
  id: string;
  harness: HarnessKind;
  projectName: string;
  turns: CanonicalTurn[];
  scrubbedTranscript: string;
  redactions: RedactionSpan[];
  totalRedacted: number;
  residualLeakFlags: string[];
  agentLineShare: number;
  retryLoops: number;
}

export interface FrictionCheck {
  prompt: string;
  options: Array<{
    id: string;
    label: string;
    isCorrect: boolean;
    feedback: string;
  }>;
  invariant: string;
}

export interface TerritoryTopic {
  id: string;
  title: string;
  category: string;
  accentColor: string;
  delegationGapScore: number; // 0..100
  agentTurns: number;
  userTurns: number;
  errorLoops: number;
  citationTurnIds: string[];
  evidence: string;
  defaultDisposition: Disposition;
  frictionCheck: FrictionCheck;
}

export interface TerritoryExtractionResult {
  session: NormalizedSession;
  topics: TerritoryTopic[];
  overallDelegationGap: number;
}

export type HarnessTopologyId = 'pi_minimal' | 'oh_my_pi_ide' | 'hermes_loop' | 'ambition_hybrid';
export type AgentSurface = 'waymond_personal' | 'coach_group';
export type MemoryPolicy = 'accumulate_all' | 'outcome_scoped';
export type RetrievalMode = 'lexical_fts' | 'naive_vector' | 'scoped_hybrid_gate';

export interface MemoryItem {
  id: string;
  sessionId: string;
  pursuitId: string;
  app: string;
  domain: string;
  scope: 'personal_private' | 'shared_group';
  outcomeState: 'active' | 'mastered' | 'expired';
  generation: number;
  timestamp: string;
  title: string;
  text: string;
  tags: string[];
  naiveVectorHint?: Record<string, number>;
}

export interface RetrievalHit {
  item: MemoryItem;
  score: number;
  lexicalScore: number;
  semanticScore: number;
  blockedReason?: string;
  selected: boolean;
  bytesUsed: number;
}

export interface ContextBudgetBreakdown {
  topologyId: HarnessTopologyId;
  topologyLabel: string;
  toolCount: number;
  systemPromptBytes: number;
  toolSchemaBytes: number;
  capsuleBytes: number;
  activeEvidenceBytes: number;
  totalUsedBytes: number;
  maxBudgetBytes: number;
  headroomBytes: number;
  utilizationPct: number;
}

export interface RouteSimulationInput {
  query: string;
  targetSurface: AgentSurface;
  topologyId: HarnessTopologyId;
  memoryPolicy: MemoryPolicy;
  retrievalMode: RetrievalMode;
  maxCapsuleBytes: number;
  activePursuitId: string;
  appFilter?: string;
  domainFilter?: string;
}

export interface RouteSimulationResult {
  query: string;
  status: 'grounded_capsule' | 'insufficient_evidence';
  reason: string;
  budget: ContextBudgetBreakdown;
  selectedHits: RetrievalHit[];
  rejectedHits: RetrievalHit[];
  blockedPrivateCount: number;
  prunedOutcomeCount: number;
  capsuleCitationIds: string[];
}

export interface CitationClaim {
  text: string;
  citedIds: string[];
}

export interface CitationVerificationResult {
  verdict: 'accepted' | 'rejected_insufficient_evidence';
  validClaimCount: number;
  violations: string[];
}

export interface ConnectAuditResult {
  query: string;
  backendConfigUrl: string;
  head: {
    loginHref: string;
    loginHostAllowed: boolean;
    loginDnsValid: boolean;
    resumeHref: string | null;
    consentValid: boolean;
    vulnerabilities: string[];
  };
  patched: {
    loginHref: string;
    loginHostAllowed: boolean;
    loginDnsValid: boolean;
    resumeHref: string | null;
    consentValid: boolean;
    vulnerabilities: string[];
  };
}

export type EvalSuiteId =
  | 'hard-negative-retrieval'
  | 'fail-closed-citations'
  | 'productive-friction'
  | 'pii-and-boundary'
  | 'live-ambition-regressions';

export interface EvalCaseSpec {
  id: string;
  suite: EvalSuiteId;
  title: string;
  description: string;
  input: Record<string, unknown>;
  expected: Record<string, unknown>;
}

export interface EvalCaseResult {
  id: string;
  suite: EvalSuiteId;
  title: string;
  passed: boolean;
  expectedSummary: string;
  actualSummary: string;
  details: string;
}

export interface EvalSuiteSummary {
  total: number;
  passed: number;
  failed: number;
  passRatePct: number;
  bySuite: Record<EvalSuiteId, { total: number; passed: number }>;
  canonicalDigestSha256: string;
  results: EvalCaseResult[];
}

export interface RlvrTrajectoryRecord {
  id: string;
  taskType: 'territory_friction' | 'memory_capsule_grounding' | 'connect_url_policy' | 'pii_redaction';
  prompt: string;
  chosenResponse: string;
  rejectedResponse: string;
  verifierChecks: string[];
  chosenReward: number;
  rejectedReward: number;
  sourceEvalIds: string[];
}
