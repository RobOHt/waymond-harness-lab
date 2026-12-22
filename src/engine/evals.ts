import { verifyCitationsFailClosed } from './citations';
import { auditConnectUrl } from './connectAudit';
import { EVAL_SUITE, SAMPLE_SESSIONS } from './data';
import { buildWaymondPrompt, extractTerritory, gradeFrictionResponse } from './harness';
import { compareTopologies, simulateContextRoute } from './memoryRouter';
import { scrubTranscriptPii } from './scrubber';
import { canonicalJsonStringify, sha256Hex } from './sha256';
import type {
  AgentSurface,
  CitationClaim,
  Disposition,
  EvalCaseResult,
  EvalCaseSpec,
  EvalSuiteId,
  EvalSuiteSummary,
  HarnessTopologyId,
  MemoryPolicy,
  RetrievalMode,
} from './types';

function roundHalfUp(value: number): number {
  return Math.floor(value + 0.5);
}

function runSingleEval(spec: EvalCaseSpec): EvalCaseResult {
  const input = spec.input;
  const expected = spec.expected;
  const kind = String(input.kind ?? '');

  if (kind === 'route') {
    const res = simulateContextRoute({
      query: String(input.query ?? ''),
      targetSurface: input.targetSurface as AgentSurface,
      topologyId: input.topologyId as HarnessTopologyId,
      memoryPolicy: input.memoryPolicy as MemoryPolicy,
      retrievalMode: input.retrievalMode as RetrievalMode,
      maxCapsuleBytes: Number(input.maxCapsuleBytes ?? 16384),
      activePursuitId: String(input.activePursuitId ?? ''),
      appFilter: typeof input.appFilter === 'string' ? input.appFilter : undefined,
      domainFilter: typeof input.domainFilter === 'string' ? input.domainFilter : undefined,
    });

    const topId = res.selectedHits[0]?.item.id ?? null;
    const checks: Array<{ ok: boolean; note: string }> = [];

    if ('status' in expected) {
      checks.push({
        ok: res.status === expected.status,
        note: `status=${res.status} (exp ${String(expected.status)})`,
      });
    }
    if ('topId' in expected) {
      checks.push({
        ok: topId === expected.topId,
        note: `topId=${topId ?? 'null'} (exp ${String(expected.topId)})`,
      });
    }
    if ('minPruned' in expected) {
      const minP = Number(expected.minPruned);
      checks.push({
        ok: res.prunedOutcomeCount >= minP,
        note: `pruned=${res.prunedOutcomeCount} (>=${minP})`,
      });
    }
    if ('allMatchApp' in expected) {
      const wantApp = String(expected.allMatchApp).toLowerCase();
      const ok =
        res.selectedHits.length > 0 &&
        res.selectedHits.every((h) => h.item.app.toLowerCase() === wantApp);
      checks.push({ ok, note: `allMatchApp=${wantApp}` });
    }
    if ('maxBytesRespected' in expected) {
      const limit = Number(input.maxCapsuleBytes);
      const ok = res.budget.capsuleBytes <= limit && res.selectedHits.length > 0;
      checks.push({ ok, note: `bytes=${res.budget.capsuleBytes}<=${limit}` });
    }
    if ('blockedPrivateMin' in expected) {
      const minB = Number(expected.blockedPrivateMin);
      checks.push({
        ok: res.blockedPrivateCount >= minB,
        note: `blockedPrivate=${res.blockedPrivateCount} (>=${minB})`,
      });
    }
    if ('blockedPrivateExact' in expected) {
      const exactB = Number(expected.blockedPrivateExact);
      checks.push({
        ok: res.blockedPrivateCount === exactB,
        note: `blockedPrivate=${res.blockedPrivateCount} (==${exactB})`,
      });
    }
    if ('mustExcludeId' in expected) {
      const excl = String(expected.mustExcludeId);
      const ok = !res.capsuleCitationIds.includes(excl);
      checks.push({ ok, note: `excluded(${excl})=${ok}` });
    }

    const passed = checks.every((c) => c.ok);
    const actualSummary = `status=${res.status};top=${topId ?? 'none'};hits=${res.selectedHits.length};bytes=${res.budget.capsuleBytes}/${Number(input.maxCapsuleBytes)};blocked=${res.blockedPrivateCount};pruned=${res.prunedOutcomeCount}`;
    return {
      id: spec.id,
      suite: spec.suite,
      title: spec.title,
      passed,
      expectedSummary: JSON.stringify(expected),
      actualSummary,
      details: checks.map((c) => c.note).join('; '),
    };
  }

  if (kind === 'topology_compare') {
    const cmp = compareTopologies(
      input.left as HarnessTopologyId,
      input.right as HarnessTopologyId,
      Number(input.maxCapsuleBytes ?? 16384),
    );
    const leftGreater = cmp.headroomDeltaBytes > 0;
    const passed = leftGreater === Boolean(expected.leftHeadroomGreater);
    const actualSummary = `left=${cmp.left.headroomBytes}B;right=${cmp.right.headroomBytes}B;delta=${cmp.headroomDeltaBytes}B`;
    return {
      id: spec.id,
      suite: spec.suite,
      title: spec.title,
      passed,
      expectedSummary: JSON.stringify(expected),
      actualSummary,
      details: `headroomDeltaBytes=${cmp.headroomDeltaBytes}`,
    };
  }

  if (kind === 'citation') {
    const allowedIds = (input.allowedIds as string[]) ?? [];
    const claims = (input.claims as CitationClaim[]) ?? [];
    const res = verifyCitationsFailClosed(allowedIds, claims);
    const checks: Array<{ ok: boolean; note: string }> = [];

    if ('verdict' in expected) {
      checks.push({
        ok: res.verdict === expected.verdict,
        note: `verdict=${res.verdict}`,
      });
    }
    if ('violationContains' in expected) {
      const needle = String(expected.violationContains).toLowerCase();
      const joined = res.violations.join(' | ').toLowerCase();
      checks.push({
        ok: joined.includes(needle),
        note: `violationContains(${needle})=${joined.includes(needle)}`,
      });
    }

    const passed = checks.every((c) => c.ok);
    const actualSummary = `verdict=${res.verdict};valid=${res.validClaimCount};violations=${res.violations.length}`;
    return {
      id: spec.id,
      suite: spec.suite,
      title: spec.title,
      passed,
      expectedSummary: JSON.stringify(expected),
      actualSummary,
      details: res.violations.length > 0 ? res.violations.join(' | ') : 'All claims verified',
    };
  }

  if (kind === 'friction_prompt') {
    const projectName = String(input.projectName ?? '');
    const topicTitle = String(input.topicTitle ?? '');
    const evidence = String(input.evidence ?? '');
    const disposition = input.disposition as Disposition;
    const prompt = buildWaymondPrompt(projectName, topicTitle, evidence, disposition);
    const grounded = prompt.includes(projectName) && prompt.includes(evidence);
    const containsNeedle =
      'contains' in expected ? prompt.includes(String(expected.contains)) : true;
    const passed =
      containsNeedle && ('grounded' in expected ? grounded === Boolean(expected.grounded) : true);
    const actualSummary = `grounded=${grounded};len=${prompt.length}`;
    return {
      id: spec.id,
      suite: spec.suite,
      title: spec.title,
      passed,
      expectedSummary: JSON.stringify(expected),
      actualSummary,
      details: `contains=${containsNeedle}; grounded=${grounded}`,
    };
  }

  if (kind === 'friction_grade') {
    const res = gradeFrictionResponse({
      disposition: input.disposition as Disposition,
      evidenceCitation: String(input.evidenceCitation ?? ''),
      response: String(input.response ?? ''),
    });
    let passed = res.passed === Boolean(expected.passed);
    if ('reasonContains' in expected) {
      const needle = String(expected.reasonContains).toLowerCase();
      passed = passed && res.reason.toLowerCase().includes(needle);
    }
    const actualSummary = `passed=${res.passed};score=${res.score.toFixed(2)}`;
    return {
      id: spec.id,
      suite: spec.suite,
      title: spec.title,
      passed,
      expectedSummary: JSON.stringify(expected),
      actualSummary,
      details: res.reason,
    };
  }

  if (kind === 'extract_session') {
    const sessionId = String(input.sessionId ?? '');
    const sample = SAMPLE_SESSIONS.find((s) => s.id === sessionId);
    if (!sample) {
      return {
        id: spec.id,
        suite: spec.suite,
        title: spec.title,
        passed: false,
        expectedSummary: JSON.stringify(expected),
        actualSummary: `missing_session=${sessionId}`,
        details: `Sample session not found: ${sessionId}`,
      };
    }

    const res = extractTerritory({
      id: sample.id,
      harness: sample.harness,
      projectName: sample.projectName,
      rawTranscript: sample.rawTranscript,
    });
    const turnIds = new Set(res.session.turns.map((t) => t.id));
    const allCitationsValid =
      res.topics.length > 0 &&
      res.topics.every(
        (topic) =>
          topic.citationTurnIds.length > 0 &&
          topic.citationTurnIds.every((cid) => turnIds.has(cid)),
      );
    const cleanScrub = res.session.residualLeakFlags.length === 0;

    let passed = true;
    if ('minTopics' in expected) {
      passed = passed && res.topics.length >= Number(expected.minTopics);
    }
    if ('minGapScore' in expected) {
      passed = passed && res.overallDelegationGap >= Number(expected.minGapScore);
    }
    if ('allCitationsValid' in expected) {
      passed = passed && allCitationsValid === Boolean(expected.allCitationsValid);
    }
    if ('cleanScrub' in expected) {
      passed = passed && cleanScrub === Boolean(expected.cleanScrub);
    }

    const actualSummary = `topics=${res.topics.length};gap=${res.overallDelegationGap};citationsValid=${allCitationsValid};clean=${cleanScrub}`;
    return {
      id: spec.id,
      suite: spec.suite,
      title: spec.title,
      passed,
      expectedSummary: JSON.stringify(expected),
      actualSummary,
      details: `turns=${res.session.turns.length}; topics=${res.topics.map((t) => t.title).join(', ')}`,
    };
  }

  if (kind === 'scrub') {
    const res = scrubTranscriptPii(String(input.text ?? ''));
    const mustContain = String(expected.mustContain ?? '');
    const mustNotContain = String(expected.mustNotContain ?? '');
    const hasMarker = mustContain.length === 0 || res.scrubbedText.includes(mustContain);
    const hasLeak = mustNotContain.length > 0 && res.scrubbedText.includes(mustNotContain);
    const passed = res.clean === Boolean(expected.clean) && hasMarker && !hasLeak;
    const actualSummary = `clean=${res.clean};redacted=${res.totalRedacted};hasMarker=${hasMarker};leaked=${hasLeak}`;
    return {
      id: spec.id,
      suite: spec.suite,
      title: spec.title,
      passed,
      expectedSummary: JSON.stringify(expected),
      actualSummary,
      details: res.scrubbedText,
    };
  }

  if (kind === 'scrub_all_samples') {
    let allClean = true;
    let totalRedacted = 0;
    for (const sample of SAMPLE_SESSIONS) {
      const res = scrubTranscriptPii(sample.rawTranscript);
      if (!res.clean) allClean = false;
      totalRedacted += res.totalRedacted;
    }
    const minTotal = Number(expected.minTotalRedacted ?? 0);
    const passed = allClean === Boolean(expected.allClean) && totalRedacted >= minTotal;
    const actualSummary = `allClean=${allClean};totalRedacted=${totalRedacted};sessions=${SAMPLE_SESSIONS.length}`;
    return {
      id: spec.id,
      suite: spec.suite,
      title: spec.title,
      passed,
      expectedSummary: JSON.stringify(expected),
      actualSummary,
      details: `Scrubbed ${SAMPLE_SESSIONS.length} sample sessions (${totalRedacted} redactions, allClean=${allClean})`,
    };
  }

  if (kind === 'connect_audit') {
    const res = auditConnectUrl(
      String(input.query ?? ''),
      typeof input.backendConfigUrl === 'string' ? input.backendConfigUrl : undefined,
    );
    const checks: Array<{ ok: boolean; note: string }> = [];

    if ('headDnsValid' in expected) {
      checks.push({
        ok: res.head.loginDnsValid === Boolean(expected.headDnsValid),
        note: `headDnsValid=${res.head.loginDnsValid}`,
      });
    }
    if ('patchedDnsValid' in expected) {
      checks.push({
        ok: res.patched.loginDnsValid === Boolean(expected.patchedDnsValid),
        note: `patchedDnsValid=${res.patched.loginDnsValid}`,
      });
    }
    if ('headHostAllowed' in expected) {
      checks.push({
        ok: res.head.loginHostAllowed === Boolean(expected.headHostAllowed),
        note: `headHostAllowed=${res.head.loginHostAllowed}`,
      });
    }
    if ('patchedHostAllowed' in expected) {
      checks.push({
        ok: res.patched.loginHostAllowed === Boolean(expected.patchedHostAllowed),
        note: `patchedHostAllowed=${res.patched.loginHostAllowed}`,
      });
    }
    if ('headLoginHref' in expected) {
      checks.push({
        ok: res.head.loginHref === String(expected.headLoginHref),
        note: `headLoginHref=${res.head.loginHref}`,
      });
    }
    if ('patchedLoginHref' in expected) {
      checks.push({
        ok: res.patched.loginHref === String(expected.patchedLoginHref),
        note: `patchedLoginHref=${res.patched.loginHref}`,
      });
    }
    if ('headResumeNull' in expected) {
      const isNull = res.head.resumeHref === null;
      checks.push({
        ok: isNull === Boolean(expected.headResumeNull),
        note: `headResumeNull=${isNull}`,
      });
    }
    if ('patchedResumeNull' in expected) {
      const isNull = res.patched.resumeHref === null;
      checks.push({
        ok: isNull === Boolean(expected.patchedResumeNull),
        note: `patchedResumeNull=${isNull}`,
      });
    }
    if ('headConsentValid' in expected) {
      checks.push({
        ok: res.head.consentValid === Boolean(expected.headConsentValid),
        note: `headConsentValid=${res.head.consentValid}`,
      });
    }
    if ('patchedConsentValid' in expected) {
      checks.push({
        ok: res.patched.consentValid === Boolean(expected.patchedConsentValid),
        note: `patchedConsentValid=${res.patched.consentValid}`,
      });
    }

    const passed = checks.every((c) => c.ok);
    const actualSummary = `headHost=${res.head.loginHostAllowed};headDns=${res.head.loginDnsValid};patchedHost=${res.patched.loginHostAllowed};patchedDns=${res.patched.loginDnsValid};patchedLogin=${res.patched.loginHref};resume=${res.patched.resumeHref !== null};consent=${res.patched.consentValid}`;
    return {
      id: spec.id,
      suite: spec.suite,
      title: spec.title,
      passed,
      expectedSummary: JSON.stringify(expected),
      actualSummary,
      details: checks.map((c) => c.note).join('; '),
    };
  }

  return {
    id: spec.id,
    suite: spec.suite,
    title: spec.title,
    passed: false,
    expectedSummary: JSON.stringify(expected),
    actualSummary: `unknown_kind=${kind}`,
    details: `Unsupported eval kind: ${kind}`,
  };
}

export function runEvalSuite(): EvalSuiteSummary {
  const results: EvalCaseResult[] = EVAL_SUITE.map((spec) => runSingleEval(spec));

  const bySuite: Record<EvalSuiteId, { total: number; passed: number }> = {
    'hard-negative-retrieval': { total: 0, passed: 0 },
    'fail-closed-citations': { total: 0, passed: 0 },
    'productive-friction': { total: 0, passed: 0 },
    'pii-and-boundary': { total: 0, passed: 0 },
    'live-ambition-regressions': { total: 0, passed: 0 },
  };

  let passedCount = 0;
  for (const r of results) {
    bySuite[r.suite].total += 1;
    if (r.passed) {
      bySuite[r.suite].passed += 1;
      passedCount += 1;
    }
  }

  const total = results.length;
  const failed = total - passedCount;
  const passRatePct = total === 0 ? 0 : roundHalfUp((passedCount * 1000) / total) / 10;

  const canonicalPayload = results.map((r) => ({
    id: r.id,
    passed: r.passed,
    actualSummary: r.actualSummary,
  }));
  const canonicalDigestSha256 = sha256Hex(canonicalJsonStringify(canonicalPayload));

  return {
    total,
    passed: passedCount,
    failed,
    passRatePct,
    bySuite,
    canonicalDigestSha256,
    results,
  };
}
