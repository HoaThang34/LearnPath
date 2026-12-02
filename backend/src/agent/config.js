'use strict';

const fs = require('fs');
const path = require('path');
const dns = require('node:dns');

// The provider's IPv6 (AAAA) route previously reset Node's global fetch;
// preferring IPv4 for outbound DNS lookups in this process is safe and kept.
if (typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}

function tryLoadEnv() {
  if (typeof process.loadEnvFile === 'function') {
    const candidates = [
      path.resolve(__dirname, '../../.env'),
      path.resolve(process.cwd(), '.env'),
      path.resolve(process.cwd(), 'backend/.env'),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        try {
          process.loadEnvFile(p);
          break;
        } catch {}
      }
    }
  }
}
tryLoadEnv();

// Agent configuration is read from the environment on every call so tests can
// override it. The API key is never returned to the client or logged.
// Env names are kept as OLLAMA_* for backward compatibility, but the configured
// service is an OpenAI-compatible chat API (base URL + /chat/completions).

function intFromEnv(name, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) return fallback;
  return value;
}

function getAgentConfig() {
  const apiKey = (process.env.OLLAMA_API_KEY || '').trim();
  const baseUrl = (process.env.OLLAMA_BASE_URL || 'https://api.taphoaai.info.vn/v1').trim().replace(/\/+$/, '');
  const model = (process.env.OLLAMA_MODEL || 'claude-fable-5').trim();
  return {
    enabled: process.env.AGENT_ENABLED !== '0',
    configured: Boolean(apiKey && baseUrl && model),
    apiKey,
    baseUrl,
    model,
    maxToolSteps: intFromEnv('AGENT_MAX_TOOL_STEPS', 6, { min: 1, max: 12 }),
    timeoutMs: intFromEnv('AGENT_TIMEOUT_MS', 90000, { min: 5000, max: 300000 }),
    dailyRequestLimit: intFromEnv('AGENT_DAILY_REQUEST_LIMIT', 100, { min: 1, max: 10000 }),
    burstLimit: intFromEnv('AGENT_BURST_LIMIT', 20, { min: 1, max: 1000 }),
    burstWindowMs: intFromEnv('AGENT_BURST_WINDOW_MS', 10 * 60 * 1000, { min: 1000 }),
    historyTurns: intFromEnv('AGENT_HISTORY_TURNS', 10, { min: 0, max: 50 }),
    // Stream the provider response so the UI can render an answer progressively.
    // Set AGENT_UPSTREAM_STREAM=0 to force the legacy single-shot request.
    upstreamStream: process.env.AGENT_UPSTREAM_STREAM !== '0',
    // Self-learning: extract structured user facts after each finished turn.
    memoryEnabled: process.env.AGENT_MEMORY_ENABLED !== '0',
    maxMessageLength: 2000,
  };
}

module.exports = { getAgentConfig };
