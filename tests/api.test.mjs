import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const BASE_URL = process.env.TEST_API_BASE_URL || "http://127.0.0.1:3000";

test("GET /api/health returns structured metadata without leaking secrets", async () => {
  const res = await fetch(`${BASE_URL}/api/health`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("x-powered-by"), null);

  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, "mostanad-translator");
  assert.equal(typeof body.geminiConfigured, "boolean");
  assert.equal(body.storage, "in-memory");
  assert.equal(body.maxFileBytes, 25 * 1024 * 1024);
  assert.ok(Array.isArray(body.supportedExtensions));
  for (const ext of [".pdf", ".docx", ".pptx", ".xlsx", ".html", ".htm", ".txt", ".md", ".csv"]) {
    assert.ok(body.supportedExtensions.includes(ext), `Missing extension ${ext}`);
  }
  const raw = JSON.stringify(body);
  assert.ok(!raw.includes("AIza"), "Response must never expose a Gemini key");
});

test("CORS allows Capacitor Android origin https://localhost and blocks arbitrary origins", async () => {
  const okPreflight = await fetch(`${BASE_URL}/api/health`, {
    method: "OPTIONS",
    headers: {
      Origin: "https://localhost",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "Content-Type,X-Requested-With",
    },
  });
  assert.equal(okPreflight.status, 204);
  assert.equal(okPreflight.headers.get("access-control-allow-origin"), "https://localhost");

  const capPreflight = await fetch(`${BASE_URL}/api/health`, {
    method: "OPTIONS",
    headers: {
      Origin: "capacitor://localhost",
      "Access-Control-Request-Method": "GET",
    },
  });
  assert.equal(capPreflight.status, 204);
  assert.equal(capPreflight.headers.get("access-control-allow-origin"), "capacitor://localhost");

  const denied = await fetch(`${BASE_URL}/api/health`, {
    headers: { Origin: "https://untrusted.example.com" },
  });
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
});

test("POST /api/translate/start rejects missing file, unsupported format, and invalid job IDs", async () => {
  const emptyFd = new FormData();
  const emptyRes = await fetch(`${BASE_URL}/api/translate/start`, {
    method: "POST",
    body: emptyFd,
  });
  assert.equal(emptyRes.status, 400);

  const badFd = new FormData();
  badFd.append("file", new Blob(["hello"], { type: "application/octet-stream" }), "malware.exe");
  const badRes = await fetch(`${BASE_URL}/api/translate/start`, {
    method: "POST",
    body: badFd,
  });
  assert.equal(badRes.status, 400);

  const badStatus = await fetch(`${BASE_URL}/api/translate/status/not-a-uuid`);
  assert.equal(badStatus.status, 404);

  const badCancel = await fetch(`${BASE_URL}/api/translate/cancel/not-a-uuid`, {
    method: "POST",
  });
  assert.equal(badCancel.status, 404);
});

test("POST /api/preview-original returns HTML for .html and null for .txt", async () => {
  const htmlContent = "<html><body><h1>Sample</h1></body></html>";
  const htmlFd = new FormData();
  htmlFd.append("file", new Blob([htmlContent], { type: "text/html" }), "sample.html");
  const htmlRes = await fetch(`${BASE_URL}/api/preview-original`, { method: "POST", body: htmlFd });
  assert.equal(htmlRes.status, 200);
  const htmlJson = await htmlRes.json();
  assert.equal(htmlJson.html, htmlContent);

  const txtFd = new FormData();
  txtFd.append("file", new Blob(["plain text"], { type: "text/plain" }), "note.txt");
  const txtRes = await fetch(`${BASE_URL}/api/preview-original`, { method: "POST", body: txtFd });
  assert.equal(txtRes.status, 200);
  const txtJson = await txtRes.json();
  assert.equal(txtJson.html, null);
});

test("POST /api/translate/start supports bilingual filename and real server-side cancellation", async () => {
  const fd = new FormData();
  fd.append("file", new Blob(["Hello world document"], { type: "text/plain" }), "report.txt");
  fd.append("bilingual", "true");

  const startRes = await fetch(`${BASE_URL}/api/translate/start`, {
    method: "POST",
    body: fd,
  });
  assert.equal(startRes.status, 200);
  const { jobId, outputFilename } = await startRes.json();
  assert.match(jobId, /^[0-9a-f-]{36}$/i);
  assert.equal(outputFilename, "report_bilingual.txt");

  const cancelRes = await fetch(`${BASE_URL}/api/translate/cancel/${encodeURIComponent(jobId)}`, {
    method: "POST",
  });
  assert.equal(cancelRes.status, 200);
  const cancelJson = await cancelRes.json();
  assert.equal(cancelJson.cancelled, true);

  const statusRes = await fetch(`${BASE_URL}/api/translate/status/${encodeURIComponent(jobId)}`);
  assert.equal(statusRes.status, 200);
  const statusJson = await statusRes.json();
  assert.equal(statusJson.cancelled, true);
  assert.equal(statusJson.done, true);

  const resultRes = await fetch(`${BASE_URL}/api/translate/result/${encodeURIComponent(jobId)}`);
  assert.equal(resultRes.status, 404);
});

test("Production web bundle and Android assets contain no Gemini API keys", () => {
  const dirsToScan = [
    path.resolve("dist"),
    path.resolve("android/app/src/main/assets/public"),
  ];
  for (const dir of dirsToScan) {
    if (!fs.existsSync(dir)) continue;
    const walk = (current) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (/\.(js|css|html|json|webmanifest)$/i.test(entry.name)) {
          const text = fs.readFileSync(full, "utf8");
          assert.ok(!/AIzaSy[0-9A-Za-z_-]{33}/.test(text), `Found API key pattern in ${full}`);
          assert.ok(!text.includes("MY_GEMINI_API_KEY"), `Found placeholder secret in ${full}`);
        }
      }
    };
    walk(dir);
  }
});

test("Capacitor config and Android manifest enforce HTTPS-only and Arabic branding", () => {
  const cap = JSON.parse(fs.readFileSync(path.resolve("capacitor.config.json"), "utf8"));
  assert.equal(cap.appName, "ترجمة");
  assert.equal(cap.appId, "com.mostanad.translator");
  assert.equal(cap.server.androidScheme, "https");
  assert.equal(cap.server.cleartext, false);
  assert.equal(cap.android.allowMixedContent, false);
  assert.equal(cap.server.url, undefined, "App must bundle web assets locally, not wrap a remote URL");

  const manifest = fs.readFileSync(path.resolve("android/app/src/main/AndroidManifest.xml"), "utf8");
  assert.ok(manifest.includes('android:supportsRtl="true"'));
  assert.ok(manifest.includes('android:usesCleartextTraffic="false"'));
  assert.ok(manifest.includes("android.permission.INTERNET"));
  assert.ok(manifest.includes("android.permission.ACCESS_NETWORK_STATE"));

  const netCfg = fs.readFileSync(
    path.resolve("android/app/src/main/res/xml/network_security_config.xml"),
    "utf8"
  );
  assert.ok(netCfg.includes('cleartextTrafficPermitted="false"'));
});
