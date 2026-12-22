import { describe, expect, it } from 'vitest';
import {
  CONNECT_AUDIT_PRESETS,
  CONNECT_UNIFIED_DIFF,
  EVAL_SUITE,
  MEMORY_CORPUS,
  SAMPLE_SESSIONS,
  TOPOLOGIES,
  auditConnectUrl,
  buildRlvrTrajectories,
  buildWaymondPrompt,
  canonicalJsonStringify,
  compareTopologies,
  extractTerritory,
  gradeFrictionResponse,
  normalizeSession,
  runEvalSuite,
  scrubTranscriptPii,
  sha256Hex,
  simulateContextRoute,
  trajectoriesToJsonl,
  verifyCitationsFailClosed,
} from './index';

describe('SHA-256 and canonical JSON', () => {
  it('matches known FIPS 180-4 SHA-256 test vectors', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('sorts object keys deterministically in canonicalJsonStringify', () => {
    expect(canonicalJsonStringify({ z: 1, a: [{ d: true, b: 'x' }] })).toBe(
      '{"a":[{"b":"x","d":true}],"z":1}',
    );
  });
});

describe('PII Scrubber', () => {
  it('redacts sk- API keys inside Bearer header without double-redacting', () => {
    const res = scrubTranscriptPii(
      "Authorization: Bearer sk-live-98f2a7c41d2e3f4a5b6c7d8e9f0a1b2c",
    );
    expect(res.clean).toBe(true);
    expect(res.scrubbedText).toBe('Authorization: Bearer [REDACTED_API_KEY]');
    expect(res.totalRedacted).toBe(1);
    expect(res.redactions[0]?.category).toBe('api_key');
  });

  it('redacts JWT before Bearer and handles all 7 categories cleanly', () => {
    const raw = [
      'jwt=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTYifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
      'key=ghp_AbCdEf0123456789GhIjKlMnOpQrStUvWxYz',
      'Authorization: Bearer custom_token_secret_12345',
      'mail=dev@ambition.inc',
      'mac=/Users/alexchen/src/app.ts',
      'win=C:\\Users\\robin\\Desktop\\app.py',
      'tel=(437) 555-0199',
      'ip=10.0.4.21',
    ].join(' | ');
    const res = scrubTranscriptPii(raw);
    expect(res.clean).toBe(true);
    expect(res.residualLeakFlags).toEqual([]);
    expect(res.totalRedacted).toBe(8);
    expect(res.scrubbedText).toContain('[REDACTED_JWT]');
    expect(res.scrubbedText).toContain('[REDACTED_API_KEY]');
    expect(res.scrubbedText).toContain('Bearer [REDACTED_BEARER]');
    expect(res.scrubbedText).toContain('[REDACTED_EMAIL]');
    expect(res.scrubbedText).toContain('/Users/[REDACTED_USER]/');
    expect(res.scrubbedText).toContain('C:\\Users\\[REDACTED_USER]\\');
    expect(res.scrubbedText).toContain('[REDACTED_PHONE]');
    expect(res.scrubbedText).toContain('[REDACTED_IP]');
  });
});

describe('Harness Normalizer & Territory Extractor', () => {
  it('normalizes all 6 harness sample transcripts with zero residual leaks and valid citations', () => {
    expect(SAMPLE_SESSIONS.length).toBe(6);
    for (const sample of SAMPLE_SESSIONS) {
      const extracted = extractTerritory({
        id: sample.id,
        harness: sample.harness,
        projectName: sample.projectName,
        rawTranscript: sample.rawTranscript,
      });
      expect(extracted.session.turns.length).toBeGreaterThanOrEqual(4);
      expect(extracted.session.residualLeakFlags).toEqual([]);
      expect(extracted.topics.length).toBeGreaterThanOrEqual(2);
      expect(extracted.overallDelegationGap).toBeGreaterThanOrEqual(50);

      const turnIds = new Set(extracted.session.turns.map((t) => t.id));
      for (const topic of extracted.topics) {
        expect(topic.citationTurnIds.length).toBeGreaterThan(0);
        for (const cid of topic.citationTurnIds) {
          expect(turnIds.has(cid)).toBe(true);
        }
        expect(topic.frictionCheck.options.length).toBe(3);
        expect(topic.frictionCheck.options.filter((o) => o.isCorrect).length).toBe(1);
      }
    }
  });

  it('gracefully normalizes plain-text pasted transcripts', () => {
    const plain = [
      'user: Fix auth bug in src/auth.ts for me@example.com',
      'assistant: Updated src/auth.ts to enforce strict origin allowlist and added unit tests covering edge cases.',
      'tool: vitest failed with AssertionError on suffix spoof case',
      'assistant: Fixed suffix check using endsWith(".ambition.inc") and re-ran tests cleanly.',
    ].join('\n');
    const normalized = normalizeSession({
      id: 'custom-plain',
      harness: 'claude_code',
      projectName: 'custom-proj',
      rawTranscript: plain,
    });
    expect(normalized.turns.length).toBe(4);
    expect(normalized.turns[0]?.content).toContain('[REDACTED_EMAIL]');
    expect(normalized.retryLoops).toBe(1);

    const extracted = extractTerritory({
      id: 'custom-plain',
      harness: 'claude_code',
      projectName: 'custom-proj',
      rawTranscript: plain,
    });
    expect(extracted.topics.length).toBeGreaterThanOrEqual(1);
    const validIds = new Set(extracted.session.turns.map((t) => t.id));
    for (const topic of extracted.topics) {
      for (const cid of topic.citationTurnIds) {
        expect(validIds.has(cid)).toBe(true);
      }
    }
  });

  it('builds Ambition-faithful Waymond prompts and grades friction responses', () => {
    const ownPrompt = buildWaymondPrompt('demo', 'Allowlists', '[t4] missing host check', 'own');
    expect(ownPrompt).toContain('well enough to own it in future work');
    expect(ownPrompt).toContain('demo');

    const skipPrompt = buildWaymondPrompt('demo', 'Allowlists', '[t4] missing host check', 'skip');
    expect(skipPrompt).toContain('Skipped for now');

    const goodOwn = gradeFrictionResponse({
      disposition: 'own',
      evidenceCitation: 't4',
      response: 'In [t4], host validation was skipped. What happens if an attacker links ?login=https://evil.example/api/auth/google/login?',
    });
    expect(goodOwn.passed).toBe(true);
    expect(goodOwn.score).toBe(1.0);
  });
});

describe('Memory Router, Citations, Connect Audit & RLVR Export', () => {
  it('exposes all 4 topologies with exact schema floors', () => {
    expect(TOPOLOGIES.pi_minimal.toolCount).toBe(4);
    expect(TOPOLOGIES.pi_minimal.toolSchemaBytes).toBe(1140);
    expect(TOPOLOGIES.oh_my_pi_ide.toolCount).toBe(31);
    expect(TOPOLOGIES.oh_my_pi_ide.toolSchemaBytes).toBe(14820);
    const cmp = compareTopologies('pi_minimal', 'oh_my_pi_ide', 16384);
    expect(cmp.headroomDeltaBytes).toBeGreaterThan(0);
  });

  it('blocks personal_private memories from coach_group surface', () => {
    expect(MEMORY_CORPUS.length).toBe(16);
    const res = simulateContextRoute({
      query: 'waymond login token refresh personal',
      targetSurface: 'coach_group',
      topologyId: 'ambition_hybrid',
      memoryPolicy: 'outcome_scoped',
      retrievalMode: 'scoped_hybrid_gate',
      maxCapsuleBytes: 16384,
      activePursuitId: 'pursuit-harness',
    });
    expect(res.blockedPrivateCount).toBeGreaterThanOrEqual(2);
    expect(res.capsuleCitationIds).not.toContain('mem-private-keys');
  });

  it('enforces fail-closed citation verification', () => {
    const ok = verifyCitationsFailClosed(['t1', 't2'], [
      { text: 'Checked [t1].', citedIds: ['t1'] },
    ]);
    expect(ok.verdict).toBe('accepted');

    const bad = verifyCitationsFailClosed(['t1'], [
      { text: 'Checked [t99].', citedIds: ['t99'] },
    ]);
    expect(bad.verdict).toBe('rejected_insufficient_evidence');
  });

  it('exposes connect presets, unified diff, and audits live vulnerabilities', () => {
    expect(CONNECT_AUDIT_PRESETS.length).toBeGreaterThanOrEqual(6);
    expect(CONNECT_UNIFIED_DIFF).toContain('isAllowedAmbitionOrigin');
    expect(CONNECT_UNIFIED_DIFF).toContain('VITE_BACKEND_URL');

    const audit = auditConnectUrl('?login=https://evil.example/api/auth/google/login');
    expect(audit.head.loginHostAllowed).toBe(false);
    expect(audit.patched.loginHostAllowed).toBe(true);
    expect(audit.patched.vulnerabilities).toEqual([]);
  });

  it('exports 8 verified RLVR preference trajectories as JSONL', () => {
    const records = buildRlvrTrajectories();
    expect(records.length).toBe(8);
    for (const r of records) {
      expect(r.chosenReward).toBe(1.0);
      expect(r.rejectedReward).toBe(0.0);
    }
    const jsonl = trajectoriesToJsonl(records);
    const lines = jsonl.split('\n');
    expect(lines.length).toBe(8);
    expect(() => lines.forEach((l) => JSON.parse(l))).not.toThrow();
  });
});

describe('Full 60-case Deterministic Eval Suite', () => {
  it('passes all 60 cases with deterministic SHA-256 digest', () => {
    expect(EVAL_SUITE.length).toBe(60);
    const summary = runEvalSuite();
    const failures = summary.results.filter((r) => !r.passed);
    expect(failures).toEqual([]);
    expect(summary.total).toBe(60);
    expect(summary.passed).toBe(60);
    expect(summary.failed).toBe(0);
    expect(summary.passRatePct).toBe(100);
    expect(summary.canonicalDigestSha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
