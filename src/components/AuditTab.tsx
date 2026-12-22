import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  FileCode2,
  Globe,
  Link2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { CONNECT_AUDIT_PRESETS, CONNECT_UNIFIED_DIFF, auditConnectUrl } from '../engine';

function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => false);
  }
  return Promise.resolve(false);
}

function classifyDiffLine(line: string): string {
  if (line.startsWith('@@')) return 'diff-line--hunk';
  if (line.startsWith('---') || line.startsWith('+++') || line.startsWith('diff ')) {
    return 'diff-line--meta';
  }
  if (line.startsWith('+')) return 'diff-line--add';
  if (line.startsWith('-')) return 'diff-line--del';
  return '';
}

export default function AuditTab() {
  const defaultPreset = CONNECT_AUDIT_PRESETS[0];
  const [query, setQuery] = useState<string>(defaultPreset?.query ?? '');
  const [backendConfigUrl, setBackendConfigUrl] = useState<string>(
    'https://api-production.ambition.inc'
  );
  const [copiedDiff, setCopiedDiff] = useState<boolean>(false);

  const audit = useMemo(
    () => auditConnectUrl(query, backendConfigUrl),
    [query, backendConfigUrl]
  );

  const diffLines = useMemo(() => CONNECT_UNIFIED_DIFF.split('\n'), []);

  const handleCopyDiff = async () => {
    await copyTextSafe(CONNECT_UNIFIED_DIFF);
    setCopiedDiff(true);
    window.setTimeout(() => setCopiedDiff(false), 1800);
  };

  return (
    <div className="workbench-stack" data-testid="audit-tab">
      {/* Live Production Field Report */}
      <section className="ed-card">
        <div className="ed-card-header" style={{ marginBottom: 6 }}>
          <div>
            <div className="eyebrow">01 / Live Production Field Report · 2026-12-22</div>
            <h2 className="ed-section-title">
              Auditing live <span className="mono" style={{ fontSize: 21 }}>ambition.inc</span> &amp;{' '}
              <span className="mono" style={{ fontSize: 21 }}>connect.html</span>
            </h2>
            <p className="ed-subtext">
              Reproducible findings observed while exercising{' '}
              <code>https://ambition.inc/</code>,{' '}
              <code>https://ambition.inc/g/friends-of-ambition</code>, and{' '}
              <code>https://ambition.inc/connect.html</code> (bundle{' '}
              <code>connect-WhxCqenW.js</code>) in a live browser session.
            </p>
          </div>
          <span className="stamp stamp--vermilion">
            <AlertTriangle size={13} />
            3 Live Findings
          </span>
        </div>

        <div className="findings-grid">
          <div className="finding-card">
            <div className="eyebrow" style={{ color: 'var(--accent-vermilion)' }}>
              Finding 01 · Broken OAuth Fallback
            </div>
            <strong style={{ fontSize: 13.5 }}>Dead NXDOMAIN Fallback (V)</strong>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              <code>connect-WhxCqenW.js</code> hardcodes{' '}
              <code>V = &quot;https://api.ambition.inc/api/auth/google/login&quot;</code>, which
              returns DNS <code>NXDOMAIN</code>, ignoring{' '}
              <code>__AMBITION_CONFIG__.VITE_BACKEND_URL</code> (
              <code>https://api-production.ambition.inc</code>).
            </p>
          </div>

          <div className="finding-card">
            <div className="eyebrow" style={{ color: 'var(--accent-vermilion)' }}>
              Finding 02 · Open Redirect / Phishing Sink
            </div>
            <strong style={{ fontSize: 13.5 }}>Missing Hostname Allowlist in L(e)</strong>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              While <code>R(e)</code> (<code>?resume=</code>) and <code>B(e)</code> (
              <code>?consent=</code>) enforce <code>ambition.inc</code> hostname checks,{' '}
              <code>L(e)</code> (<code>?login=</code>) only checks HTTPS + pathname suffix,
              accepting external origins like <code>https://evil.example/api/auth/google/login</code>.
            </p>
          </div>

          <div className="finding-card finding-card--ochre">
            <div className="eyebrow" style={{ color: 'var(--accent-ochre)' }}>
              Finding 03 · Unauthenticated Boot Hygiene
            </div>
            <strong style={{ fontSize: 13.5 }}>Unauthenticated / Boot 401 Console Errors</strong>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              Anonymous visits to <code>/</code> and <code>/g/friends-of-ambition</code> immediately
              issue unauthenticated <code>GET /api/profile</code> calls, logging noisy HTTP 401
              console errors before any login intent.
            </p>
          </div>
        </div>
      </section>

      {/* Interactive Query Playground */}
      <section className="ed-card" data-testid="audit-playground">
        <div className="ed-card-header" style={{ marginBottom: 10 }}>
          <div>
            <div className="eyebrow">02 / Interactive Query-String Reproducer</div>
            <h3 className="ed-card-title">
              <Link2
                size={16}
                style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }}
              />
              connect.html URL Policy Playground
            </h3>
          </div>
          <span className="badge badge--mono">
            <Globe size={12} />
            __AMBITION_CONFIG__.VITE_BACKEND_URL
          </span>
        </div>

        {/* Presets */}
        <div className="query-chips" style={{ marginTop: 0, marginBottom: 14 }}>
          {CONNECT_AUDIT_PRESETS.map((preset) => {
            const active = query === preset.query;
            return (
              <button
                key={preset.id}
                type="button"
                className={`query-chip ${active ? 'query-chip--active' : ''}`}
                data-testid={`audit-preset-${preset.id}`}
                title={preset.note}
                onClick={() => setQuery(preset.query)}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <div className="audit-inputs-grid">
          <div className="control-group">
            <label className="control-label" htmlFor="audit-query-input">
              Simulated location.search Query String
            </label>
            <input
              id="audit-query-input"
              type="text"
              className="ed-input mono"
              data-testid="audit-query-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="(empty) or ?login=https://evil.example/api/auth/google/login"
            />
          </div>

          <div className="control-group">
            <label className="control-label" htmlFor="audit-backend-input">
              Runtime Config Backend URL
            </label>
            <input
              id="audit-backend-input"
              type="text"
              className="ed-input mono"
              data-testid="audit-backend-input"
              value={backendConfigUrl}
              onChange={(e) => setBackendConfigUrl(e.target.value)}
            />
          </div>
        </div>

        {/* Selected preset explanatory note if matched */}
        {CONNECT_AUDIT_PRESETS.find((p) => p.query === query) && (
          <div className="ed-well" style={{ marginTop: 12, fontSize: 12.5 }}>
            <strong>Scenario Note:</strong>{' '}
            {CONNECT_AUDIT_PRESETS.find((p) => p.query === query)?.note}
          </div>
        )}
      </section>

      {/* Side-by-Side HEAD vs Patched Comparison */}
      <div className="audit-compare-grid" data-testid="audit-comparison">
        {/* HEAD */}
        <section
          className={`audit-panel ${
            audit.head.vulnerabilities.length > 0 ? 'audit-panel--head-vuln' : ''
          }`}
          data-testid="audit-panel-head"
        >
          <div className="ed-card-header" style={{ marginBottom: 4 }}>
            <div>
              <div className="eyebrow">Live Production Bundle</div>
              <h3 className="ed-card-title">HEAD (connect-WhxCqenW.js)</h3>
            </div>
            <span
              className={`stamp ${
                audit.head.vulnerabilities.length > 0 ? 'stamp--vermilion' : 'stamp--forest'
              }`}
              data-testid="head-status-stamp"
            >
              {audit.head.vulnerabilities.length > 0 ? (
                <>
                  <ShieldAlert size={13} />
                  {audit.head.vulnerabilities.length} Alert
                  {audit.head.vulnerabilities.length > 1 ? 's' : ''}
                </>
              ) : (
                <>
                  <ShieldCheck size={13} />
                  No Alert
                </>
              )}
            </span>
          </div>

          <div className="audit-kv">
            <span className="eyebrow">Resolved loginHref</span>
            <span className="audit-url" data-testid="head-login-href">
              {audit.head.loginHref}
            </span>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <span
              className={`badge badge--mono ${
                audit.head.loginDnsValid ? 'badge--forest' : 'badge--vermilion'
              }`}
              data-testid="head-dns-badge"
            >
              DNS: {audit.head.loginDnsValid ? 'Valid' : 'NXDOMAIN (Dead)'}
            </span>
            <span
              className={`badge badge--mono ${
                audit.head.loginHostAllowed ? 'badge--forest' : 'badge--vermilion'
              }`}
              data-testid="head-host-badge"
            >
              Host Allowlist: {audit.head.loginHostAllowed ? 'Allowed' : 'UNALLOWED HOST'}
            </span>
            <span
              className={`badge badge--mono ${audit.head.consentValid ? 'badge--forest' : ''}`}
            >
              consentValid: {String(audit.head.consentValid)}
            </span>
          </div>

          <div className="audit-kv">
            <span className="eyebrow">Resolved resumeHref</span>
            <span className="audit-url">{audit.head.resumeHref ?? 'null (rejected / unset)'}</span>
          </div>

          {audit.head.vulnerabilities.length > 0 ? (
            <div
              className="feedback-callout feedback-callout--wrong"
              style={{ marginTop: 0 }}
              data-testid="head-vulnerabilities"
            >
              <strong style={{ display: 'block', marginBottom: 4 }}>Detected Vulnerabilities</strong>
              <ul className="vuln-list">
                {audit.head.vulnerabilities.map((v, idx) => (
                  <li key={`${idx}-${v}`}>{v}</li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="feedback-callout feedback-callout--correct" style={{ marginTop: 0 }}>
              No vulnerability triggered for this specific query string.
            </div>
          )}
        </section>

        {/* PATCHED */}
        <section
          className={`audit-panel ${
            audit.patched.vulnerabilities.length === 0 ? 'audit-panel--patched-clean' : ''
          }`}
          data-testid="audit-panel-patched"
        >
          <div className="ed-card-header" style={{ marginBottom: 4 }}>
            <div>
              <div className="eyebrow">Hardened Validator</div>
              <h3 className="ed-card-title">Patched (shared urlPolicy.ts)</h3>
            </div>
            <span
              className={`stamp ${
                audit.patched.vulnerabilities.length === 0 ? 'stamp--forest' : 'stamp--vermilion'
              }`}
              data-testid="patched-status-stamp"
            >
              <ShieldCheck size={13} />
              {audit.patched.vulnerabilities.length === 0
                ? 'Clean / Hardened'
                : `${audit.patched.vulnerabilities.length} Alert`}
            </span>
          </div>

          <div className="audit-kv">
            <span className="eyebrow">Resolved loginHref</span>
            <span className="audit-url" data-testid="patched-login-href">
              {audit.patched.loginHref}
            </span>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <span
              className={`badge badge--mono ${
                audit.patched.loginDnsValid ? 'badge--forest' : 'badge--vermilion'
              }`}
              data-testid="patched-dns-badge"
            >
              DNS: {audit.patched.loginDnsValid ? 'Valid' : 'NXDOMAIN'}
            </span>
            <span
              className={`badge badge--mono ${
                audit.patched.loginHostAllowed ? 'badge--forest' : 'badge--vermilion'
              }`}
              data-testid="patched-host-badge"
            >
              Host Allowlist: {audit.patched.loginHostAllowed ? 'Allowed' : 'Blocked'}
            </span>
            <span
              className={`badge badge--mono ${audit.patched.consentValid ? 'badge--forest' : ''}`}
            >
              consentValid: {String(audit.patched.consentValid)}
            </span>
          </div>

          <div className="audit-kv">
            <span className="eyebrow">Resolved resumeHref</span>
            <span className="audit-url">
              {audit.patched.resumeHref ?? 'null (rejected / unset)'}
            </span>
          </div>

          {audit.patched.vulnerabilities.length === 0 ? (
            <div
              className="feedback-callout feedback-callout--correct"
              style={{ marginTop: 0 }}
              data-testid="patched-clean-callout"
            >
              <strong>Hardened state verified:</strong> External or spoofed origins fall back cleanly
              to <code>{audit.backendConfigUrl}/api/auth/google/login</code>, eliminating both the
              open-redirect sink and dead NXDOMAIN default.
            </div>
          ) : (
            <div className="feedback-callout feedback-callout--wrong" style={{ marginTop: 0 }}>
              <ul className="vuln-list">
                {audit.patched.vulnerabilities.map((v, idx) => (
                  <li key={`${idx}-${v}`}>{v}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>

      {/* Unified Diff Viewer */}
      <section className="ed-card" data-testid="audit-diff-viewer">
        <div className="ed-card-header">
          <div>
            <div className="eyebrow">03 / Drop-In Remediation Patch</div>
            <h3 className="ed-card-title">
              <FileCode2
                size={16}
                style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }}
              />
              Unified Diff — connect.html OAuth Origin Allowlist &amp; Config Fallback
            </h3>
          </div>
          <button
            type="button"
            className="btn btn--primary"
            data-testid="btn-copy-diff"
            onClick={handleCopyDiff}
          >
            {copiedDiff ? <Check size={14} /> : <Copy size={14} />}
            {copiedDiff ? 'Copied patch' : 'Copy patch'}
          </button>
        </div>

        <div className="diff-viewer" role="region" aria-label="Unified diff patch">
          {diffLines.map((line, index) => (
            <div key={index} className={`diff-line ${classifyDiffLine(line)}`}>
              <span className="diff-ln">{index + 1}</span>
              <span>{line || ' '}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
