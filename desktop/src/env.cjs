const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const BASE_ENV_KEYS = [
  "HOME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TMPDIR",
  "TMP",
  "TEMP",
  "SystemRoot",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "WINDIR",
  "USER",
  "LOGNAME",
  "TZ",
  "LD_LIBRARY_PATH",
  "SHELL",
  "TERM",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_STATE_HOME",
  "PATHEXT",
  "COMSPEC",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "HOMEDRIVE",
  "HOMEPATH",
  "SSL_CERT_FILE",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
];

const OAUTH_ENV_KEY = /^PRODSPAN_OAUTH_[A-Z0-9_]+$/;
const NVM_VERSION = /^v(\d+)\.(\d+)\.(\d+)$/;

function defaultIsDirectory(candidate) {
  try {
    return fs.statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

function isAbsoluteForPlatform(entry, platform) {
  if (typeof entry !== "string" || !entry || /[\0\r\n]/.test(entry)) return false;
  if (platform === "win32") {
    return /^(?:[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/.test(entry);
  }
  return entry.startsWith("/");
}

function cleanPathEntry(raw, platform) {
  if (typeof raw !== "string") return "";
  let value = raw.trim();
  if (platform === "win32" && value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    value = value.slice(1, -1).trim();
  }
  if (!isAbsoluteForPlatform(value, platform)) return "";
  if (platform !== "win32" && value.split("/").includes("..")) return "";
  if (platform === "win32" && value.split(/[\\/]/).includes("..")) return "";
  return value;
}

function dedupeKey(entry, platform) {
  let normalized = entry;
  if (platform === "win32") {
    normalized = normalized.replace(/[\\/]+$/, "");
    if (/^[a-zA-Z]:$/.test(normalized)) normalized += "\\";
    return normalized.toLowerCase();
  }
  if (normalized.length > 1) normalized = normalized.replace(/\/+$/, "");
  return platform === "darwin" ? normalized.toLowerCase() : normalized;
}

function nvmBinDirectories(homeDir, readdirSync, isDirectory) {
  if (!homeDir || !homeDir.startsWith("/")) return [];
  const root = path.posix.join(homeDir, ".nvm", "versions", "node");
  let entries;
  try {
    entries = readdirSync(root);
  } catch {
    return [];
  }
  if (!Array.isArray(entries)) return [];
  const parsed = [];
  for (const name of entries) {
    const match = typeof name === "string" && NVM_VERSION.exec(name);
    if (!match) continue;
    parsed.push({
      name,
      major: Number(match[1]),
      minor: Number(match[2]),
      patch: Number(match[3]),
    });
  }
  parsed.sort((a, b) => b.major - a.major || b.minor - a.minor || b.patch - a.patch);
  const dirs = [];
  for (const item of parsed) {
    const bin = path.posix.join(root, item.name, "bin");
    if (isDirectory(bin)) {
      dirs.push(bin);
      if (dirs.length >= 5) break;
    }
  }
  return dirs;
}

function candidateDirectories({ env, platform, homeDir, readdirSync, isDirectory }) {
  const join = platform === "win32" ? path.win32.join : path.posix.join;
  const hasHome = isAbsoluteForPlatform(homeDir, platform);

  if (platform === "darwin") {
    return [
      "/opt/homebrew/bin",
      "/opt/homebrew/sbin",
      "/usr/local/bin",
      "/usr/local/sbin",
      ...(hasHome
        ? [
            join(homeDir, ".local", "bin"),
            join(homeDir, ".antigravity", "antigravity", "bin"),
            join(homeDir, ".npm-global", "bin"),
            join(homeDir, ".npm", "bin"),
            join(homeDir, "Library", "pnpm"),
            join(homeDir, ".pnpm-global", "bin"),
            join(homeDir, ".volta", "bin"),
            join(homeDir, ".bun", "bin"),
            join(homeDir, ".cargo", "bin"),
            join(homeDir, ".yarn", "bin"),
            join(homeDir, ".asdf", "shims"),
            join(homeDir, ".mise", "shims"),
            join(homeDir, ".local", "share", "mise", "shims"),
            ...nvmBinDirectories(homeDir, readdirSync, isDirectory),
          ]
        : []),
      "/Applications/Antigravity.app/Contents/Resources/app/bin",
      "/Applications/Cursor.app/Contents/Resources/app/bin",
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
    ];
  }

  if (platform === "win32") {
    const appData = cleanPathEntry(env.APPDATA || "", "win32");
    const localAppData = cleanPathEntry(env.LOCALAPPDATA || "", "win32");
    const programFiles = cleanPathEntry(env.ProgramFiles || "", "win32");
    return [
      ...(appData ? [join(appData, "npm")] : []),
      ...(localAppData
        ? [
            join(localAppData, "Programs", "cursor", "resources", "app", "bin"),
            join(localAppData, "Programs", "antigravity", "bin"),
            join(localAppData, "Programs", "Antigravity", "resources", "app", "bin"),
            join(localAppData, "pnpm"),
          ]
        : []),
      ...(hasHome
        ? [
            join(homeDir, ".local", "bin"),
            join(homeDir, ".antigravity", "antigravity", "bin"),
            join(homeDir, ".volta", "bin"),
            join(homeDir, ".bun", "bin"),
            join(homeDir, ".cargo", "bin"),
          ]
        : []),
      ...(programFiles ? [join(programFiles, "nodejs")] : []),
    ];
  }

  return [
    "/usr/local/bin",
    "/usr/local/sbin",
    ...(hasHome
      ? [
          join(homeDir, ".local", "bin"),
          join(homeDir, ".antigravity", "antigravity", "bin"),
          join(homeDir, ".npm-global", "bin"),
          join(homeDir, ".npm", "bin"),
          join(homeDir, ".local", "share", "pnpm"),
          join(homeDir, ".pnpm-global", "bin"),
          join(homeDir, ".volta", "bin"),
          join(homeDir, ".bun", "bin"),
          join(homeDir, ".cargo", "bin"),
          join(homeDir, ".yarn", "bin"),
          join(homeDir, ".asdf", "shims"),
          join(homeDir, ".mise", "shims"),
          join(homeDir, ".local", "share", "mise", "shims"),
          ...nvmBinDirectories(homeDir, readdirSync, isDirectory),
        ]
      : []),
    "/snap/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ];
}

function resolveWorkerPath({
  env = process.env,
  platform = process.platform,
  homeDir = env.HOME || env.USERPROFILE || os.homedir(),
  isDirectory = defaultIsDirectory,
  readdirSync = fs.readdirSync,
} = {}) {
  const delimiter = platform === "win32" ? ";" : ":";
  const rawPath = platform === "win32" ? env.PATH ?? env.Path ?? "" : env.PATH ?? "";
  const seen = new Set();
  const entries = [];

  const append = (raw) => {
    const cleaned = cleanPathEntry(raw, platform);
    if (!cleaned) return;
    const key = dedupeKey(cleaned, platform);
    if (seen.has(key)) return;
    seen.add(key);
    entries.push(cleaned);
  };

  if (typeof rawPath === "string" && rawPath) {
    for (const part of rawPath.split(delimiter)) append(part);
  }

  for (const dir of candidateDirectories({ env, platform, homeDir, readdirSync, isDirectory })) {
    const cleaned = cleanPathEntry(dir, platform);
    if (!cleaned) continue;
    const key = dedupeKey(cleaned, platform);
    if (seen.has(key)) continue;
    if (isDirectory(cleaned)) {
      seen.add(key);
      entries.push(cleaned);
    }
  }

  return entries.join(delimiter);
}

function buildWorkerEnv({
  env = process.env,
  platform = process.platform,
  homeDir = env.HOME || env.USERPROFILE || os.homedir(),
  debug = false,
  isDirectory = defaultIsDirectory,
  readdirSync = fs.readdirSync,
} = {}) {
  const result = {};
  for (const key of BASE_ENV_KEYS) {
    if (typeof env[key] === "string" && env[key].length > 0) {
      result[key] = env[key];
    }
  }
  for (const [key, value] of Object.entries(env)) {
    if (OAUTH_ENV_KEY.test(key) && typeof value === "string" && value.length > 0) {
      result[key] = value;
    }
  }
  const resolvedPath = resolveWorkerPath({ env, platform, homeDir, isDirectory, readdirSync });
  if (resolvedPath) result.PATH = resolvedPath;
  if (debug) result.PRODSPAN_DIAGNOSTICS = "1";
  return result;
}

module.exports = {
  BASE_ENV_KEYS,
  OAUTH_ENV_KEY,
  resolveWorkerPath,
  buildWorkerEnv,
};
