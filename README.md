# Sign in bug on ambition.inc/connect.html

A short bug report for the team at [Ambition](https://ambition.inc). The page is at <https://roboht.github.io/waymond-harness-lab/>.

**What happens.** Open <https://ambition.inc/connect.html> directly and press Sign in with Google. The browser goes to `api.ambition.inc`, which has no DNS record, and stops on an error page. Visits that arrive with a working `?login=` address aren't affected.

**Why.** The shipped bundle has that address written in, while the right one is already on the page in `__AMBITION_CONFIG__.VITE_BACKEND_URL`, which is the setting the main app reads.

**A fix.**

```js
const base = globalThis.__AMBITION_CONFIG__?.VITE_BACKEND_URL?.trim()
  || "https://api-production.ambition.inc";
const V = `${base}/api/auth/google/login`;
```

**How it was checked, on December 23, 2026**

- Clicked the button on the live page in Chromium, on the build deployed that day (`connect-C2poEW-u.js`). It ended in `ERR_NAME_NOT_RESOLVED`.
- Asked 1.1.1.1, 8.8.8.8 and 9.9.9.9 for `api.ambition.inc`. All three said no such host.
- Requested `/api/auth/google/login` on `api-production.ambition.inc`. It redirects to Google.
- Ran a local copy of the page with and without the change. Without it the button points at `api.ambition.inc`, and with it at `api-production.ambition.inc`.

## Waymond Harness Lab

A prototype with this name used to be in this repository. It ran on made up sample sessions and couldn't read real ones, so it was taken down. Its replacement is [Offhand](https://roboht.github.io/offhand/), which opens real session files.

Not affiliated with Ambition.
