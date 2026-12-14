/**
 * Shared k6 configuration loader reading resources/test-data/perf-config.json
 * with environment-variable overrides (BASE_URL, PERF_USERS_FILE).
 */

function resolveModuleFile(relativePath) {
  const url = import.meta.resolve(relativePath);
  const decoded = decodeURIComponent(url);
  // Windows file:///D:/... -> D:/... ; POSIX file:///path -> /path
  if (/^file:\/\/\/[A-Za-z]:/.test(decoded)) {
    return decoded.slice('file:///'.length);
  }
  return decoded.replace(/^file:\/\//, '');
}

const rawConfig = JSON.parse(
  open(resolveModuleFile('../../resources/test-data/perf-config.json')),
);

export const PERF_CONFIG = {
  baseUrl: (__ENV.BASE_URL || rawConfig.baseUrl).replace(/\/$/, ''),
  apiPrefix: rawConfig.apiPrefix,
  defaultTimeout: rawConfig.defaultTimeout,
  thresholds: rawConfig.thresholds,
};

export function loadSeededUsers() {
  const customFile = __ENV.PERF_USERS_FILE;
  const candidatePath =
    customFile ||
    resolveModuleFile('../../resources/test-data/generated-perf-users.json');
  try {
    const parsed = JSON.parse(open(candidatePath));
    if (Array.isArray(parsed.users) && parsed.users.length > 0) {
      return parsed.users;
    }
  } catch {
    // Fallback handled by suite setup()
  }
  return [];
}
