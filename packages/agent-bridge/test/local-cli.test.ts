import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildLocalCliPath,
  buildLocalCliSearchDirs,
  buildSafeChildEnv,
  commands,
  detectLocalClis,
  LOCAL_CLI_PLAN_PREFIX,
  LocalCliValidationError,
  resolveLocalCliBinary,
  runLocalCliTask,
  validateLocalCliCwd,
  type LocalCliAgent,
} from "../src/index.js";

const tempDirs: string[] = [];
function makeTmpDir(prefix = "prodspan-local-cli-"): string {
  const dir = mkdtempSync(join("/tmp", prefix));
  tempDirs.push(dir);
  return dir;
}

function writeExecutable(dir: string, name: string, script: string): string {
  const file = join(dir, name);
  writeFileSync(file, script, { encoding: "utf8", mode: 0o755 });
  chmodSync(file, 0o755);
  return file;
}

afterEach(() => {
  vi.unstubAllEnvs();
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("local CLI PATH expansion and env scrubbing", () => {
  it("expands macOS PATH with safe absolute dirs, drops relative/dot entries, and sorts nvm desc", () => {
    const fakeHome = makeTmpDir("prodspan-home-");
    mkdirSync(join(fakeHome, ".nvm", "versions", "node", "v20.11.0", "bin"), { recursive: true });
    mkdirSync(join(fakeHome, ".nvm", "versions", "node", "v22.14.0", "bin"), { recursive: true });
    mkdirSync(join(fakeHome, ".nvm", "versions", "node", "v22.2.0", "bin"), { recursive: true });

    const dirs = buildLocalCliSearchDirs({
      platform: "darwin",
      homeDir: fakeHome,
      env: { PATH: "/usr/bin:.:./rel:/bin:/usr/bin" },
    });

    expect(dirs[0]).toBe("/usr/bin");
    expect(dirs[1]).toBe("/bin");
    expect(dirs).not.toContain(".");
    expect(dirs).not.toContain("./rel");
    expect(dirs).toContain("/opt/homebrew/bin");
    expect(dirs).toContain("/usr/local/bin");
    expect(dirs).toContain(join(fakeHome, ".local", "bin"));
    expect(dirs).toContain(join(fakeHome, ".antigravity", "antigravity", "bin"));
    expect(dirs).toContain("/Applications/Cursor.app/Contents/Resources/app/bin");

    const idx2214 = dirs.indexOf(join(fakeHome, ".nvm", "versions", "node", "v22.14.0", "bin"));
    const idx2202 = dirs.indexOf(join(fakeHome, ".nvm", "versions", "node", "v22.2.0", "bin"));
    const idx2011 = dirs.indexOf(join(fakeHome, ".nvm", "versions", "node", "v20.11.0", "bin"));
    expect(idx2214).toBeGreaterThan(-1);
    expect(idx2214).toBeLessThan(idx2202);
    expect(idx2202).toBeLessThan(idx2011);
  });

  it("formats platform-specific PATH lists for Linux and Windows without relative entries", () => {
    const linuxPath = buildLocalCliPath({
      platform: "linux",
      homeDir: "/home/tester",
      env: { PATH: ".:/usr/bin" },
    });
    expect(linuxPath.split(":")).toContain("/home/tester/.local/bin");
    expect(linuxPath.split(":")).not.toContain(".");

    const winPath = buildLocalCliPath({
      platform: "win32",
      homeDir: "C:\\Users\\tester",
      env: {
        PATH: ".;C:\\Windows\\System32",
        APPDATA: "C:\\Users\\tester\\AppData\\Roaming",
        LOCALAPPDATA: "C:\\Users\\tester\\AppData\\Local",
        ProgramFiles: "C:\\Program Files",
      },
    });
    const parts = winPath.split(";");
    expect(parts[0]).toBe("C:\\Windows\\System32");
    expect(parts).not.toContain(".");
    expect(parts).toContain("C:\\Users\\tester\\AppData\\Roaming\\npm");
    expect(parts).toContain("C:\\Users\\tester\\.local\\bin");
  });

  it("scrubs ProdSpan secrets and dangerous loader variables from child env", () => {
    const safe = buildSafeChildEnv({
      platform: "darwin",
      homeDir: "/Users/tester",
      env: {
        HOME: "/Users/tester",
        USER: "tester",
        LANG: "en_US.UTF-8",
        PATH: "/usr/bin",
        PRODSPAN_VAULT_KEY: "super-secret-vault-key",
        PRODSPAN_SESSION_SECRET: "super-secret-session",
        PRODSPAN_DESKTOP_DATA: "/Users/tester/Library/Application Support/ProdSpan/workspace",
        DATABASE_URL: "postgres://user:pass@localhost/db",
        REDIS_URL: "redis://127.0.0.1:6379",
        NODE_OPTIONS: "--require /tmp/evil.js",
        DYLD_INSERT_LIBRARIES: "/tmp/evil.dylib",
        LD_PRELOAD: "/tmp/evil.so",
        NODE_EXTRA_CA_CERTS: "/tmp/evil.pem",
        HTTP_PROXY: "http://proxy.internal:8080",
      },
    });

    expect(safe.HOME).toBe("/Users/tester");
    expect(safe.USER).toBe("tester");
    expect(safe.HTTP_PROXY).toBe("http://proxy.internal:8080");
    expect(safe.NO_COLOR).toBe("1");
    expect(safe.PATH).toContain("/opt/homebrew/bin");
    expect(safe.PRODSPAN_VAULT_KEY).toBeUndefined();
    expect(safe.PRODSPAN_SESSION_SECRET).toBeUndefined();
    expect(safe.PRODSPAN_DESKTOP_DATA).toBeUndefined();
    expect(safe.DATABASE_URL).toBeUndefined();
    expect(safe.REDIS_URL).toBeUndefined();
    expect(safe.NODE_OPTIONS).toBeUndefined();
    expect(safe.DYLD_INSERT_LIBRARIES).toBeUndefined();
    expect(safe.LD_PRELOAD).toBeUndefined();
    expect(safe.NODE_EXTRA_CA_CERTS).toBeUndefined();
  });
});

describe("local CLI detection", () => {
  it("detects executable allowlisted binaries while ignoring directories and non-executable files", () => {
    const binDir = makeTmpDir("prodspan-bin-");
    const emptyHome = makeTmpDir("prodspan-empty-home-");

    // Executable file for antigravity (agy) and claude_code (claude)
    const agyPath = writeExecutable(binDir, "agy", "#!/bin/sh\necho ok\n");
    const claudePath = writeExecutable(binDir, "claude", "#!/bin/sh\necho ok\n");
    // Directory named `codex` (has X_OK on POSIX!) — must NOT be detected as executable binary
    mkdirSync(join(binDir, "codex"), { mode: 0o755 });
    // Non-executable file named `gemini` — must NOT be detected
    writeFileSync(join(binDir, "gemini"), "#!/bin/sh\necho no\n", { mode: 0o644 });

    // Use a minimal isolated PATH that points only to binDir (plus nonexistent dirs from fake home)
    const detected = detectLocalClis({
      platform: "linux",
      homeDir: emptyHome,
      env: { PATH: binDir },
    });

    const byAgent = Object.fromEntries(detected.map((d) => [d.agent, d]));
    expect(byAgent.antigravity?.installed).toBe(true);
    expect(byAgent.antigravity?.binary_path).toBe(agyPath);
    expect(byAgent.antigravity?.read_only_flags).toEqual([...commands.antigravity.slice(1)]);
    expect(byAgent.antigravity?.execution_mode).toBe("plan_first_human_confirmed");

    expect(byAgent.claude_code?.installed).toBe(true);
    expect(byAgent.claude_code?.binary_path).toBe(claudePath);

    // Ensure our binDir directory/non-exec entries weren't picked up
    expect(byAgent.codex_cli?.binary_path).not.toBe(join(binDir, "codex"));
    expect(byAgent.gemini_cli?.binary_path).not.toBe(join(binDir, "gemini"));
    expect(resolveLocalCliBinary("custom_mcp" as unknown as LocalCliAgent)).toBeNull();
  });
});

describe("strict local_cwd validation", () => {
  it("accepts a real project directory and canonicalizes safe symlinks", () => {
    const parent = makeTmpDir("prodspan-proj-");
    const repo = join(parent, "my-repo");
    const alias = join(parent, "my-repo-link");
    mkdirSync(repo);
    symlinkSync(repo, alias);

    const canonical = validateLocalCliCwd(alias, { homeDir: "/Users/other-home" });
    expect(canonical).toBe(validateLocalCliCwd(repo, { homeDir: "/Users/other-home" }));
  });

  it("rejects empty, relative, missing, non-directory, and control-char paths", () => {
    const parent = makeTmpDir("prodspan-badcwd-");
    const file = join(parent, "README.md");
    writeFileSync(file, "hello");

    expect(() => validateLocalCliCwd("")).toThrowError(LocalCliValidationError);
    try {
      validateLocalCliCwd("   ");
    } catch (e) {
      expect((e as LocalCliValidationError).code).toBe("LOCAL_CWD_REQUIRED");
    }

    try {
      validateLocalCliCwd("./relative/repo");
    } catch (e) {
      expect((e as LocalCliValidationError).code).toBe("LOCAL_CWD_NOT_ABSOLUTE");
    }

    try {
      validateLocalCliCwd(join(parent, "does-not-exist"));
    } catch (e) {
      expect((e as LocalCliValidationError).code).toBe("LOCAL_CWD_NOT_FOUND");
    }

    try {
      validateLocalCliCwd(file);
    } catch (e) {
      expect((e as LocalCliValidationError).code).toBe("LOCAL_CWD_NOT_DIRECTORY");
    }

    try {
      validateLocalCliCwd(parent + "\0evil");
    } catch (e) {
      expect((e as LocalCliValidationError).code).toBe("LOCAL_CWD_DISALLOWED");
    }
  });

  it("rejects root, home, system dirs, sensitive home subdirs, symlink escapes, and desktop data/userData dirs", () => {
    const fakeHome = makeTmpDir("prodspan-home-guard-");
    const sshDir = join(fakeHome, ".ssh");
    const awsDir = join(fakeHome, ".aws");
    const gcloudDir = join(fakeHome, ".config", "gcloud");
    const keychainDir = join(fakeHome, "Library", "Keychains");
    mkdirSync(sshDir, { recursive: true });
    mkdirSync(awsDir, { recursive: true });
    mkdirSync(gcloudDir, { recursive: true });
    mkdirSync(keychainDir, { recursive: true });

    const userData = makeTmpDir("prodspan-userdata-");
    const desktopData = join(userData, "workspace");
    const desktopSub = join(desktopData, "postgres");
    mkdirSync(desktopSub, { recursive: true });
    vi.stubEnv("PRODSPAN_DESKTOP_DATA", desktopData);

    const escapeParent = makeTmpDir("prodspan-escape-");
    const symlinkToEtc = join(escapeParent, "etc-link");
    symlinkSync("/etc", symlinkToEtc);
    const symlinkToData = join(escapeParent, "data-link");
    symlinkSync(desktopData, symlinkToData);

    const forbidden = [
      "/",
      fakeHome,
      "/tmp",
      "/etc",
      "/var",
      "/usr",
      sshDir,
      awsDir,
      gcloudDir,
      keychainDir,
      userData,
      desktopData,
      desktopSub,
      symlinkToEtc,
      symlinkToData,
    ].filter((p) => existsSync(p));

    for (const dir of forbidden) {
      expect(() => validateLocalCliCwd(dir, { homeDir: fakeHome })).toThrowError(LocalCliValidationError);
      try {
        validateLocalCliCwd(dir, { homeDir: fakeHome });
      } catch (e) {
        expect((e as LocalCliValidationError).code).toBe("LOCAL_CWD_DISALLOWED");
      }
    }
  });
});

describe("local CLI execution safety", () => {
  it("runs fixed read-only argv with shell:false, scrubbed env, canonical cwd, and literal stdin prompt", async () => {
    const binDir = makeTmpDir("prodspan-exec-bin-");
    const repoDir = makeTmpDir("prodspan-exec-repo-");
    const markerFile = join(repoDir, "pwned");

    writeExecutable(
      binDir,
      "agy",
      `#!${process.execPath}
const fs = require("node:fs");
const input = fs.readFileSync(0, "utf8");
process.stdout.write(JSON.stringify({
  argv: process.argv.slice(2),
  cwd: process.cwd(),
  vault: process.env.PRODSPAN_VAULT_KEY || null,
  session: process.env.PRODSPAN_SESSION_SECRET || null,
  nodeOpts: process.env.NODE_OPTIONS || null,
  stdin: input,
}));
`,
    );

    const maliciousPrompt = `Investigate checkout $(touch ${markerFile}) \`touch ${markerFile}\`; touch ${markerFile}`;
    const started = vi.fn();
    const res = await runLocalCliTask({
      agent: "antigravity",
      cwd: repoDir,
      prompt: maliciousPrompt,
      timeoutMs: 15000,
      env: {
        PATH: binDir,
        HOME: "/tmp/fake-home-exec",
        PRODSPAN_VAULT_KEY: "secret-vault-should-not-leak",
        PRODSPAN_SESSION_SECRET: "secret-session-should-not-leak",
        NODE_OPTIONS: "--max-old-space-size=64",
      },
      homeDir: "/tmp/fake-home-exec",
      onStart: started,
    });

    expect(res.status).toBe("completed");
    expect(res.exitCode).toBe(0);
    expect(started).toHaveBeenCalledOnce();
    expect(existsSync(markerFile)).toBe(false);

    const parsed = JSON.parse(res.text);
    expect(parsed.argv).toEqual([...commands.antigravity.slice(1)]);
    expect(parsed.cwd).toBe(validateLocalCliCwd(repoDir, { homeDir: "/tmp/fake-home-exec" }));
    expect(parsed.vault).toBeNull();
    expect(parsed.session).toBeNull();
    expect(parsed.nodeOpts).toBeNull();
    expect(parsed.stdin).toBe(LOCAL_CLI_PLAN_PREFIX + maliciousPrompt);
  });

  it("redacts secrets from stderr on CLI failure", async () => {
    const binDir = makeTmpDir("prodspan-err-bin-");
    const repoDir = makeTmpDir("prodspan-err-repo-");
    writeExecutable(
      binDir,
      "agy",
      `#!${process.execPath}
process.stderr.write("Auth failed for sk-secretkey1234567890 and token=my-private-token\\n");
process.exit(1);
`,
    );

    const res = await runLocalCliTask({
      agent: "antigravity",
      cwd: repoDir,
      prompt: "Plan a fix.",
      env: { PATH: binDir, HOME: "/tmp/fake-home-err" },
      homeDir: "/tmp/fake-home-err",
    });

    expect(res.status).toBe("failed");
    expect(res.exitCode).toBe(1);
    expect(res.error).toContain("[redacted]");
    expect(res.error).not.toContain("sk-secretkey1234567890");
    expect(res.error).not.toContain("my-private-token");
  });

  it("aborts an in-flight local CLI cleanly on cancellation and fails on oversized output", async () => {
    const binDir = makeTmpDir("prodspan-abort-bin-");
    const repoDir = makeTmpDir("prodspan-abort-repo-");

    writeExecutable(
      binDir,
      "agy",
      `#!${process.execPath}
setTimeout(() => { process.stdout.write("too late"); }, 30000);
`,
    );

    const controller = new AbortController();
    const pending = runLocalCliTask({
      agent: "antigravity",
      cwd: repoDir,
      prompt: "Plan a fix.",
      signal: controller.signal,
      env: { PATH: binDir, HOME: "/tmp/fake-home-abort" },
      homeDir: "/tmp/fake-home-abort",
      onStart: () => setTimeout(() => controller.abort(), 50),
    });

    const cancelled = await pending;
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.text).toBe("");

    // Oversized output (>50,000 chars) must terminate and fail
    writeExecutable(
      binDir,
      "agy",
      `#!${process.execPath}
process.stdout.write("x".repeat(60000));
`,
    );
    const oversized = await runLocalCliTask({
      agent: "antigravity",
      cwd: repoDir,
      prompt: "Plan a fix.",
      env: { PATH: binDir, HOME: "/tmp/fake-home-abort" },
      homeDir: "/tmp/fake-home-abort",
    });
    expect(oversized.status).toBe("failed");
    expect(oversized.error).toMatch(/size/i);
  });
});
