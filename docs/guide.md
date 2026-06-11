# Guide: GitHub Webhook Receiver with Forge Webtrigger

A learning guide for developers new to Atlassian Forge.

---

## What This App Does

This app exposes a public HTTPS endpoint (a "webtrigger") that external systems — like GitHub, a CI pipeline, or a plain `curl` command — can POST JSON payloads to. When a message in the payload mentions Jira issue keys (e.g. `PROJ-123`), the app automatically adds a comment `"Được mention trong request"` to each of those issues.

**Example flow:**

```
curl -X POST "https://<webtrigger-url>?event=push" \
  -H "Content-Type: application/json" \
  -d '{"message": "Fix bug in PROJ-123 and PROJ-456", "author": "dev"}'

→ PROJ-123 and PROJ-456 both get a new comment
→ Response: { "processed": true, "issuesFound": ["PROJ-123", "PROJ-456"] }
```

---

## Key Forge Concepts

### 1. Webtrigger

A **webtrigger** is a Forge module that gives your app a unique, publicly accessible HTTPS URL. Unlike UI modules (panels, pages), there is no user interface — it is purely an HTTP endpoint.

Key properties:
- **Not authenticated by Atlassian**: anyone with the URL can call it. You are responsible for any custom auth (e.g. checking a shared secret in the request headers).
- **urlFormat: v2**: the recommended format, which ties the URL to the specific app installation.
- **response type: dynamic**: the handler function controls the full HTTP response (status code, headers, body). The alternative `static` type is restricted to pre-defined responses.

```yaml
# manifest.yml
modules:
  webtrigger:
    - key: github-webhook-trigger
      function: webhook-handler
      urlFormat: v2
      response:
        type: dynamic
```

### 2. The Handler Function Signature

The Forge runtime calls your function with a `payload` object:

```javascript
export const handler = async (payload, context) => {
  // payload.method          → "POST", "GET", etc.
  // payload.body            → raw request body as a STRING (not pre-parsed)
  // payload.queryParameters → { [key: string]: string[] }
  //                           e.g. ?event=push → { event: ['push'] }
  // payload.headers         → { [name: string]: string[] }

  return {
    statusCode: 200,           // required
    headers: { 'Content-Type': ['application/json'] },  // values are arrays
    body: JSON.stringify({...}),  // must be a string
  };
};
```

Two important quirks:
- `payload.body` is always a **raw string** — you must call `JSON.parse()` yourself.
- `payload.queryParameters` values are **arrays of strings** — `?event=push` becomes `{ event: ['push'] }`, so access it as `queryParameters.event[0]`.

### 3. Calling Jira APIs from a Webtrigger

Because webtrigger invocations come from external systems (not from a logged-in Atlassian user), there is **no user context**. You cannot use `api.asUser()`. Instead, use `api.asApp()`, which makes the request on behalf of the installed app identity.

```javascript
import api, { route } from '@forge/api';

const response = await api.asApp().requestJira(
  route`/rest/api/3/issue/${issueKey}/comment`,
  {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(adfComment),
  }
);
```

The `route` template tag (imported from `@forge/api`) safely sanitises interpolated values to prevent URL-injection attacks — always use it instead of string concatenation.

### 4. Atlassian Document Format (ADF)

Jira comment bodies are not plain strings — they use **Atlassian Document Format (ADF)**, a JSON tree structure for rich text. A minimal plain-text comment looks like:

```javascript
{
  body: {
    version: 1,
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Your comment here' }
        ]
      }
    ]
  }
}
```

Think of it as: `doc → paragraph → text`. More complex formatting (bold, links, code blocks) adds more nodes to this tree.

### 5. Scopes

Scopes declare what Jira/Confluence APIs your app is allowed to call. You must declare them in `manifest.yml` — undeclared scopes cause API calls to fail at runtime.

```yaml
permissions:
  scopes:
    - write:jira-work   # required to add comments via POST /rest/api/3/issue/{key}/comment
    - read:jira-work    # read issues, projects, etc.
```

Adding new scopes requires redeploying AND running `forge install --upgrade` to get user consent.

---

## Architecture

```
External Caller (GitHub / curl)
        │
        │ POST https://<webtrigger-url>?event=push
        │ Body: { "message": "Fix PROJ-123", "author": "dev" }
        ▼
  Forge Webtrigger URL (public HTTPS endpoint)
        │
        ▼
  handler() function  [src/index.js]
        │
        ├── 1. Validate method (reject non-POST with 405)
        ├── 2. Read ?event query parameter
        ├── 3. JSON.parse(payload.body)
        ├── 4. Regex extract Jira keys from message
        │       /[A-Z]+-\d+/g  →  ["PROJ-123"]
        │
        └── 5. For each key: api.asApp().requestJira(POST /comment)
                    │
                    ▼
              Jira REST API  (/rest/api/3/issue/{key}/comment)
                    │
                    ▼
              Comment added: "Được mention trong request"
        │
        ▼
  Return { processed: true, issuesFound: ["PROJ-123"] }
```

---

## Implementation Steps

### Step 1 — Scaffold the app

This app was scaffolded from the `webtrigger` template:

```bash
forge create -t webtrigger <app-name>
```

### Step 2 — Configure `manifest.yml`

Replace the default module with a `webtrigger` module (response type `dynamic`) and add the required scopes:

```yaml
modules:
  webtrigger:
    - key: github-webhook-trigger
      function: webhook-handler
      urlFormat: v2
      response:
        type: dynamic
  function:
    - key: webhook-handler
      handler: index.handler
permissions:
  scopes:
    - write:jira-work
    - read:jira-work
```

### Step 3 — Install `@forge/api`

```bash
npm install @forge/api --save
```

This package provides the `api` client and the `route` template tag needed to call Jira APIs.

### Step 4 — Write the handler (`src/index.js`)

The logic flow:
1. Check `payload.method !== 'POST'` → return 405.
2. Read `payload.queryParameters.event[0]` for event type.
3. `JSON.parse(payload.body)` to get the message.
4. `message.match(/[A-Z]+-\d+/g)` to extract issue keys.
5. For each key: `api.asApp().requestJira(route\`...\`, ...)` with ADF comment body.
6. Return `{ processed: true, issuesFound: [...] }`.

### Step 5 — Lint, deploy, install

```bash
forge lint                                             # validate manifest syntax
forge deploy --non-interactive -e development          # bundle and upload
forge install --non-interactive --site toanba.atlassian.net --product jira -e development
```

If scopes changed on an already-installed app:
```bash
forge install --non-interactive --upgrade --site toanba.atlassian.net --product jira -e development
```

### Step 6 — Get the URL and test

```bash
forge webtrigger   # prints the public URL for this installation
```

```bash
# Test non-POST (expect 405)
curl -X GET "https://<url>"

# Test with issue keys (expect 200 + comments added)
curl -X POST "https://<url>?event=push" \
  -H "Content-Type: application/json" \
  -d '{"message": "Fix PROJ-123 and PROJ-456", "author": "dev"}'
```

---

## Design Decisions

| Decision | Reasoning |
|---|---|
| `api.asApp()` instead of `api.asUser()` | Webtriggers have no Atlassian user context — the caller is GitHub, not a Jira user. |
| `route` template tag | Prevents URL injection from user-controlled `issueKey` values. |
| Continue loop on comment failure | One bad issue key should not prevent other keys from being processed. |
| ADF for comment body | The Jira REST API v3 requires ADF; plain strings are rejected. |
| `response.type: dynamic` | Required to let the handler return custom status codes (405, 400, 200). |
| `urlFormat: v2` | v2 generates installation-scoped URLs — more secure and recommended for new apps. |
