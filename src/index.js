/**
 * GitHub Webhook Handler — Forge Webtrigger
 *
 * This function is the entry point for the webtrigger module defined in manifest.yml.
 * Forge exposes a public HTTPS URL for this function. External systems (e.g. GitHub Actions,
 * CI pipelines, or manual curl calls) can POST JSON payloads to that URL.
 *
 * The Forge runtime calls this function with a `payload` object containing:
 *   - payload.method          {string}   HTTP verb — "GET", "POST", etc.
 *   - payload.body            {string}   Raw request body as a plain string (NOT pre-parsed JSON).
 *   - payload.queryParameters {object}   { [paramName]: string[] } — note: values are arrays.
 *   - payload.headers         {object}   { [headerName]: string[] }
 *   - payload.path            {string}   Full path including trigger ID.
 *   - payload.userPath        {string}   Any path segments after the trigger ID.
 *
 * The function MUST return an object with:
 *   - statusCode  {number}   HTTP status code sent back to the caller.
 *   - body        {string}   Response body (must be a string, so JSON.stringify() is needed).
 *   - headers     {object}   { [headerName]: string[] } response headers.
 */

// api is the Forge API client; route is a template-tag that safely interpolates URL segments
// to prevent path-injection attacks (similar to SQL parameterised queries).
import api, { route } from '@forge/api';

export const handler = async (payload) => {

  // ─── Step 1: Validate HTTP Method ─────────────────────────────────────────
  // The webhook contract expects POST only. Return 405 for anything else.
  if (payload.method !== 'POST') {
    console.warn(`Rejected request with method: ${payload.method}`);
    return {
      statusCode: 405,
      headers: { 'Content-Type': ['application/json'] },
      body: JSON.stringify({ error: 'Method Not Allowed. Only POST requests are accepted.' }),
    };
  }

  // ─── Step 2: Read Event Type from Query Parameter ─────────────────────────
  // The caller passes ?event=push in the URL.
  // queryParameters values are string arrays, so we take the first element.
  // e.g. { event: ['push'] } → eventType = 'push'
  const eventType = (payload.queryParameters?.event ?? [])[0] ?? 'unknown';
  console.log(`Webhook received. Event type: "${eventType}"`);

  // ─── Step 3: Parse JSON Body ───────────────────────────────────────────────
  // payload.body is a raw string. We must parse it ourselves.
  // Expected shape: { message: "Fix bug in PROJ-123 and PROJ-456", author: "dev" }
  let requestBody;
  try {
    requestBody = JSON.parse(payload.body || '{}');
  } catch (parseError) {
    console.error('Could not parse request body as JSON:', parseError.message);
    return {
      statusCode: 400,
      headers: { 'Content-Type': ['application/json'] },
      body: JSON.stringify({ error: 'Bad Request. Body must be valid JSON.' }),
    };
  }

  const message = requestBody.message || '';
  console.log(`Message to scan for issue keys: "${message}"`);

  // ─── Step 4: Extract Jira Issue Keys with Regex ────────────────────────────
  // Pattern [A-Z]+-\d+ matches keys like PROJ-123, BUG-45, MYPROJECT-1000.
  // String.match() with the global flag /g returns an array of all matches,
  // or null if none found — we default to an empty array.
  const ISSUE_KEY_REGEX = /[A-Z]+-\d+/g;
  const issueKeys = message.match(ISSUE_KEY_REGEX) || [];
  console.log(`Issue keys found: [${issueKeys.join(', ')}]`);

  // ─── Step 5: Add a Comment to Each Found Issue ────────────────────────────
  // We iterate the keys and call the Jira REST API for each one.
  // api.asApp() is used because webtrigger invocations have NO Jira user context
  // (the request comes from GitHub, not a logged-in Atlassian user).
  // The comment body must use Atlassian Document Format (ADF) — a JSON tree structure
  // that describes rich text. A plain text comment is a doc > paragraph > text node.
  for (const issueKey of issueKeys) {
    try {
      const adfComment = {
        body: {
          version: 1,
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  // The comment text required by the exercise spec.
                  text: 'Được mention trong request',
                },
              ],
            },
          ],
        },
      };

      // route`` is a tagged template literal provided by @forge/api.
      // It sanitises the interpolated issueKey to prevent URL-injection attacks.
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

      if (response.ok) {
        console.log(`Comment added to ${issueKey} (HTTP ${response.status})`);
      } else {
        // Log but continue — don't abort the whole request for one failed comment.
        const errorBody = await response.text();
        console.error(`Failed to comment on ${issueKey}: HTTP ${response.status} — ${errorBody}`);
      }
    } catch (apiError) {
      // Network-level or unexpected errors — log and continue.
      console.error(`Unexpected error while commenting on ${issueKey}:`, apiError.message);
    }
  }

  // ─── Step 6: Return Success Response ──────────────────────────────────────
  // body must be a JSON string — webtrigger responses always require a string body.
  return {
    statusCode: 200,
    headers: { 'Content-Type': ['application/json'] },
    body: JSON.stringify({
      processed: true,
      issuesFound: issueKeys,
    }),
  };
};
