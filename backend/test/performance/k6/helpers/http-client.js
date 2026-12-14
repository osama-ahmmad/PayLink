import http from 'k6/http';
import { check } from 'k6';
import { PERF_CONFIG } from './config.js';

export function buildHeaders(token, extraHeaders = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...extraHeaders,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function apiGet(path, token, tag, extraHeaders = {}) {
  return http.get(`${PERF_CONFIG.baseUrl}${path}`, {
    headers: buildHeaders(token, extraHeaders),
    timeout: PERF_CONFIG.defaultTimeout,
    tags: { endpoint: tag || path },
  });
}

export function apiPost(
  path,
  payload,
  token,
  tag,
  extraHeaders = {},
  extraParams = {},
) {
  return http.post(`${PERF_CONFIG.baseUrl}${path}`, JSON.stringify(payload), {
    headers: buildHeaders(token, extraHeaders),
    timeout: PERF_CONFIG.defaultTimeout,
    tags: { endpoint: tag || path },
    ...extraParams,
  });
}

export function checkSuccessJson(res, expectedStatus, label) {
  return check(res, {
    [`${label}: status is ${expectedStatus}`]: (r) => r.status === expectedStatus,
    [`${label}: success envelope is true`]: (r) => {
      try {
        const parsed = r.json();
        return parsed && parsed.success === true;
      } catch {
        return false;
      }
    },
  });
}

export function uniqueKey(prefix, vu, iter) {
  return `${prefix}-${vu}-${iter}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
}
