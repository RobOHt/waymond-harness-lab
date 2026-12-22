import type { CitationClaim, CitationVerificationResult } from './types';

export const MAX_GROUNDED_CLAIMS = 4;
export const MAX_CLAIM_CHARS = 280;

export function verifyCitationsFailClosed(
  allowedIds: string[],
  claims: CitationClaim[],
): CitationVerificationResult {
  const allowedSet = new Set(allowedIds);
  const violations: string[] = [];
  let validClaimCount = 0;

  if (claims.length === 0) {
    violations.push('Claim list is empty; cannot accept an ungrounded response');
  }

  if (claims.length > MAX_GROUNDED_CLAIMS) {
    violations.push(
      `Exceeds maximum ${MAX_GROUNDED_CLAIMS} claims per grounded response (got ${claims.length})`,
    );
  }

  claims.forEach((claim, index) => {
    const label = `Claim #${index + 1}`;
    let claimValid = true;
    const text = claim.text ?? '';

    if (text.trim().length === 0) {
      violations.push(`${label}: Claim is blank`);
      claimValid = false;
    }

    if (text.length > MAX_CLAIM_CHARS) {
      violations.push(
        `${label}: Claim is oversized (>${MAX_CLAIM_CHARS} chars: ${text.length})`,
      );
      claimValid = false;
    }

    const uniqueIds = Array.from(
      new Set((claim.citedIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0)),
    );

    if (uniqueIds.length === 0) {
      violations.push(`${label}: Claim is uncited`);
      claimValid = false;
    } else {
      for (const id of uniqueIds) {
        if (!allowedSet.has(id)) {
          violations.push(`${label}: Cites out-of-session ID: ${id}`);
          claimValid = false;
        }
      }
    }

    if (claimValid) {
      validClaimCount += 1;
    }
  });

  return {
    verdict: violations.length === 0 ? 'accepted' : 'rejected_insufficient_evidence',
    validClaimCount,
    violations,
  };
}
