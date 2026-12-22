import type { ConnectAuditResult } from './types';

export const DEFAULT_BACKEND_CONFIG_URL = 'https://api-production.ambition.inc';
const HEAD_HARDCODED_LOGIN_FALLBACK = 'https://api.ambition.inc/api/auth/google/login';
const DEAD_NXDOMAIN_HOST = 'api.ambition.inc';

export const CONNECT_AUDIT_PRESETS: Array<{
  id: string;
  label: string;
  query: string;
  note: string;
}> = [
  {
    id: 'bare-visit',
    label: 'Bare /connect.html visit (NXDOMAIN)',
    query: '',
    note: 'Reproduces live production bug: HEAD falls back to dead api.ambition.inc (NXDOMAIN) instead of __AMBITION_CONFIG__.VITE_BACKEND_URL.',
  },
  {
    id: 'external-open-redirect',
    label: 'External ?login= open redirect',
    query: '?login=https://evil.example/api/auth/google/login',
    note: 'Live connect-WhxCqenW.js L(search) omitted the ambition.inc hostname check that R(search) and B(search) enforce.',
  },
  {
    id: 'suffix-spoof',
    label: 'Suffix-spoofed evil-ambition.inc',
    query: '?login=https://evil-ambition.inc/api/auth/google/login',
    note: 'Tests boundary check: hostname.endsWith(".ambition.inc") rejects evil-ambition.inc cleanly.',
  },
  {
    id: 'valid-prod-login',
    label: 'Valid api-production OAuth login',
    query: '?login=https://api-production.ambition.inc/api/auth/google/login?state=abc',
    note: 'Legitimate production OAuth flow passes host, pathname, and DNS checks in patched validator.',
  },
  {
    id: 'localhost-dev',
    label: 'Localhost HTTP dev login',
    query: '?login=http://localhost:8000/api/auth/google/login',
    note: 'Preserves local http://localhost developer OAuth workflow while still rejecting arbitrary HTTP hosts.',
  },
  {
    id: 'valid-mcp-resume-consent',
    label: 'Valid MCP ?resume= + ?consent=',
    query:
      '?resume=https://api-production.ambition.inc/api/mcp/oauth/authorize?client_id=claude&consent=https://api-production.ambition.inc/api/mcp/oauth/decision&consent_token=tok_123&client_name=Claude',
    note: 'Verifies parity across L(search), R(search), and B(search) for full MCP OAuth connector resume + consent.',
  },
  {
    id: 'wrong-pathname',
    label: 'Valid host, non-login pathname',
    query: '?login=https://api-production.ambition.inc/api/admin/delete',
    note: 'Ensures pathname === "/api/auth/google/login" is strictly enforced even on allowed Ambition origins.',
  },
];

export const CONNECT_UNIFIED_DIFF = `--- a/src/connect/main.tsx
+++ b/src/connect/main.tsx
@@ -12,24 +12,41 @@
-const V = "https://api.ambition.inc/api/auth/google/login";
+function isAllowedAmbitionOrigin(url: URL): boolean {
+  const host = url.hostname.toLowerCase();
+  if (host === "api.ambition.inc") return false; // Retired NXDOMAIN host
+  if (url.protocol === "https:") {
+    return host === "ambition.inc" || host.endsWith(".ambition.inc");
+  }
+  return url.protocol === "http:" && (host === "localhost" || host === "127.0.0.1");
+}
+
+function resolveBackendLoginFallback(): string {
+  const configured =
+    (globalThis as { __AMBITION_CONFIG__?: { VITE_BACKEND_URL?: string } })
+      .__AMBITION_CONFIG__?.VITE_BACKEND_URL ?? "https://api-production.ambition.inc";
+  try {
+    const base = new URL(configured);
+    if (isAllowedAmbitionOrigin(base)) {
+      return \`\${base.origin}/api/auth/google/login\`;
+    }
+  } catch {
+    // fall through to canonical production origin
+  }
+  return "https://api-production.ambition.inc/api/auth/google/login";
+}
+
+const V = resolveBackendLoginFallback();
 
 function L(search: string): string {
   const raw = new URLSearchParams(search).get("login");
   if (!raw) return V;
   try {
     const url = new URL(raw);
-    const okProto =
-      url.protocol === "https:" ||
-      (url.protocol === "http:" &&
-        (url.hostname === "localhost" || url.hostname === "127.0.0.1"));
-    if (okProto && url.pathname === "/api/auth/google/login") {
+    if (isAllowedAmbitionOrigin(url) && url.pathname === "/api/auth/google/login") {
       return url.toString();
     }
   } catch {
     // ignore malformed ?login=
   }
   return V;
 }
--- a/src/app/bootAuth.ts
+++ b/src/app/bootAuth.ts
@@ -4,7 +4,11 @@
 export async function hydrateInitialProfile(hasSessionCookie: boolean) {
+  // Avoid firing unauthenticated GET /api/profile 401 console errors on / and /g/:slug
+  if (!hasSessionCookie) {
+    return null;
+  }
   const res = await fetch(\`\${getBackendUrl()}/api/profile\`, { credentials: "include" });
   return res.ok ? res.json() : null;
 }
`;

function isAllowedAmbitionOrigin(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (url.protocol === 'https:') {
    return host === 'ambition.inc' || host.endsWith('.ambition.inc');
  }
  if (url.protocol === 'http:') {
    return host === 'localhost' || host === '127.0.0.1';
  }
  return false;
}

function isLoginDnsValid(url: URL): boolean {
  return url.hostname.toLowerCase() !== DEAD_NXDOMAIN_HOST;
}

function tryParseUrl(raw: string | null): URL | null {
  if (!raw || raw.trim().length === 0) return null;
  try {
    return new URL(raw.trim());
  } catch {
    return null;
  }
}

function resolvePatchedFallback(backendConfigUrl: string): string {
  const parsed = tryParseUrl(backendConfigUrl);
  if (parsed && isAllowedAmbitionOrigin(parsed) && isLoginDnsValid(parsed)) {
    return `${parsed.origin}/api/auth/google/login`;
  }
  return `${DEFAULT_BACKEND_CONFIG_URL}/api/auth/google/login`;
}

function parseQueryParams(query: string): URLSearchParams {
  const clean = query.startsWith('?') ? query.slice(1) : query;
  return new URLSearchParams(clean);
}

function resolveHeadLogin(params: URLSearchParams): string {
  const parsed = tryParseUrl(params.get('login'));
  if (parsed) {
    const okProto =
      parsed.protocol === 'https:' ||
      (parsed.protocol === 'http:' &&
        (parsed.hostname.toLowerCase() === 'localhost' ||
          parsed.hostname.toLowerCase() === '127.0.0.1'));
    // Faithful reproduction of live connect-WhxCqenW.js bug: omits hostname allowlist check
    if (okProto && parsed.pathname === '/api/auth/google/login') {
      return parsed.toString();
    }
  }
  return HEAD_HARDCODED_LOGIN_FALLBACK;
}

function resolvePatchedLogin(params: URLSearchParams, fallbackHref: string): string {
  const parsed = tryParseUrl(params.get('login'));
  if (
    parsed &&
    isAllowedAmbitionOrigin(parsed) &&
    isLoginDnsValid(parsed) &&
    parsed.pathname === '/api/auth/google/login'
  ) {
    return parsed.toString();
  }
  return fallbackHref;
}

function resolveResume(params: URLSearchParams, rejectNxdomain: boolean): string | null {
  const parsed = tryParseUrl(params.get('resume'));
  if (!parsed) return null;
  if (!isAllowedAmbitionOrigin(parsed)) return null;
  if (rejectNxdomain && !isLoginDnsValid(parsed)) return null;
  if (parsed.pathname !== '/api/mcp/oauth/authorize') return null;
  return `/?connector_resume=${encodeURIComponent(parsed.toString())}`;
}

function isConsentValid(params: URLSearchParams, rejectNxdomain: boolean): boolean {
  const parsed = tryParseUrl(params.get('consent'));
  const token = params.get('consent_token')?.trim() ?? '';
  if (!parsed || token.length === 0) return false;
  if (!isAllowedAmbitionOrigin(parsed)) return false;
  if (rejectNxdomain && !isLoginDnsValid(parsed)) return false;
  return parsed.pathname === '/api/mcp/oauth/decision';
}

export function auditConnectUrl(
  query: string,
  backendConfigUrl: string = DEFAULT_BACKEND_CONFIG_URL,
): ConnectAuditResult {
  const params = parseQueryParams(query);
  const patchedFallback = resolvePatchedFallback(backendConfigUrl);

  const headLoginHref = resolveHeadLogin(params);
  const headLoginUrl = new URL(headLoginHref);
  const headHostAllowed = isAllowedAmbitionOrigin(headLoginUrl);
  const headDnsValid = isLoginDnsValid(headLoginUrl);
  const headResumeHref = resolveResume(params, false);
  const headConsentValid = isConsentValid(params, false);
  const headVulns: string[] = [];
  if (!headHostAllowed) {
    headVulns.push(
      `Open redirect: ?login= accepted external host "${headLoginUrl.hostname}" (missing ambition.inc allowlist in L(search))`,
    );
  }
  if (!headDnsValid) {
    headVulns.push(
      'Broken OAuth fallback: hardcoded V points to NXDOMAIN host api.ambition.inc instead of __AMBITION_CONFIG__.VITE_BACKEND_URL',
    );
  }

  const patchedLoginHref = resolvePatchedLogin(params, patchedFallback);
  const patchedLoginUrl = new URL(patchedLoginHref);
  const patchedHostAllowed = isAllowedAmbitionOrigin(patchedLoginUrl);
  const patchedDnsValid = isLoginDnsValid(patchedLoginUrl);
  const patchedResumeHref = resolveResume(params, true);
  const patchedConsentValid = isConsentValid(params, true);
  const patchedVulns: string[] = [];
  if (!patchedHostAllowed) {
    patchedVulns.push(`External login host rejected failed: ${patchedLoginUrl.hostname}`);
  }
  if (!patchedDnsValid) {
    patchedVulns.push(`NXDOMAIN login host: ${patchedLoginUrl.hostname}`);
  }

  return {
    query,
    backendConfigUrl,
    head: {
      loginHref: headLoginHref,
      loginHostAllowed: headHostAllowed,
      loginDnsValid: headDnsValid,
      resumeHref: headResumeHref,
      consentValid: headConsentValid,
      vulnerabilities: headVulns,
    },
    patched: {
      loginHref: patchedLoginHref,
      loginHostAllowed: patchedHostAllowed,
      loginDnsValid: patchedDnsValid,
      resumeHref: patchedResumeHref,
      consentValid: patchedConsentValid,
      vulnerabilities: patchedVulns,
    },
  };
}
