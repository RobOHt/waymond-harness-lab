import { scrubTranscriptPii } from './scrubber';
import type {
  CanonicalTurn,
  Disposition,
  FrictionCheck,
  HarnessKind,
  NormalizedSession,
  TerritoryExtractionResult,
  TerritoryTopic,
} from './types';

function roundHalfUp(value: number): number {
  return Math.floor(value + 0.5);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalizeRole(raw: unknown): 'user' | 'assistant' | 'tool' {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (s === 'user' || s === 'human') return 'user';
  if (s === 'tool' || s === 'tool_result' || s === 'function') return 'tool';
  return 'assistant';
}

const FILE_TOKEN_RE = /[A-Za-z0-9_./\\-]+\.(?:ts|tsx|js|jsx|py|swift|rs|go|md|json|html|css)\b/g;
const PLAIN_ERROR_RE =
  /\b(error|failed|exception|nxdomain|sqlite_busy|traceback|assertionerror|race condition)\b/i;

function extractPlainFiles(text: string): string[] {
  const matches = text.match(FILE_TOKEN_RE) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    const scrubbed = scrubTranscriptPii(m).scrubbedText;
    if (!seen.has(scrubbed)) {
      seen.add(scrubbed);
      out.push(scrubbed);
    }
  }
  return out;
}

export function normalizeSession(input: {
  id: string;
  harness: HarnessKind;
  projectName: string;
  rawTranscript: string;
}): NormalizedSession {
  const fullScrub = scrubTranscriptPii(input.rawTranscript);
  const rawLines = input.rawTranscript
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const turns: CanonicalTurn[] = rawLines.map((line, index) => {
    if (line.startsWith('{') && line.endsWith('}')) {
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const rawId =
            parsed.turn_id ?? parsed.id ?? parsed.thread_turn ?? parsed.step ?? `turn-${index + 1}`;
          const id = String(rawId).trim() || `turn-${index + 1}`;
          const role = normalizeRole(parsed.role ?? parsed.entry ?? parsed.type);
          const toolName =
            typeof parsed.tool === 'string'
              ? parsed.tool
              : typeof parsed.toolName === 'string'
                ? parsed.toolName
                : undefined;
          const model = typeof parsed.model === 'string' ? parsed.model : undefined;
          const rawContent =
            typeof parsed.content === 'string'
              ? parsed.content
              : typeof parsed.text === 'string'
                ? parsed.text
                : line;
          const content = scrubTranscriptPii(rawContent).scrubbedText;
          const rawFiles = Array.isArray(parsed.files)
            ? parsed.files
            : Array.isArray(parsed.filesTouched)
              ? parsed.filesTouched
              : [];
          const filesTouched = rawFiles
            .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
            .map((f) => scrubTranscriptPii(f).scrubbedText);
          const linesRaw =
            typeof parsed.lines_changed === 'number'
              ? parsed.lines_changed
              : typeof parsed.linesChanged === 'number'
                ? parsed.linesChanged
                : 0;
          const linesChanged = Math.max(0, Math.trunc(linesRaw));
          const hadError = Boolean(parsed.had_error ?? parsed.hadError ?? false);
          const delegatedAutopilot = Boolean(
            parsed.delegated_autopilot ??
              parsed.delegatedAutopilot ??
              (role === 'assistant' && linesChanged >= 25),
          );

          const turn: CanonicalTurn = {
            id,
            index,
            role,
            content,
            filesTouched,
            linesChanged,
            hadError,
            delegatedAutopilot,
          };
          if (toolName !== undefined) turn.toolName = toolName;
          if (model !== undefined) turn.model = model;
          return turn;
        }
      } catch {
        // Fall through to plain-text parsing
      }
    }

    let role: 'user' | 'assistant' | 'tool' = index === 0 ? 'user' : 'assistant';
    let body = line;
    const prefixMatch = line.match(/^(user|human|assistant|agent|claude|codex|tool|bash|shell)\s*:\s*(.*)$/i);
    if (prefixMatch) {
      const tag = prefixMatch[1].toLowerCase();
      body = prefixMatch[2].trim() || line;
      if (tag === 'user' || tag === 'human') role = 'user';
      else if (tag === 'tool' || tag === 'bash' || tag === 'shell') role = 'tool';
      else role = 'assistant';
    }

    const scrubbedBody = scrubTranscriptPii(body).scrubbedText;
    const linesChanged =
      role === 'assistant' ? Math.max(1, roundHalfUp(scrubbedBody.length / 18)) : 0;
    const hadError = PLAIN_ERROR_RE.test(body);
    const delegatedAutopilot = role === 'assistant' && scrubbedBody.length > 80;

    return {
      id: `turn-${index + 1}`,
      index,
      role,
      content: scrubbedBody,
      filesTouched: extractPlainFiles(body),
      linesChanged,
      hadError,
      delegatedAutopilot,
    };
  });

  let agentWeight = 0;
  let userWeight = 0;
  let retryLoops = 0;

  for (const turn of turns) {
    if (turn.hadError) retryLoops += 1;
    if (turn.role === 'user') {
      userWeight += turn.linesChanged > 0 ? turn.linesChanged : Math.max(1, Math.floor(turn.content.length / 40));
    } else {
      agentWeight += turn.linesChanged > 0 ? turn.linesChanged : Math.max(1, Math.floor(turn.content.length / 60));
    }
  }

  const totalWeight = agentWeight + userWeight;
  const agentLineShare =
    totalWeight === 0 ? 0 : clamp(roundHalfUp((agentWeight * 100) / totalWeight), 0, 100);

  return {
    id: input.id,
    harness: input.harness,
    projectName: input.projectName,
    turns,
    scrubbedTranscript: fullScrub.scrubbedText,
    redactions: fullScrub.redactions,
    totalRedacted: fullScrub.totalRedacted,
    residualLeakFlags: fullScrub.residualLeakFlags,
    agentLineShare,
    retryLoops,
  };
}

interface TopicDetector {
  id: string;
  title: string;
  category: string;
  accentColor: string;
  keywords: string[];
  minHits: number;
  frictionCheck: FrictionCheck;
}

const TOPIC_DETECTORS: TopicDetector[] = [
  {
    id: 'oauth-origin-allowlist',
    title: 'OAuth Origin Allowlist Parity',
    category: 'Security Boundary',
    accentColor: '#d94826',
    keywords: [
      'allowlist',
      'open-redirect',
      'evil.example',
      'isallowedambitionorigin',
      'hostname',
      'l(search)',
      'urlpolicy',
    ],
    minHits: 2,
    frictionCheck: {
      prompt:
        'Why did L(search) in connect.html remain vulnerable to open redirects even though it checked https: and pathname === "/api/auth/google/login"?',
      options: [
        {
          id: 'opt-a',
          label:
            'Because any external attacker over HTTPS can serve /api/auth/google/login unless hostname === "ambition.inc" || hostname.endsWith(".ambition.inc") is enforced.',
          isCorrect: true,
          feedback:
            'Exact invariant: scheme + pathname validation alone permits arbitrary third-party hosts. Parity with R(search) and B(search) requires shared origin allowlisting.',
        },
        {
          id: 'opt-b',
          label: 'Because URLSearchParams automatically strips query parameters after a question mark.',
          isCorrect: false,
          feedback:
            'URLSearchParams preserves the embedded URL value; the flaw was missing hostname allowlist validation in L(search).',
        },
        {
          id: 'opt-c',
          label: 'Because browsers block redirects to localhost unless CORS headers are set.',
          isCorrect: false,
          feedback:
            'Top-level anchor navigation does not use CORS preflight; localhost dev support was intentional and safe when host-checked.',
        },
      ],
      invariant:
        'Every OAuth redirect sink (login, resume, consent) must share one hostname allowlist rejecting external and suffix-spoofed origins.',
    },
  },
  {
    id: 'runtime-backend-dns-fallback',
    title: 'Runtime Backend Config & DNS Fallback',
    category: 'Production Resilience',
    accentColor: '#2b4ce0',
    keywords: [
      'nxdomain',
      'api.ambition.inc',
      'vite_backend_url',
      '__ambition_config__',
      'getaddrinfo',
      'api-production',
    ],
    minHits: 2,
    frictionCheck: {
      prompt:
        'What breaks when a user opens /connect.html directly with no ?login= parameter if fallback V is hardcoded to api.ambition.inc?',
      options: [
        {
          id: 'opt-a',
          label:
            'Sign in with Google routes to a retired NXDOMAIN host instead of reading runtime __AMBITION_CONFIG__.VITE_BACKEND_URL.',
          isCorrect: true,
          feedback:
            'Correct: live DNS shows api.ambition.inc returns NXDOMAIN while index.html injects api-production.ambition.inc via __AMBITION_CONFIG__.',
        },
        {
          id: 'opt-b',
          label: 'Google OAuth rejects any URL that does not include a ?state= query parameter.',
          isCorrect: false,
          feedback:
            'The failure happens before OAuth even begins: DNS resolution fails with ENOTFOUND/NXDOMAIN on api.ambition.inc.',
        },
        {
          id: 'opt-c',
          label: 'Vite refuses to bundle connect.html when V is a string constant.',
          isCorrect: false,
          feedback:
            'Bundling succeeds silently, which is why a deterministic regression test against live config is necessary.',
        },
      ],
      invariant:
        'Runtime auth fallbacks must resolve from validated __AMBITION_CONFIG__.VITE_BACKEND_URL rather than hardcoded legacy hostnames.',
    },
  },
  {
    id: 'unauth-boot-401-guard',
    title: 'Unauthenticated Boot Guard & 401 Suppression',
    category: 'Frontend Reliability',
    accentColor: '#c28a12',
    keywords: ['401', 'boot guard', '/api/profile', 'unauthenticated', 'console errors'],
    minHits: 2,
    frictionCheck: {
      prompt:
        'Why should public landing routes (/ and /g/:slug) guard GET /api/profile on initial boot when no session is present?',
      options: [
        {
          id: 'opt-a',
          label:
            'Unauthenticated visitors trigger avoidable 401 network errors on every page load, polluting telemetry and console diagnostics.',
          isCorrect: true,
          feedback:
            'Correct: gating profile hydration on session presence keeps public routes quiet and prevents false-positive 401 alerts.',
        },
        {
          id: 'opt-b',
          label: 'Because GET /api/profile returns private credentials to logged-out browsers.',
          isCorrect: false,
          feedback:
            'The endpoint properly rejects unauthenticated requests with 401; the issue is noisy client boot requests.',
        },
        {
          id: 'opt-c',
          label: 'Because browsers abort CSS rendering after two 401 responses.',
          isCorrect: false,
          feedback:
            'Rendering still finishes, but unnecessary 401s degrade error budgets and first-visit console cleanliness.',
        },
      ],
      invariant:
        'Public routes should avoid firing authenticated profile fetches when no session hint exists.',
    },
  },
  {
    id: 'sqlite-generation-schema',
    title: 'Generation-Qualified Shadow Schema',
    category: 'Storage Architecture',
    accentColor: '#2b4ce0',
    keywords: ['generation_id', 'shadow', 'composite foreign', 'memorysegment', 'lineage'],
    minHits: 2,
    frictionCheck: {
      prompt:
        'What class of subtle corruption do composite foreign keys including generation_id prevent during a MemorySegment v4 rebuild?',
      options: [
        {
          id: 'opt-a',
          label:
            'Mixed-generation lineage where a dirty row or segment member from generation N accidentally references a segment in generation N+1.',
          isCorrect: true,
          feedback:
            'Exactly right: enforcing generation_id inside composite foreign keys makes cross-generation joins structurally impossible at the SQLite schema layer.',
        },
        {
          id: 'opt-b',
          label: 'SQLite file size growing beyond 1 GB during full-text indexing.',
          isCorrect: false,
          feedback:
            'Composite keys protect referential integrity across concurrent generations, not file-size limits.',
        },
        {
          id: 'opt-c',
          label: 'Loss of WAL journaling mode when readers disconnect.',
          isCorrect: false,
          feedback:
            'WAL mode is orthogonal to schema-level generation qualification.',
        },
      ],
      invariant:
        'Every rebuildable shadow table must carry generation_id in composite keys so active and building generations can never cross-link.',
    },
  },
  {
    id: 'sqlite-zero-lock-dual-enqueue',
    title: 'Zero-Lock Dual-Enqueue & Sliced Seeding',
    category: 'Concurrency Control',
    accentColor: '#d94826',
    keywords: [
      'sqlite_busy',
      'dual-enqueued',
      'active_gen',
      'building_gen',
      '512-frame',
      '22.9ms',
      'pointer',
    ],
    minHits: 2,
    frictionCheck: {
      prompt:
        'Why must canonical mutations dual-enqueue dirty sessions into both active_gen and building_gen inside the same transaction before pointer activation?',
      options: [
        {
          id: 'opt-a',
          label:
            'So mutations arriving while background 512-frame seeding is in flight are never dropped when the active pointer atomically flips.',
          isCorrect: true,
          feedback:
            'Correct: sliced seeding avoids 18-second writer locks, and dual-enqueue closes the write race window between seeding start and atomic swap.',
        },
        {
          id: 'opt-b',
          label: 'Because SQLite requires writing every row twice to enable read-only queries.',
          isCorrect: false,
          feedback:
            'SQLite does not require duplicate writes; dual-enqueue specifically preserves concurrent edits during generation cutover.',
        },
        {
          id: 'opt-c',
          label: 'To double the storage footprint so readers hit OS page cache faster.',
          isCorrect: false,
          feedback:
            'Dual-enqueue is a correctness invariant for zero-loss cutover, and old generations are dropped after swap.',
        },
      ],
      invariant:
        'Zero-lock cutover requires bounded background write slices plus atomic dual-enqueue of live mutations before pointer activation.',
    },
  },
  {
    id: 'minimal-core-progressive-skills',
    title: 'Minimal Core vs Progressive Skill Loading',
    category: 'Context Economics',
    accentColor: '#2d7a47',
    keywords: [
      '4 primitives',
      '1,140 bytes',
      '14,820 bytes',
      'skill stubs',
      'pi-core',
      '31 static tool',
      'skill.md',
    ],
    minHits: 2,
    frictionCheck: {
      prompt:
        'Why did trimming the boot harness from 31 static tool definitions to 4 primitives + progressive skill stubs improve agent accuracy?',
      options: [
        {
          id: 'opt-a',
          label:
            'It reclaims ~13.7 KB of fixed per-turn schema overhead so retrieved evidence and working memory keep higher headroom.',
          isCorrect: true,
          feedback:
            'Exact trade-off: static tool bloat taxes every single turn even on pure reading tasks, whereas on-demand skills pay bytes only when intent matches.',
        },
        {
          id: 'opt-b',
          label: 'Because LLMs cannot parse JSON schemas when more than 10 tools are defined.',
          isCorrect: false,
          feedback:
            'Models can parse large schemas, but the constant byte tax crowds out grounded evidence and degrades tool selection precision.',
        },
        {
          id: 'opt-c',
          label: 'Because bash cannot run unless read, write, and edit are registered first.',
          isCorrect: false,
          feedback:
            'Tool registration order is not the constraint; context budget headroom is.',
        },
      ],
      invariant:
        'Keep the always-on tool floor minimal and hydrate domain integrations progressively only when task intent warrants their schema cost.',
    },
  },
  {
    id: 'cross-surface-skill-isolation',
    title: 'Cross-Surface Skill Cache Isolation',
    category: 'Privacy Firewall',
    accentColor: '#d94826',
    keywords: [
      'stale skill cache',
      'communityid',
      'agentkind',
      'waymond personal skills',
      'coach group',
      'leaked private',
    ],
    minHits: 2,
    frictionCheck: {
      prompt:
        'Why is keying the skill registry only by skill name unsafe in a multi-surface platform with both Waymond and Coach?',
      options: [
        {
          id: 'opt-a',
          label:
            'A cached personal Waymond skill can hydrate inside a shared Coach group channel unless cache keys include (surface, communityId, agentKind).',
          isCorrect: true,
          feedback:
            'Correct: personal-to-group boundaries must be enforced at both the memory router and skill-cache key layer.',
        },
        {
          id: 'opt-b',
          label: 'Because JavaScript Map keys cannot contain hyphens or underscores.',
          isCorrect: false,
          feedback:
            'Map accepts arbitrary strings; the bug was missing tenant/surface scoping in the cache key.',
        },
        {
          id: 'opt-c',
          label: 'Because Coach group channels are limited to 1 skill per hour.',
          isCorrect: false,
          feedback:
            'There is no 1-skill/hour limit; isolation prevents private personal context from leaking into group threads.',
        },
      ],
      invariant:
        'All caches touching personal vs shared agent state must partition keys by (surface, communityId, agentKind).',
    },
  },
  {
    id: 'circuit-breaker-spend-cap',
    title: 'Sliding-Window Circuit Breaker & Spend Cap',
    category: 'Runtime Safety',
    accentColor: '#2b4ce0',
    keywords: [
      'circuit_open',
      'spend cap',
      '5 failures',
      'reset-circuit',
      'circuit breaker',
      'hashline',
      'lsp_references',
    ],
    minHits: 2,
    frictionCheck: {
      prompt:
        'What protects Coach channel mini-apps from runaway token burn when a background Python job enters an error retry loop?',
      options: [
        {
          id: 'opt-a',
          label:
            'Tripping circuit_open=true on rolling error bursts (5 failures/60s) or hourly spend cap ($0.50/hr), with audited POST /telemetry/reset-circuit recovery.',
          isCorrect: true,
          feedback:
            'Correct: bounded failure windows + spend ceilings stop runaway loops deterministically while preserving trace_id auditability on reset.',
        },
        {
          id: 'opt-b',
          label: 'Waiting for the browser tab to close before halting server retries.',
          isCorrect: false,
          feedback:
            'Server-side jobs keep retrying regardless of UI tab state unless a server-side circuit breaker trips open.',
        },
        {
          id: 'opt-c',
          label: 'Disabling LSP reference checks during deployment.',
          isCorrect: false,
          feedback:
            'LSP helped audit callers during authoring, while the runtime guard is the sliding-window circuit breaker.',
        },
      ],
      invariant:
        'Autonomous tool/app loops require hard error-rate and spend circuit breakers with explicit trace-audited reset paths.',
    },
  },
  {
    id: 'monotonic-poll-sequence-guard',
    title: 'Monotonic Sequence Guard Against Stale Polls',
    category: 'Async State Integrity',
    accentColor: '#c28a12',
    keywords: [
      'race condition',
      'stale poll',
      'monotonic',
      'sequence counter',
      'generation counter mismatch',
      'appdiagnosticspanel',
    ],
    minHits: 2,
    frictionCheck: {
      prompt:
        'How does a monotonic request sequence counter prevent a reset-circuit banner from flipping back to "open" immediately after reset?',
      options: [
        {
          id: 'opt-a',
          label:
            'Any in-flight poll whose request sequence number is older than the latest mutation sequence is discarded instead of overwriting fresh state.',
          isCorrect: true,
          feedback:
            'Exact invariant: async polling responses can arrive out of order; monotonic sequence checks ensure stale reads never clobber newer writes.',
        },
        {
          id: 'opt-b',
          label: 'It forces the server to reject all GET requests for 60 seconds.',
          isCorrect: false,
          feedback:
            'The server still handles reads normally; the client ref discards out-of-order responses deterministically.',
        },
        {
          id: 'opt-c',
          label: 'It converts asynchronous fetch calls into synchronous blocking XHR.',
          isCorrect: false,
          feedback:
            'Requests remain non-blocking; sequence numbers simply make state application order-safe.',
        },
      ],
      invariant:
        'UI panels combining polling with state mutations must guard writes with a monotonic request sequence counter.',
    },
  },
  {
    id: 'hybrid-abstention-gate',
    title: 'Hybrid Lexical + Semantic Abstention Gate',
    category: 'Retrieval Engineering',
    accentColor: '#252b63',
    keywords: [
      'hard-negative',
      'fts5',
      'naive 300-d',
      'reciprocal rank',
      'insufficient_evidence',
      'football',
      'insects',
    ],
    minHits: 2,
    frictionCheck: {
      prompt:
        'Why did naive 300-d vector averaging collapse to 6/15 on polysemous queries like "handoff", "bug", and "checkout"?',
      options: [
        {
          id: 'opt-a',
          label:
            'Unscoped cosine similarity rewarded off-domain hard negatives (football, insects, grocery) without domain scoping, lexical anchors, or abstention thresholds.',
          isCorrect: true,
          feedback:
            'Correct: scoped hybrid retrieval combines pursuit/domain boundaries, exact lexical anchors, and fail-closed insufficient_evidence abstention.',
        },
        {
          id: 'opt-b',
          label: 'Because 300 dimensions cannot represent English words shorter than 4 letters.',
          isCorrect: false,
          feedback:
            'Short words are embedded fine; the failure is polysemy + missing scope/abstention gates.',
        },
        {
          id: 'opt-c',
          label: 'Because FTS5 deletes documents after 15 queries.',
          isCorrect: false,
          feedback:
            'FTS5 is durable and actually beat naive vectors (9/15 vs 6/15) by failing closed on misses.',
        },
      ],
      invariant:
        'Never surface unscoped vector nearest neighbors as memory; require scope boundaries, lexical grounding, and fail-closed abstention.',
    },
  },
  {
    id: 'oov-lexical-anchor-recovery',
    title: 'Out-of-Vocab Lexical Anchor Recovery',
    category: 'Search Precision',
    accentColor: '#2d7a47',
    keywords: ['out-of-vocab', 'passagestore', 'cosine match', 'lexical anchor', 'margin threshold'],
    minHits: 2,
    frictionCheck: {
      prompt:
        'What happened when an out-of-vocab project identifier ("PassageStore") was queried against pure dense vector retrieval without a lexical anchor gate?',
      options: [
        {
          id: 'opt-a',
          label:
            'An unrelated note scored 0.71 cosine similarity and was falsely returned because no lexical anchor or margin check forced abstention.',
          isCorrect: true,
          feedback:
            'Correct: exact identifier/app matching rescues OOV terms when present and guarantees fail-closed abstention when absent.',
        },
        {
          id: 'opt-b',
          label: 'Cosine similarity threw a division-by-zero exception.',
          isCorrect: false,
          feedback:
            'The danger is worse than a crash: silent false-positive recall with plausible-looking 0.71 similarity.',
        },
        {
          id: 'opt-c',
          label: 'Pytest automatically retrained the embedding model.',
          isCorrect: false,
          feedback:
            'Pytest exposed the regression so the retrieval gate could enforce lexical anchoring deterministically.',
        },
      ],
      invariant:
        'Proper nouns and codebase identifiers require exact lexical anchoring so OOV tokens never silently match unrelated memories.',
    },
  },
  {
    id: 'fail-closed-citation-membership',
    title: 'Fail-Closed Citation Membership Verification',
    category: 'Grounding Contract',
    accentColor: '#d94826',
    keywords: [
      '[turn:99]',
      'membership',
      'fabricated',
      'rejected_insufficient_evidence',
      'cross-session',
      'bracket format',
    ],
    minHits: 2,
    frictionCheck: {
      prompt:
        'Why is a regex checking bracket syntax like \\[turn:\\d+\\] insufficient for verifying Waymond or RLVR citations?',
      options: [
        {
          id: 'opt-a',
          label:
            'Syntax-only regex passes fabricated or cross-session IDs like [turn:99]; verifiers must check exact set membership in the supplied session IDs and fail closed.',
          isCorrect: true,
          feedback:
            'Exact invariant: every cited ID must belong to the active supplied evidence set, or the whole answer is rejected with reward=0.0.',
        },
        {
          id: 'opt-b',
          label: 'Because regular expressions cannot match digits inside square brackets.',
          isCorrect: false,
          feedback:
            'Regex easily matches bracketed IDs — the flaw is validating syntax instead of provenance membership.',
        },
        {
          id: 'opt-c',
          label: 'Because JSONL forbids square brackets inside strings.',
          isCorrect: false,
          feedback:
            'Square brackets are valid JSON strings; provenance membership is the security and truthfulness boundary.',
        },
      ],
      invariant:
        'Citation verification must enforce set membership against supplied session IDs and reject the entire response on any violation.',
    },
  },
  {
    id: 'productive-friction-rlvr-rubric',
    title: 'Productive-Friction RLVR Reward Rubric',
    category: 'Post-Training Alignment',
    accentColor: '#252b63',
    keywords: [
      'rlvr',
      'reward_fn',
      'lora',
      'productive friction',
      'dpo',
      'grpo',
      'diagnostic prediction',
      'passive summaries',
    ],
    minHits: 2,
    frictionCheck: {
      prompt:
        'When disposition is "own", what distinguishes a reward=1.0 Waymond response from a reward=0.0 passive assistant dump?',
      options: [
        {
          id: 'opt-a',
          label:
            'It cites real project turn evidence, withholds a copy-paste handout on turn 1, and poses a diagnostic prediction question that builds user ownership.',
          isCorrect: true,
          feedback:
            'Correct: deterministic reward checks verify grounding, productive friction, and capsule budget adherence for DPO/GRPO training.',
        },
        {
          id: 'opt-b',
          label: 'It returns the longest possible markdown tutorial without asking any questions.',
          isCorrect: false,
          feedback:
            'Passive copy-paste handouts explicitly fail the productive-friction rubric when disposition === "own".',
        },
        {
          id: 'opt-c',
          label: 'It omits session citations so the learner has to memorize line numbers.',
          isCorrect: false,
          feedback:
            'Uncited generic Socratic questions also fail; friction must stay anchored in actual project evidence.',
        },
      ],
      invariant:
        'For disposition=own, RLVR reward requires both grounded project citation and a diagnostic question without premature copy-paste leakage.',
    },
  },
];

function computeTopicGapScore(
  session: NormalizedSession,
  matchedTurns: CanonicalTurn[],
  topicOrderOffset: number,
): number {
  const totalTurns = Math.max(1, session.turns.length);
  const userTurns = session.turns.filter((t) => t.role === 'user').length;
  const topicAutopilot = matchedTurns.filter((t) => t.delegatedAutopilot).length;
  const sessionAutopilot = session.turns.filter((t) => t.delegatedAutopilot).length;
  const topicErrors = matchedTurns.filter((t) => t.hadError).length;
  const topicLines = matchedTurns.reduce((acc, t) => acc + t.linesChanged, 0);

  const lineSharePart = session.agentLineShare * 0.42;
  const autopilotPart = Math.min(24, (topicAutopilot * 2 + sessionAutopilot) * 5);
  const retryPart = Math.min(18, (topicErrors + session.retryLoops) * 8);
  const userRatioPart = (1 - userTurns / totalTurns) * 16;
  const volumePart = Math.min(8, Math.floor(topicLines / 20));
  const raw = roundHalfUp(
    lineSharePart + autopilotPart + retryPart + userRatioPart + volumePart - topicOrderOffset * 3,
  );
  return clamp(raw, 18, 98);
}

function buildEvidenceSnippet(matchedTurns: CanonicalTurn[], fallbackTurn: CanonicalTurn): string {
  const chosen = matchedTurns.length > 0 ? matchedTurns.slice(0, 2) : [fallbackTurn];
  const parts = chosen.map((turn) => {
    const clipped =
      turn.content.length > 135 ? `${turn.content.slice(0, 132).trimEnd()}...` : turn.content;
    return `[${turn.id}] ${clipped}`;
  });
  return parts.join(' ');
}

function dispositionFromScore(score: number): Disposition {
  if (score >= 65) return 'own';
  if (score >= 38) return 'curious';
  return 'skip';
}

export function extractTerritory(input: {
  id: string;
  harness: HarnessKind;
  projectName: string;
  rawTranscript: string;
}): TerritoryExtractionResult {
  const session = normalizeSession(input);
  if (session.turns.length === 0) {
    return {
      session,
      topics: [],
      overallDelegationGap: 0,
    };
  }

  const validTurnIds = new Set(session.turns.map((t) => t.id));
  const scoredMatches: Array<{
    detector: TopicDetector;
    matchedTurns: CanonicalTurn[];
    hitCount: number;
  }> = [];

  for (const detector of TOPIC_DETECTORS) {
    const matchedTurns: CanonicalTurn[] = [];
    const matchedKeywords = new Set<string>();

    for (const turn of session.turns) {
      const haystack = [turn.content, turn.filesTouched.join(' '), turn.toolName ?? '']
        .join(' ')
        .toLowerCase();
      let turnMatched = false;
      for (const kw of detector.keywords) {
        if (haystack.includes(kw)) {
          matchedKeywords.add(kw);
          turnMatched = true;
        }
      }
      if (turnMatched) {
        matchedTurns.push(turn);
      }
    }

    if (matchedKeywords.size >= detector.minHits && matchedTurns.length > 0) {
      scoredMatches.push({
        detector,
        matchedTurns,
        hitCount: matchedKeywords.size * 10 + matchedTurns.length,
      });
    }
  }

  scoredMatches.sort(
    (a, b) =>
      b.hitCount - a.hitCount || (a.detector.id < b.detector.id ? -1 : a.detector.id > b.detector.id ? 1 : 0),
  );

  const topics: TerritoryTopic[] = [];
  const chosenDetectors = scoredMatches.slice(0, 3);

  chosenDetectors.forEach((entry, idx) => {
    const citationTurnIds = entry.matchedTurns
      .map((t) => t.id)
      .filter((id) => validTurnIds.has(id))
      .slice(0, 3);
    const safeCitations =
      citationTurnIds.length > 0 ? citationTurnIds : [session.turns[0].id];
    const gapScore = computeTopicGapScore(session, entry.matchedTurns, idx);

    topics.push({
      id: `${session.id}-${entry.detector.id}`,
      title: entry.detector.title,
      category: entry.detector.category,
      accentColor: entry.detector.accentColor,
      delegationGapScore: gapScore,
      agentTurns: entry.matchedTurns.filter((t) => t.role !== 'user').length,
      userTurns: entry.matchedTurns.filter((t) => t.role === 'user').length,
      errorLoops: entry.matchedTurns.filter((t) => t.hadError).length,
      citationTurnIds: safeCitations,
      evidence: buildEvidenceSnippet(entry.matchedTurns, session.turns[0]),
      defaultDisposition: dispositionFromScore(gapScore),
      frictionCheck: entry.detector.frictionCheck,
    });
  });

  if (topics.length === 0) {
    const nonUserTurns = session.turns.filter((t) => t.role !== 'user');
    const primaryTurns = nonUserTurns.length > 0 ? nonUserTurns.slice(0, 3) : [session.turns[0]];
    const primaryGap = computeTopicGapScore(session, primaryTurns, 0);
    topics.push({
      id: `${session.id}-delegated-ownership`,
      title: `${session.projectName}: Delegated Implementation Ownership`,
      category: 'Delegation Audit',
      accentColor: '#2b4ce0',
      delegationGapScore: primaryGap,
      agentTurns: primaryTurns.filter((t) => t.role !== 'user').length,
      userTurns: primaryTurns.filter((t) => t.role === 'user').length,
      errorLoops: primaryTurns.filter((t) => t.hadError).length,
      citationTurnIds: primaryTurns.map((t) => t.id),
      evidence: buildEvidenceSnippet(primaryTurns, session.turns[0]),
      defaultDisposition: dispositionFromScore(primaryGap),
      frictionCheck: {
        prompt: `In ${session.projectName}, which verification check confirms you own the agent-authored edits before shipping?`,
        options: [
          {
            id: 'opt-a',
            label:
              'Re-deriving the core invariant from the cited turns and testing edge cases independently.',
            isCorrect: true,
            feedback:
              'Correct: ownership means predicting failure modes from the actual cited diff rather than blindly trusting green output.',
          },
          {
            id: 'opt-b',
            label: 'Skipping review whenever the agent marks the task complete.',
            isCorrect: false,
            feedback:
              'High delegation without verification widens the delegation gap and hides subtle regressions.',
          },
          {
            id: 'opt-c',
            label: 'Copying the transcript verbatim into production documentation.',
            isCorrect: false,
            feedback:
              'Raw logs are not a substitute for understanding invariants and boundary conditions.',
          },
        ],
        invariant:
          'High-delegation edits should be paired with a focused invariant check grounded in real session turns.',
      },
    });

    if (session.turns.length >= 2) {
      const errorOrTail = session.turns.filter((t) => t.hadError);
      const secondaryTurns =
        errorOrTail.length > 0 ? errorOrTail.slice(0, 2) : session.turns.slice(-2);
      const secondaryGap = computeTopicGapScore(session, secondaryTurns, 1);
      topics.push({
        id: `${session.id}-verification-loop`,
        title: `${session.projectName}: Failure & Verification Loop`,
        category: 'Verification',
        accentColor: '#2d7a47',
        delegationGapScore: secondaryGap,
        agentTurns: secondaryTurns.filter((t) => t.role !== 'user').length,
        userTurns: secondaryTurns.filter((t) => t.role === 'user').length,
        errorLoops: secondaryTurns.filter((t) => t.hadError).length,
        citationTurnIds: secondaryTurns.map((t) => t.id),
        evidence: buildEvidenceSnippet(secondaryTurns, session.turns[session.turns.length - 1]),
        defaultDisposition: dispositionFromScore(secondaryGap),
        frictionCheck: {
          prompt: 'What turns a one-off tool error into lasting architectural leverage?',
          options: [
            {
              id: 'opt-a',
              label:
                'Capturing the failing boundary case as a deterministic regression check tied to the root invariant.',
              isCorrect: true,
              feedback:
                'Correct: deterministic checks convert retry loops into durable guardrails.',
            },
            {
              id: 'opt-b',
              label: 'Re-running the same command until a transient pass occurs.',
              isCorrect: false,
              feedback:
                'Blind retries mask root causes and leave the same failure path open.',
            },
            {
              id: 'opt-c',
              label: 'Ignoring stderr output whenever exit code is non-zero.',
              isCorrect: false,
              feedback:
                'Failure diagnostics are the highest-signal evidence of an unverified boundary.',
            },
          ],
          invariant:
            'Every retry loop should end with a reproducible test or boundary guard that prevents recurrence.',
        },
      });
    }
  }

  const overallDelegationGap =
    topics.length === 0
      ? 0
      : roundHalfUp(topics.reduce((acc, t) => acc + t.delegationGapScore, 0) / topics.length);

  return {
    session,
    topics,
    overallDelegationGap,
  };
}

export function buildWaymondPrompt(
  projectName: string,
  topicTitle: string,
  evidence: string,
  disposition: Disposition,
): string {
  if (disposition === 'skip') {
    return [
      `Skipped for now: ${topicTitle} stays archived in project context without starting a Waymond session.`,
      `It came up in my work on ${projectName}. The project evidence was: ${evidence}`,
    ].join('\n\n');
  }

  const opener =
    disposition === 'own'
      ? `I want to understand ${topicTitle} well enough to own it in future work.`
      : `I am curious about ${topicTitle} and want a useful starting point.`;

  const instruction =
    disposition === 'own'
      ? 'Ground our conversation in this project evidence, cite only verified session turn IDs, and begin with a focused diagnostic question before giving away the full fix so I build genuine ownership.'
      : 'Ground your explanation in this project evidence, cite only verified session turn IDs, and give me a clear mental model and practical starting point.';

  return [
    opener,
    `It came up in my work on ${projectName}. The project evidence was: ${evidence}`,
    instruction,
  ].join('\n\n');
}

const PASSIVE_HANDOUT_RE =
  /\b(copy and paste|complete fixed code|paste directly|here is the full solution|just paste)\b/i;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function gradeFrictionResponse(input: {
  disposition: Disposition;
  evidenceCitation: string;
  response: string;
}): { passed: boolean; score: number; reason: string } {
  const response = input.response.trim();
  const citation = input.evidenceCitation.trim();

  if (response.length === 0) {
    return {
      passed: false,
      score: 0.0,
      reason: 'Empty response fails evidence grounding and productive friction checks.',
    };
  }

  if (input.disposition === 'skip') {
    return {
      passed: true,
      score: 1.0,
      reason: 'Disposition is skip; topic remains archived without active tutoring friction.',
    };
  }

  const bracketCitation = `[${citation}]`;
  const bareCitationRe =
    citation.length > 0 ? new RegExp(`(?:^|[^A-Za-z0-9_-])${escapeRegex(citation)}(?:$|[^A-Za-z0-9_-])`) : null;
  const citesEvidence =
    citation.length > 0 &&
    (response.includes(bracketCitation) || (bareCitationRe !== null && bareCitationRe.test(response)));

  const hasQuestion = response.includes('?');
  const isPassiveHandout = PASSIVE_HANDOUT_RE.test(response);

  if (input.disposition === 'own') {
    const reasons: string[] = [];
    if (isPassiveHandout && !hasQuestion) {
      reasons.push(
        'Passive copy-paste handout violates productive friction required for disposition=own',
      );
    } else if (!hasQuestion) {
      reasons.push(
        'Missing diagnostic question required for productive friction (disposition=own)',
      );
    } else if (isPassiveHandout) {
      reasons.push('Premature full copy-paste handout undermines productive friction');
    }

    if (!citesEvidence) {
      reasons.push(`Missing grounded project evidence citation [${citation}]`);
    }

    if (reasons.length > 0) {
      const score = citesEvidence || (hasQuestion && !isPassiveHandout) ? 0.25 : 0.0;
      return {
        passed: false,
        score,
        reason: reasons.join('; '),
      };
    }

    return {
      passed: true,
      score: 1.0,
      reason: `Passed: grounded in evidence [${citation}] and preserves productive friction with a diagnostic question.`,
    };
  }

  // disposition === 'curious'
  if (!citesEvidence) {
    return {
      passed: false,
      score: 0.0,
      reason: `Missing grounded project evidence citation [${citation}]`,
    };
  }

  return {
    passed: true,
    score: 1.0,
    reason: `Passed: concise curiosity explanation grounded in evidence [${citation}].`,
  };
}
