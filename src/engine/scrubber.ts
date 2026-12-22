import type { RedactionCategory, RedactionSpan, ScrubResult } from './types';

interface ScrubRule {
  category: RedactionCategory;
  pattern: RegExp;
  replace: (match: string, ...groups: string[]) => { replacement: string; skipped?: boolean };
}

const JWT_RE = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const API_KEY_RE =
  /(?:sk-(?:(?:live|proj|test)-)?[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,})/g;
const BEARER_RE = /(Bearer\s+)([A-Za-z0-9._-]{12,})/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const POSIX_HOME_RE = /(\/Users\/|\/home\/)([A-Za-z0-9._-]+)(\/)/g;
const WIN_HOME_RE = /([A-Za-z]:\\{1,2}Users\\{1,2})([A-Za-z0-9._-]+)(\\{1,2})/g;
const PHONE_RE = /(?:\(\d{3}\)\s*|\b\d{3}-)\d{3}-\d{4}\b/g;
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;

const SCRUB_RULES: ScrubRule[] = [
  {
    category: 'jwt',
    pattern: JWT_RE,
    replace: () => ({ replacement: '[REDACTED_JWT]' }),
  },
  {
    category: 'api_key',
    pattern: API_KEY_RE,
    replace: () => ({ replacement: '[REDACTED_API_KEY]' }),
  },
  {
    category: 'bearer_token',
    pattern: BEARER_RE,
    replace: (_match, prefix, token) => {
      if (token.startsWith('[REDACTED_')) {
        return { replacement: `${prefix}${token}`, skipped: true };
      }
      return { replacement: `${prefix}[REDACTED_BEARER]` };
    },
  },
  {
    category: 'email',
    pattern: EMAIL_RE,
    replace: () => ({ replacement: '[REDACTED_EMAIL]' }),
  },
  {
    category: 'home_path',
    pattern: POSIX_HOME_RE,
    replace: (_match, prefix, _user, suffix) => ({
      replacement: `${prefix}[REDACTED_USER]${suffix}`,
    }),
  },
  {
    category: 'home_path',
    pattern: WIN_HOME_RE,
    replace: (_match, prefix, _user, suffix) => ({
      replacement: `${prefix}[REDACTED_USER]${suffix}`,
    }),
  },
  {
    category: 'phone',
    pattern: PHONE_RE,
    replace: () => ({ replacement: '[REDACTED_PHONE]' }),
  },
  {
    category: 'ip_address',
    pattern: IPV4_RE,
    replace: () => ({ replacement: '[REDACTED_IP]' }),
  },
];

const RESIDUAL_CHECKS: Array<{ flag: string; pattern: RegExp }> = [
  { flag: 'residual_jwt', pattern: /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/ },
  {
    flag: 'residual_api_key',
    pattern: /(?:sk-(?:(?:live|proj|test)-)?[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,})/,
  },
  { flag: 'residual_bearer_token', pattern: /Bearer\s+[A-Za-z0-9._-]{12,}/ },
  { flag: 'residual_email', pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
  { flag: 'residual_home_path', pattern: /(?:\/Users\/|\/home\/)[A-Za-z0-9._-]+\// },
  { flag: 'residual_home_path', pattern: /[A-Za-z]:\\{1,2}Users\\{1,2}[A-Za-z0-9._-]+\\{1,2}/ },
  { flag: 'residual_phone', pattern: /(?:\(\d{3}\)\s*|\b\d{3}-)\d{3}-\d{4}\b/ },
  { flag: 'residual_ip_address', pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/ },
];

export function scrubTranscriptPii(text: string): ScrubResult {
  let scrubbedText = text;
  const spanOrder: string[] = [];
  const spanMap = new Map<string, RedactionSpan>();

  for (const rule of SCRUB_RULES) {
    const regex = new RegExp(rule.pattern.source, rule.pattern.flags);
    scrubbedText = scrubbedText.replace(regex, (match: string, ...args: unknown[]) => {
      const groups = args.filter((a): a is string => typeof a === 'string');
      // Last two args of String.prototype.replace are offset (number) and full string (string).
      // Strip the trailing full input string from groups.
      const captureGroups = groups.slice(0, Math.max(0, groups.length - 1));
      const { replacement, skipped } = rule.replace(match, ...captureGroups);
      if (skipped || replacement === match) {
        return match;
      }
      const key = `${rule.category}\0${match}\0${replacement}`;
      const existing = spanMap.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        spanOrder.push(key);
        spanMap.set(key, {
          category: rule.category,
          original: match,
          replacement,
          count: 1,
        });
      }
      return replacement;
    });
  }

  const redactions = spanOrder.map((key) => spanMap.get(key)!);
  const totalRedacted = redactions.reduce((acc, span) => acc + span.count, 0);

  const residualLeakFlags: string[] = [];
  for (const check of RESIDUAL_CHECKS) {
    if (check.pattern.test(scrubbedText) && !residualLeakFlags.includes(check.flag)) {
      residualLeakFlags.push(check.flag);
    }
  }

  return {
    scrubbedText,
    redactions,
    totalRedacted,
    residualLeakFlags,
    clean: residualLeakFlags.length === 0,
  };
}
