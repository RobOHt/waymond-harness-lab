import { MEMORY_CORPUS } from './data';
import { utf8ByteLength } from './sha256';
import type {
  ContextBudgetBreakdown,
  HarnessTopologyId,
  MemoryItem,
  RetrievalHit,
  RouteSimulationInput,
  RouteSimulationResult,
} from './types';

export const TOPOLOGIES: Record<
  HarnessTopologyId,
  {
    id: HarnessTopologyId;
    label: string;
    tagline: string;
    toolCount: number;
    systemPromptBytes: number;
    toolSchemaBytes: number;
    activeEvidenceBytes: number;
    maxBudgetBytes: number;
  }
> = {
  pi_minimal: {
    id: 'pi_minimal',
    label: 'Pi Minimal (4-tool core)',
    tagline: '4 primitives (read, write, edit, bash) + progressive on-demand SKILL.md stubs',
    toolCount: 4,
    systemPromptBytes: 1450,
    toolSchemaBytes: 1140,
    activeEvidenceBytes: 2400,
    maxBudgetBytes: 24576,
  },
  oh_my_pi_ide: {
    id: 'oh_my_pi_ide',
    label: 'Oh My Pi (31-tool Rust IDE)',
    tagline: 'Full static LSP, DAP, hashline edits, worktrees, and IDE diagnostics surface',
    toolCount: 31,
    systemPromptBytes: 2200,
    toolSchemaBytes: 14820,
    activeEvidenceBytes: 2400,
    maxBudgetBytes: 24576,
  },
  hermes_loop: {
    id: 'hermes_loop',
    label: 'Hermes Self-Improving Loop',
    tagline: '14 memory, skill-consolidation, and RLVR trajectory tools',
    toolCount: 14,
    systemPromptBytes: 2100,
    toolSchemaBytes: 5600,
    activeEvidenceBytes: 2400,
    maxBudgetBytes: 24576,
  },
  ambition_hybrid: {
    id: 'ambition_hybrid',
    label: 'Ambition Hybrid (Waymond + Coach)',
    tagline: '7 scoped tools with personal->group firewall and outcome-scoped memory',
    toolCount: 7,
    systemPromptBytes: 1680,
    toolSchemaBytes: 2380,
    activeEvidenceBytes: 2400,
    maxBudgetBytes: 24576,
  },
};

const STOPWORDS = new Set([
  'a',
  'an',
  'the',
  'to',
  'for',
  'of',
  'in',
  'on',
  'at',
  'is',
  'it',
  'and',
  'or',
  'be',
  'as',
  'by',
  'with',
  'from',
  'that',
  'this',
  'vs',
  'my',
  'our',
  'we',
  'i',
]);

function roundHalfUp(value: number): number {
  return Math.floor(value + 0.5);
}

function round4(value: number): number {
  return Math.floor(value * 10000 + 0.5) / 10000;
}

function tokenize(text: string): string[] {
  const parts = text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((tok) => tok.length > 0 && !STOPWORDS.has(tok));
  return parts;
}

function uniqueTokens(tokens: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tokens) {
    if (!seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

function buildBudget(
  topologyId: HarnessTopologyId,
  capsuleBytes: number,
): ContextBudgetBreakdown {
  const topo = TOPOLOGIES[topologyId];
  const totalUsedBytes =
    topo.systemPromptBytes + topo.toolSchemaBytes + capsuleBytes + topo.activeEvidenceBytes;
  const headroomBytes = topo.maxBudgetBytes - totalUsedBytes;
  const utilizationPct = roundHalfUp((totalUsedBytes * 1000) / topo.maxBudgetBytes) / 10;

  return {
    topologyId: topo.id,
    topologyLabel: topo.label,
    toolCount: topo.toolCount,
    systemPromptBytes: topo.systemPromptBytes,
    toolSchemaBytes: topo.toolSchemaBytes,
    capsuleBytes,
    activeEvidenceBytes: topo.activeEvidenceBytes,
    totalUsedBytes,
    maxBudgetBytes: topo.maxBudgetBytes,
    headroomBytes,
    utilizationPct,
  };
}

function computeLexicalScore(queryTokens: string[], item: MemoryItem): number {
  if (queryTokens.length === 0) return 0;

  const appSet = new Set(tokenize(item.app));
  const domainSet = new Set(tokenize(item.domain));
  const titleSet = new Set(tokenize(item.title));
  const tagSet = new Set(item.tags.flatMap((t) => tokenize(t)));
  const textSet = new Set(tokenize(item.text));

  let total = 0;
  let overlapCount = 0;

  for (const qt of queryTokens) {
    let tokenScore = 0;
    if (appSet.has(qt)) {
      tokenScore = 1.0;
    } else if (tagSet.has(qt) && titleSet.has(qt)) {
      tokenScore = 1.0;
    } else if (tagSet.has(qt) || titleSet.has(qt)) {
      tokenScore = 0.85;
    } else if (textSet.has(qt) || domainSet.has(qt)) {
      tokenScore = 0.65;
    }

    if (tokenScore > 0) {
      overlapCount += 1;
      total += tokenScore;
    }
  }

  if (overlapCount === 0) return 0;
  return round4(total / queryTokens.length);
}

function computeSemanticScore(
  queryTokens: string[],
  item: MemoryItem,
  lexicalScore: number,
): number {
  if (queryTokens.length === 0) return 0;
  const hints = item.naiveVectorHint ?? {};
  let hintSum = 0;
  let hintHits = 0;

  for (const qt of queryTokens) {
    if (Object.prototype.hasOwnProperty.call(hints, qt)) {
      hintSum += hints[qt];
      hintHits += 1;
    }
  }

  if (hintHits > 0) {
    return round4(hintSum / queryTokens.length);
  }
  return lexicalScore > 0 ? round4(lexicalScore * 0.45) : 0;
}

function formatCapsuleEntry(item: MemoryItem): string {
  return `[${item.id}] ${item.title}: ${item.text}\n`;
}

export function simulateContextRoute(
  input: RouteSimulationInput,
  corpus: MemoryItem[] = MEMORY_CORPUS,
): RouteSimulationResult {
  const queryTokens = uniqueTokens(tokenize(input.query));
  const rejectedHits: RetrievalHit[] = [];
  const scoredCandidates: RetrievalHit[] = [];

  let blockedPrivateCount = 0;
  let prunedOutcomeCount = 0;

  const appFilter = input.appFilter?.trim().toLowerCase() ?? '';
  const domainFilter = input.domainFilter?.trim().toLowerCase() ?? '';

  for (const item of corpus) {
    if (input.targetSurface === 'coach_group' && item.scope === 'personal_private') {
      blockedPrivateCount += 1;
      rejectedHits.push({
        item,
        score: 0,
        lexicalScore: 0,
        semanticScore: 0,
        blockedReason: 'Blocked: personal_private memory cannot cross into Coach group context',
        selected: false,
        bytesUsed: 0,
      });
      continue;
    }

    if (
      input.memoryPolicy === 'outcome_scoped' &&
      (item.outcomeState === 'expired' || item.outcomeState === 'mastered')
    ) {
      prunedOutcomeCount += 1;
      rejectedHits.push({
        item,
        score: 0,
        lexicalScore: 0,
        semanticScore: 0,
        blockedReason: `Pruned: outcomeState=${item.outcomeState} under outcome_scoped policy`,
        selected: false,
        bytesUsed: 0,
      });
      continue;
    }

    if (appFilter.length > 0 && item.app.toLowerCase() !== appFilter) {
      rejectedHits.push({
        item,
        score: 0,
        lexicalScore: 0,
        semanticScore: 0,
        blockedReason: `Filtered: app=${item.app} does not match appFilter=${input.appFilter}`,
        selected: false,
        bytesUsed: 0,
      });
      continue;
    }

    if (domainFilter.length > 0 && item.domain.toLowerCase() !== domainFilter) {
      rejectedHits.push({
        item,
        score: 0,
        lexicalScore: 0,
        semanticScore: 0,
        blockedReason: `Filtered: domain=${item.domain} does not match domainFilter=${input.domainFilter}`,
        selected: false,
        bytesUsed: 0,
      });
      continue;
    }

    const lexicalScore = computeLexicalScore(queryTokens, item);
    const semanticScore = computeSemanticScore(queryTokens, item, lexicalScore);

    if (input.retrievalMode === 'lexical_fts') {
      if (lexicalScore < 0.25) {
        rejectedHits.push({
          item,
          score: lexicalScore,
          lexicalScore,
          semanticScore,
          blockedReason: 'Below lexical_fts threshold (<0.25)',
          selected: false,
          bytesUsed: 0,
        });
        continue;
      }
      scoredCandidates.push({
        item,
        score: lexicalScore,
        lexicalScore,
        semanticScore,
        selected: false,
        bytesUsed: 0,
      });
    } else if (input.retrievalMode === 'naive_vector') {
      if (semanticScore < 0.35) {
        rejectedHits.push({
          item,
          score: semanticScore,
          lexicalScore,
          semanticScore,
          blockedReason: 'Below naive_vector cosine threshold (<0.35)',
          selected: false,
          bytesUsed: 0,
        });
        continue;
      }
      scoredCandidates.push({
        item,
        score: semanticScore,
        lexicalScore,
        semanticScore,
        selected: false,
        bytesUsed: 0,
      });
    } else {
      // scoped_hybrid_gate: fail-closed when lexical anchor is absent
      if (lexicalScore === 0) {
        rejectedHits.push({
          item,
          score: 0,
          lexicalScore,
          semanticScore,
          blockedReason: 'Abstained: zero lexical anchor overlap (fail-closed)',
          selected: false,
          bytesUsed: 0,
        });
        continue;
      }
      const pursuitBoost = item.pursuitId === input.activePursuitId ? 0.12 : 0.0;
      const genBoost = Math.min(0.08, item.generation * 0.02);
      const outcomeBoost = item.outcomeState === 'active' ? 0.05 : -0.08;
      const combined = round4(
        Math.min(1.0, Math.max(0.0, lexicalScore * 0.62 + semanticScore * 0.28 + pursuitBoost + genBoost + outcomeBoost)),
      );

      if (lexicalScore < 0.2 || combined < 0.3) {
        rejectedHits.push({
          item,
          score: combined,
          lexicalScore,
          semanticScore,
          blockedReason: 'Below scoped_hybrid_gate threshold (fail-closed)',
          selected: false,
          bytesUsed: 0,
        });
        continue;
      }

      scoredCandidates.push({
        item,
        score: combined,
        lexicalScore,
        semanticScore,
        selected: false,
        bytesUsed: 0,
      });
    }
  }

  scoredCandidates.sort(
    (a, b) =>
      b.score - a.score ||
      b.lexicalScore - a.lexicalScore ||
      b.item.generation - a.item.generation ||
      (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0),
  );

  const selectedHits: RetrievalHit[] = [];
  let capsuleBytes = 0;
  const maxCapsuleBytes = Math.max(0, Math.trunc(input.maxCapsuleBytes));

  for (const hit of scoredCandidates) {
    const entryBytes = utf8ByteLength(formatCapsuleEntry(hit.item));
    if (capsuleBytes + entryBytes <= maxCapsuleBytes) {
      capsuleBytes += entryBytes;
      selectedHits.push({
        ...hit,
        selected: true,
        bytesUsed: entryBytes,
      });
    } else {
      rejectedHits.push({
        ...hit,
        selected: false,
        bytesUsed: 0,
        blockedReason: `Budget exceeded: requires ${entryBytes}B with ${maxCapsuleBytes - capsuleBytes}B remaining`,
      });
    }
  }

  const budget = buildBudget(input.topologyId, capsuleBytes);
  const capsuleCitationIds = selectedHits.map((h) => h.item.id);

  if (selectedHits.length === 0) {
    const reason =
      scoredCandidates.length > 0
        ? `Insufficient budget: ${scoredCandidates.length} candidate(s) exceeded maxCapsuleBytes=${maxCapsuleBytes}`
        : `Fail-closed abstention: no grounded memory passed ${input.retrievalMode} under ${input.memoryPolicy}`;
    return {
      query: input.query,
      status: 'insufficient_evidence',
      reason,
      budget,
      selectedHits: [],
      rejectedHits,
      blockedPrivateCount,
      prunedOutcomeCount,
      capsuleCitationIds: [],
    };
  }

  return {
    query: input.query,
    status: 'grounded_capsule',
    reason: `Packed ${selectedHits.length} grounded record(s) in ${capsuleBytes}B (${input.retrievalMode}, ${input.memoryPolicy})`,
    budget,
    selectedHits,
    rejectedHits,
    blockedPrivateCount,
    prunedOutcomeCount,
    capsuleCitationIds,
  };
}

export function compareTopologies(
  left: HarnessTopologyId,
  right: HarnessTopologyId,
  maxCapsuleBytes: number,
): {
  left: ContextBudgetBreakdown;
  right: ContextBudgetBreakdown;
  headroomDeltaBytes: number;
} {
  const capsule = Math.max(0, Math.trunc(maxCapsuleBytes));
  const leftBudget = buildBudget(left, capsule);
  const rightBudget = buildBudget(right, capsule);
  return {
    left: leftBudget,
    right: rightBudget,
    headroomDeltaBytes: leftBudget.headroomBytes - rightBudget.headroomBytes,
  };
}
