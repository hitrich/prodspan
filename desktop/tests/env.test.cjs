const assert = require("node:assert/strict");
const { test } = require("node:test");
const { buildWorkerEnv, resolveWorkerPath } = require("../src/env.cjs");

test("enriches minimal Finder-launched macOS PATH with existing CLI directories and latest nvm semver", () => {
  const existing = new Set([
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/Users/alice/.local/bin",
    "/Users/alice/.antigravity/antigravity/bin",
    "/Applications/Cursor.app/Contents/Resources/app/bin",
    "/Users/alice/.npm-global/bin",
    "/Users/alice/.nvm/versions/node/v18.20.4/bin",
    "/Users/alice/.nvm/versions/node/v22.14.0/bin",
    "/Users/alice/.nvm/versions/node/v20.11.1/bin",
  ]);
  const resolved = resolveWorkerPath({
    platform: "darwin",
    homeDir: "/Users/alice",
    env: {
      HOME: "/Users/alice",
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin:.:./relative:/bad/../traversal:/opt/homebrew/bin",
    },
    isDirectory: (dir) => existing.has(dir),
    readdirSync: (dir) =>
      dir === "/Users/alice/.nvm/versions/node"
        ? ["v18.20.4", "v20.11.1", "v22.14.0", "not-a-version"]
        : [],
  });

  const parts = resolved.split(":");
  // Existing safe system PATH entries stay first (preventing shadowing), deduplicated, and relative/traversal entries dropped.
  assert.deepEqual(parts.slice(0, 5), ["/usr/bin", "/bin", "/usr/sbin", "/sbin", "/opt/homebrew/bin"]);
  assert.ok(!parts.includes("."));
  assert.ok(!parts.includes("./relative"));
  assert.ok(!parts.includes("/bad/../traversal"));
  // Curated existing directories are appended, non-existent directories are omitted.
  assert.ok(parts.includes("/usr/local/bin"));
  assert.ok(parts.includes("/Users/alice/.local/bin"));
  assert.ok(parts.includes("/Users/alice/.antigravity/antigravity/bin"));
  assert.ok(parts.includes("/Applications/Cursor.app/Contents/Resources/app/bin"));
  assert.ok(parts.includes("/Users/alice/.npm-global/bin"));
  assert.ok(!parts.includes("/Users/alice/.cargo/bin"));
  // nvm directories are sorted semver descending.
  const idx22 = parts.indexOf("/Users/alice/.nvm/versions/node/v22.14.0/bin");
  const idx20 = parts.indexOf("/Users/alice/.nvm/versions/node/v20.11.1/bin");
  const idx18 = parts.indexOf("/Users/alice/.nvm/versions/node/v18.20.4/bin");
  assert.ok(idx22 > 0 && idx22 < idx20 && idx20 < idx18);
  // Deduplicated: /opt/homebrew/bin appears only once.
  assert.equal(parts.filter((entry) => entry === "/opt/homebrew/bin").length, 1);
});

test("enriches Linux and Windows worker PATH safely with platform-appropriate delimiters", () => {
  const linuxDirs = new Set([
    "/usr/local/bin",
    "/home/bob/.local/bin",
    "/home/bob/.antigravity/antigravity/bin",
    "/snap/bin",
  ]);
  const linuxPath = resolveWorkerPath({
    platform: "linux",
    homeDir: "/home/bob",
    env: { HOME: "/home/bob", PATH: "/usr/bin:/bin" },
    isDirectory: (dir) => linuxDirs.has(dir),
    readdirSync: () => [],
  });
  assert.deepEqual(linuxPath.split(":"), [
    "/usr/bin",
    "/bin",
    "/usr/local/bin",
    "/home/bob/.local/bin",
    "/home/bob/.antigravity/antigravity/bin",
    "/snap/bin",
  ]);

  const winDirs = new Set([
    "C:\\Users\\Carol\\AppData\\Roaming\\npm",
    "C:\\Users\\Carol\\AppData\\Local\\Programs\\cursor\\resources\\app\\bin",
    "C:\\Users\\Carol\\.local\\bin",
    "C:\\Program Files\\nodejs",
  ]);
  const winPath = resolveWorkerPath({
    platform: "win32",
    homeDir: "C:\\Users\\Carol",
    env: {
      USERPROFILE: "C:\\Users\\Carol",
      APPDATA: "C:\\Users\\Carol\\AppData\\Roaming",
      LOCALAPPDATA: "C:\\Users\\Carol\\AppData\\Local",
      ProgramFiles: "C:\\Program Files",
      Path: '"C:\\Windows\\System32";relative\\dir;C:\\Program Files\\nodejs\\',
    },
    isDirectory: (dir) => winDirs.has(dir),
    readdirSync: () => [],
  });
  assert.deepEqual(winPath.split(";"), [
    "C:\\Windows\\System32",
    "C:\\Program Files\\nodejs\\",
    "C:\\Users\\Carol\\AppData\\Roaming\\npm",
    "C:\\Users\\Carol\\AppData\\Local\\Programs\\cursor\\resources\\app\\bin",
    "C:\\Users\\Carol\\.local\\bin",
  ]);
});

test("buildWorkerEnv forwards allowlisted runtime and PRODSPAN_OAUTH_* vars while blocking unsafe vars", () => {
  const workerEnv = buildWorkerEnv({
    platform: "darwin",
    homeDir: "/Users/alice",
    debug: true,
    isDirectory: (dir) => dir === "/opt/homebrew/bin",
    readdirSync: () => [],
    env: {
      HOME: "/Users/alice",
      PATH: "/usr/bin:/bin",
      XDG_CONFIG_HOME: "/Users/alice/.config",
      XDG_STATE_HOME: "/Users/alice/.local/state",
      HTTPS_PROXY: "http://proxy.corp:8080",
      PRODSPAN_OAUTH_GITHUB_CLIENT_ID: "Ov23liTest",
      PRODSPAN_OAUTH_GITHUB_CLIENT_SECRET: "gh_secret",
      PRODSPAN_OAUTH_POSTHOG_SCOPES: "query:read project:read",
      NODE_EXTRA_CA_CERTS: "/tmp/untrusted-ca.pem",
      NODE_OPTIONS: "--require /tmp/evil.js",
      ELECTRON_RUN_AS_NODE: "1",
      PRODSPAN_VAULT_KEY: "should-not-inherit",
      AWS_SECRET_ACCESS_KEY: "secret",
      PRODSPAN_OAUTH_lowercase: "ignored",
    },
  });

  assert.equal(workerEnv.HOME, "/Users/alice");
  assert.equal(workerEnv.PATH, "/usr/bin:/bin:/opt/homebrew/bin");
  assert.equal(workerEnv.XDG_CONFIG_HOME, "/Users/alice/.config");
  assert.equal(workerEnv.XDG_STATE_HOME, "/Users/alice/.local/state");
  assert.equal(workerEnv.HTTPS_PROXY, "http://proxy.corp:8080");
  assert.equal(workerEnv.PRODSPAN_OAUTH_GITHUB_CLIENT_ID, "Ov23liTest");
  assert.equal(workerEnv.PRODSPAN_OAUTH_GITHUB_CLIENT_SECRET, "gh_secret");
  assert.equal(workerEnv.PRODSPAN_OAUTH_POSTHOG_SCOPES, "query:read project:read");
  assert.equal(workerEnv.PRODSPAN_DIAGNOSTICS, "1");

  assert.equal(workerEnv.NODE_EXTRA_CA_CERTS, undefined);
  assert.equal(workerEnv.NODE_OPTIONS, undefined);
  assert.equal(workerEnv.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(workerEnv.PRODSPAN_VAULT_KEY, undefined);
  assert.equal(workerEnv.AWS_SECRET_ACCESS_KEY, undefined);
  assert.equal(workerEnv.PRODSPAN_OAUTH_lowercase, undefined);
});
