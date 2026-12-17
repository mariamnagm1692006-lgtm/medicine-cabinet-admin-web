const encoder = new TextEncoder();
let cachedAccessToken = "";
let cachedAccessTokenExpiry = 0;

function jsonResponse(body, status, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers }
  });
}

function corsHeaders(origin, env) {
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "Authorization, Content-Type",
    "access-control-max-age": "86400",
    vary: "Origin"
  };
}

function encodeBase64Url(value) {
  const bytes = typeof value === "string" ? encoder.encode(value) : value;
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function pemToBytes(pem) {
  const encoded = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  return Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
}

async function getGoogleAccessToken(env) {
  if (cachedAccessToken && Date.now() < cachedAccessTokenExpiry - 60_000) {
    return cachedAccessToken;
  }

  let serviceAccount;
  try {
    serviceAccount = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON);
  } catch {
    throw new Error("The GOOGLE_SERVICE_ACCOUNT_JSON secret is missing or invalid.");
  }
  if (serviceAccount.project_id !== env.FIREBASE_PROJECT_ID
    || !serviceAccount.client_email
    || !serviceAccount.private_key) {
    throw new Error("The service account secret does not match the configured Firebase project.");
  }

  const now = Math.floor(Date.now() / 1000);
  const unsignedAssertion = [
    encodeBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" })),
    encodeBase64Url(JSON.stringify({
      iss: serviceAccount.client_email,
      scope: "https://www.googleapis.com/auth/cloud-platform",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600
    }))
  ].join(".");
  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToBytes(serviceAccount.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    encoder.encode(unsignedAssertion)
  );
  const assertion = `${unsignedAssertion}.${encodeBase64Url(new Uint8Array(signature))}`;
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  const result = await response.json();
  if (!response.ok || typeof result.access_token !== "string") {
    throw new Error("Google did not issue an access token for the Worker service account.");
  }

  cachedAccessToken = result.access_token;
  cachedAccessTokenExpiry = Date.now() + Number(result.expires_in || 3600) * 1000;
  return cachedAccessToken;
}

async function googleRequest(url, token, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      authorization: `Bearer ${token}`,
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...options.headers
    }
  });
  const body = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const message = body && body.error && body.error.message;
    throw new Error(`Google API request failed (${response.status})${message ? `: ${message}` : ""}`);
  }
  return body;
}

function firestoreDocumentUrl(projectId, documentPath) {
  const encodedPath = documentPath.split("/").map(encodeURIComponent).join("/");
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${encodedPath}`;
}

async function getDocument(projectId, path, token) {
  const response = await fetch(firestoreDocumentUrl(projectId, path), {
    headers: { authorization: `Bearer ${token}` }
  });
  if (response.status === 404) return null;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body?.error?.message;
    throw new Error(`Firestore read failed (${response.status})${message ? `: ${message}` : "."}`);
  }
  return body;
}

async function listCollection(projectId, path, token) {
  const documents = [];
  let pageToken = "";
  do {
    const url = new URL(firestoreDocumentUrl(projectId, path));
    url.searchParams.set("pageSize", "1000");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const page = await googleRequest(url, token);
    documents.push(...(page.documents || []));
    pageToken = page.nextPageToken || "";
  } while (pageToken);
  return documents;
}

async function verifyFirebaseCaller(idToken, env) {
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken })
    }
  );
  const result = await response.json().catch(() => null);
  const uid = result && result.users && result.users[0] && result.users[0].localId;
  if (!response.ok || !uid) throw new Error("unauthenticated");
  return uid;
}

function field(document, key) {
  return document && document.fields && document.fields[key];
}

function activeAdmin(document) {
  return field(document, "active")?.booleanValue === true
    && ["admin", "superAdmin"].includes(field(document, "role")?.stringValue);
}

async function readJsonBody(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("invalid-json");
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 2048) {
      await reader.cancel();
      throw new Error("request-too-large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  chunks.forEach(chunk => {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  });
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("invalid-json");
  }
}

async function requireAdmin(uid, projectId, token) {
  const primary = await getDocument(projectId, `admins/${uid}`, token);
  const legacy = primary ? null : await getDocument(projectId, `adminss/${uid}`, token);
  if (!activeAdmin(primary || legacy)) throw new Error("permission-denied");
}

function isAuthUserMissing(error) {
  return /USER_NOT_FOUND|user not found/i.test(error.message);
}

async function commitWrites(projectId, token, writes) {
  if (!writes.length) return;
  for (let index = 0; index < writes.length; index += 450) {
    await googleRequest(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents:commit`,
      token,
      {
        method: "POST",
        body: JSON.stringify({ writes: writes.slice(index, index + 450) })
      }
    );
  }
}

async function deleteUser(uid, callerUid, env, token) {
  if (uid === callerUid) throw new Error("self-delete");

  const [adminDocument, legacyAdminDocument] = await Promise.all([
    getDocument(env.FIREBASE_PROJECT_ID, `admins/${uid}`, token),
    getDocument(env.FIREBASE_PROJECT_ID, `adminss/${uid}`, token)
  ]);
  if (adminDocument || legacyAdminDocument) throw new Error("admin-account");

  const userDocument = await getDocument(env.FIREBASE_PROJECT_ID, `users/${uid}`, token);
  const householdId = field(userDocument, "householdId")?.stringValue || "";
  let householdIds = householdId ? [householdId] : [];
  if (!householdIds.length) {
    const households = await listCollection(env.FIREBASE_PROJECT_ID, "households", token);
    if (households.length > 35) throw new Error("membership-scan-limit");
    householdIds = households.map(household => household.name.split("/").pop());
  }

  const writes = [];

  for (const id of householdIds) {
    const members = await listCollection(env.FIREBASE_PROJECT_ID, `households/${id}/members`, token);
    const member = members.find(document => document.name.split("/").pop() === uid);
    const household = await getDocument(env.FIREBASE_PROJECT_ID, `households/${id}`, token);

    if (member) {
      writes.push({ delete: member.name });
      if (field(member, "role")?.stringValue === "owner") {
        const replacement = members.find(document => document.name.split("/").pop() !== uid);
        if (replacement) {
          writes.push({
            update: {
              name: replacement.name,
              fields: { role: { stringValue: "owner" } }
            },
            updateMask: { fieldPaths: ["role"] }
          });
        }
        if (field(household, "createdBy")?.stringValue === uid) {
          writes.push({
            update: {
              name: household.name,
              fields: {
                createdBy: { stringValue: replacement ? replacement.name.split("/").pop() : "" },
                updatedAt: { timestampValue: new Date().toISOString() }
              }
            },
            updateMask: { fieldPaths: ["createdBy", "updatedAt"] }
          });
        }
      }
    }

    if (!member && id !== householdId) continue;
    const schedules = await listCollection(env.FIREBASE_PROJECT_ID, `households/${id}/schedules`, token);
    schedules
      .filter(schedule => field(schedule, "user")?.stringValue === uid
        || field(schedule, "userId")?.stringValue === uid)
      .forEach(schedule => writes.push({ delete: schedule.name }));
  }

  const accountUrl = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/accounts:update`;
  try {
    await googleRequest(accountUrl, token, {
      method: "POST",
      body: JSON.stringify({ localId: uid, disableUser: true })
    });
  } catch (error) {
    if (!isAuthUserMissing(error)) throw error;
  }

  try {
    await googleRequest(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/accounts:delete`,
      token,
      {
        method: "POST",
        body: JSON.stringify({ localId: uid })
      }
    );
  } catch (error) {
    if (!isAuthUserMissing(error)) throw error;
  }

  if (userDocument) writes.push({ delete: userDocument.name });
  await commitWrites(env.FIREBASE_PROJECT_ID, token, writes);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("origin") || "";
    const allowedOrigins = (env.ALLOWED_ORIGINS || "")
      .split(",")
      .map(value => value.trim())
      .filter(Boolean);

    if (origin && !allowedOrigins.includes(origin)) {
      return jsonResponse({ error: "This website is not allowed to use the admin API." }, 403);
    }

    const headers = origin ? corsHeaders(origin, env) : {};
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }
    if (url.pathname !== "/delete-user") {
      return jsonResponse({ error: "Endpoint not found." }, 404, headers);
    }
    if (request.method !== "POST") {
      return jsonResponse({ error: "Use POST for this endpoint." }, 405, headers);
    }

    const authorization = request.headers.get("authorization") || "";
    const idToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!idToken) return jsonResponse({ error: "Sign in again before deleting a user." }, 401, headers);

    let payload;
    try {
      payload = await readJsonBody(request);
    } catch (error) {
      if (error.message === "request-too-large") {
        return jsonResponse({ error: "Request is too large." }, 413, headers);
      }
      return jsonResponse({ error: "Send a valid JSON request." }, 400, headers);
    }
    if (typeof payload.uid !== "string" || !payload.uid.trim() || payload.uid.includes("/")) {
      return jsonResponse({ error: "A valid user ID is required." }, 400, headers);
    }

    try {
      const callerUid = await verifyFirebaseCaller(idToken, env);
      const accessToken = await getGoogleAccessToken(env);
      await requireAdmin(callerUid, env.FIREBASE_PROJECT_ID, accessToken);
      await deleteUser(payload.uid.trim(), callerUid, env, accessToken);
      return jsonResponse({ uid: payload.uid.trim(), deleted: true }, 200, headers);
    } catch (error) {
      const knownErrors = {
        unauthenticated: [401, "Your sign-in expired. Sign in again."],
        "permission-denied": [403, "Active administrator access is required."],
        "self-delete": [400, "You cannot delete your own administrator account."],
        "admin-account": [400, "Administrator accounts cannot be deleted from the users page."],
        "membership-scan-limit": [409, "Could not safely locate this user's household. Check the user document's householdId, then retry."]
      };
      let status;
      let message;
      if (knownErrors[error.message]) {
        [status, message] = knownErrors[error.message];
      } else if (/^Firestore read failed \(403\)/.test(error.message)) {
        status = 502;
        message = "Firestore denied the Worker service account (403). Verify Cloud Datastore User on the correct Firebase project and wait for IAM changes to propagate.";
      } else {
        status = 502;
        message = "The secure deletion service could not complete the request. Check the Cloudflare Worker logs for the Google API error.";
      }
      console.error("Cloudflare admin deletion failed:", error.message, error.stack);
      return jsonResponse({ error: message }, status, headers);
    }
  }
};
