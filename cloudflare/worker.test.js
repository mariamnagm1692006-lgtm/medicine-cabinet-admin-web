import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import worker from "./worker.js";

test("allows a preflight request from the local dashboard origin", async () => {
  const response = await worker.fetch(new Request("https://worker.example.com/delete-user", {
    method: "OPTIONS",
    headers: { origin: "http://127.0.0.1:5500" }
  }), {
    ALLOWED_ORIGINS: "http://127.0.0.1:5500"
  });

  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "http://127.0.0.1:5500");
});

test("rejects browser requests from an unlisted origin", async () => {
  const response = await worker.fetch(new Request("https://worker.example.com/delete-user", {
    method: "POST",
    headers: { origin: "https://untrusted.example.com" },
    body: JSON.stringify({ uid: "target-user" })
  }), {
    ALLOWED_ORIGINS: "http://127.0.0.1:5500"
  });

  assert.equal(response.status, 403);
});

test("requires a Firebase bearer token before processing deletion", async () => {
  const response = await worker.fetch(new Request("https://worker.example.com/delete-user", {
    method: "POST",
    headers: {
      origin: "http://127.0.0.1:5500",
      "content-type": "application/json"
    },
    body: JSON.stringify({ uid: "target-user" })
  }), {
    ALLOWED_ORIGINS: "http://127.0.0.1:5500"
  });

  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "Sign in again before deleting a user.");
});

test("deletes a user only after admin verification and Firestore cleanup", async () => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" }
  });
  const projectId = "medicine-cabinet-886d5";
  const prefix = `/v1/projects/${projectId}/databases/(default)/documents/`;
  const calls = [];
  const originalFetch = globalThis.fetch;
  const firestoreDoc = (path, fields = {}) => ({
    name: `projects/${projectId}/databases/(default)/documents/${path}`,
    fields
  });
  const response = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });

  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input);
    calls.push({ url, options });

    if (url.hostname === "oauth2.googleapis.com") return response({ access_token: "google-access-token", expires_in: 3600 });
    if (url.hostname === "identitytoolkit.googleapis.com" && url.pathname.endsWith("/accounts:lookup")) {
      return response({ users: [{ localId: "admin-user" }] });
    }
    if (url.hostname === "identitytoolkit.googleapis.com" && url.pathname.endsWith("/accounts:update")) {
      const body = JSON.parse(options.body);
      assert.equal(body.localId, "target-user");
      assert.equal(body.disableUser, true);
      return response({ localId: "target-user", disabled: true });
    }
    if (url.hostname === "identitytoolkit.googleapis.com" && url.pathname.endsWith("/accounts:delete")) {
      return response({});
    }
    if (url.hostname === "firestore.googleapis.com" && url.pathname.endsWith("/documents:commit")) {
      return response({ commitTime: new Date().toISOString() });
    }
    if (url.hostname === "firestore.googleapis.com" && url.pathname.endsWith("/households/hh-1/members")) {
      return response({
        documents: [
          firestoreDoc("households/hh-1/members/target-user", { role: { stringValue: "owner" } }),
          firestoreDoc("households/hh-1/members/other-user", { role: { stringValue: "member" } })
        ]
      });
    }
    if (url.hostname === "firestore.googleapis.com" && url.pathname.endsWith("/households/hh-1/schedules")) {
      return response({
        documents: [
          firestoreDoc("households/hh-1/schedules/schedule-1", { userId: { stringValue: "target-user" } })
        ]
      });
    }
    if (url.hostname === "firestore.googleapis.com" && url.pathname.endsWith("/users/target-user")) {
      return response(firestoreDoc("users/target-user", { householdId: { stringValue: "hh-1" } }));
    }
    if (url.hostname === "firestore.googleapis.com" && url.pathname.endsWith("/households/hh-1")) {
      return response(firestoreDoc("households/hh-1", { createdBy: { stringValue: "target-user" } }));
    }
    if (url.hostname === "firestore.googleapis.com" && url.pathname.startsWith(prefix)) {
      const path = decodeURIComponent(url.pathname.slice(prefix.length));
      if (path === "admins/admin-user") return response(firestoreDoc(path, {
        active: { booleanValue: true },
        role: { stringValue: "superAdmin" }
      }));
      if (path === "admins/target-user" || path === "adminss/target-user" || path === "adminss/admin-user") {
        return response({ error: { message: "not found" } }, 404);
      }
    }
    throw new Error(`Unexpected mock request: ${url}`);
  };

  try {
    const responseFromWorker = await worker.fetch(new Request("https://worker.example.com/delete-user", {
      method: "POST",
      headers: {
        origin: "http://127.0.0.1:5500",
        authorization: "Bearer firebase-id-token",
        "content-type": "application/json"
      },
      body: JSON.stringify({ uid: "target-user" })
    }), {
      ALLOWED_ORIGINS: "http://127.0.0.1:5500",
      FIREBASE_API_KEY: "test-api-key",
      FIREBASE_PROJECT_ID: projectId,
      GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        project_id: projectId,
        client_email: "worker@example.iam.gserviceaccount.com",
        private_key: privateKey
      })
    });

    assert.equal(responseFromWorker.status, 200);
    assert.deepEqual(await responseFromWorker.json(), { uid: "target-user", deleted: true });
    const commit = calls.find(call => call.url.pathname.endsWith("/documents:commit"));
    const writes = JSON.parse(commit.options.body).writes;
    assert.ok(writes.some(write => write.delete?.endsWith("/users/target-user")));
    assert.ok(writes.some(write => write.delete?.endsWith("/members/target-user")));
    assert.ok(writes.some(write => write.delete?.endsWith("/schedules/schedule-1")));
    assert.ok(writes.some(write => write.update?.name.endsWith("/members/other-user")
      && write.update.fields.role.stringValue === "owner"));
    assert.ok(calls.findIndex(call => call.url.pathname.endsWith("/accounts:delete"))
      < calls.findIndex(call => call.url.pathname.endsWith("/documents:commit")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("reports Firestore service-account permission failures distinctly", async () => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" }
  });
  const originalFetch = globalThis.fetch;
  const projectId = "medicine-cabinet-886d5";

  globalThis.fetch = async input => {
    const url = new URL(input);
    if (url.hostname === "identitytoolkit.googleapis.com") {
      return Response.json({ users: [{ localId: "admin-user" }] });
    }
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({ access_token: "google-access-token", expires_in: 3600 });
    }
    if (url.hostname === "firestore.googleapis.com") {
      return Response.json({ error: { message: "Missing or insufficient permissions." } }, { status: 403 });
    }
    throw new Error(`Unexpected mock request: ${url}`);
  };

  try {
    const responseFromWorker = await worker.fetch(new Request("https://worker.example.com/delete-user", {
      method: "POST",
      headers: {
        origin: "http://127.0.0.1:5500",
        authorization: "Bearer firebase-id-token",
        "content-type": "application/json"
      },
      body: JSON.stringify({ uid: "target-user" })
    }), {
      ALLOWED_ORIGINS: "http://127.0.0.1:5500",
      FIREBASE_API_KEY: "test-api-key",
      FIREBASE_PROJECT_ID: projectId,
      GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        project_id: projectId,
        client_email: "worker@example.iam.gserviceaccount.com",
        private_key: privateKey
      })
    });

    assert.equal(responseFromWorker.status, 502);
    assert.match((await responseFromWorker.json()).error, /Cloud Datastore User/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
