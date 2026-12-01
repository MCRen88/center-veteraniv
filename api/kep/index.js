// Runs verifier.cjs in a worker thread and exposes an async verify() for the api service.
// The worker is started once and restarted after a crash; requests are answered in order.

import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

const WORKER_FILE = fileURLToPath(new URL('./verifier.cjs', import.meta.url));
const VERIFY_TIMEOUT_MS = Number(process.env.KEP_VERIFY_TIMEOUT_MS || 120000);

export class KepVerifierError extends Error {
  constructor(code, message, euCode) {
    super(message);
    this.code = code;
    this.euCode = euCode;
  }
}

let worker = null;
let ready = null; // Promise<void> resolved when the library is initialized
let state = { status: 'stopped', error: null, offline: false };
let nextId = 1;
const pending = new Map();

function failAll(error) {
  for (const { reject, timer } of pending.values()) {
    clearTimeout(timer);
    reject(error);
  }
  pending.clear();
}

function start() {
  state = { status: 'starting', error: null, offline: false };
  const w = new Worker(WORKER_FILE);
  worker = w;
  let rejectReady = () => {};
  ready = new Promise((resolve, reject) => {
    rejectReady = reject;
    const onReady = (msg) => {
      if (!msg || typeof msg.ready !== 'boolean') return;
      w.off('message', onReady);
      if (msg.ready) {
        state = { status: 'ready', error: null, offline: Boolean(msg.offline) };
        resolve();
      } else {
        state = { status: 'failed', error: msg.error, offline: false };
        reject(new KepVerifierError('library_init', `IIT library init failed: ${msg.error?.message || ''}`));
      }
    };
    w.on('message', onReady);
  });
  // A failed start is reported to callers of verify(); keep it from becoming an unhandled rejection.
  ready.catch(() => {});

  w.on('message', (msg) => {
    if (!msg || msg.id === undefined) return;
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.ok) entry.resolve(msg.result);
    else entry.reject(new KepVerifierError(msg.error?.code || 'verify_failed', msg.error?.message || '', msg.error?.euCode));
  });

  w.on('error', (err) => {
    console.error('KEP verifier worker error:', err);
  });

  w.on('exit', (code) => {
    console.error(`KEP verifier worker exited with code ${code}`);
    // The worker may die before it reports readiness (for example, the library files are missing).
    rejectReady(new KepVerifierError('worker_exit', 'Signature verifier stopped'));
    if (worker !== w) return; // an old worker that was already replaced
    worker = null;
    ready = null;
    state = { status: 'stopped', error: { code: 'worker_exit', message: `exit ${code}` }, offline: false };
    failAll(new KepVerifierError('worker_exit', 'Signature verifier stopped'));
  });
}

/** Starts the worker in the background (the library takes several seconds to load). */
export function warmUp() {
  if (!worker) start();
  return ready;
}

export function verifierStatus() {
  return { ...state };
}

/**
 * Verifies a CAdES signature.
 * @param {Uint8Array | null} data  the signed bytes (detached signature) or null (enveloped: data inside)
 * @param {string} signBase64  the signature (.p7s) in base64
 */
export async function verifySignature(data, signBase64) {
  if (worker && state.status === 'failed') {
    // The last start failed (for example, a CA file was missing): try a fresh worker.
    const old = worker;
    worker = null;
    old.terminate();
  }
  if (!worker) start();
  await ready;

  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new KepVerifierError('timeout', 'Signature verification timed out'));
      // A stuck synchronous call cannot be interrupted: restart the worker.
      worker?.terminate();
    }, VERIFY_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    worker.postMessage({ id, cmd: 'verify', data, sign: signBase64 });
  });
}

/** Verifies a detached CAdES signature over `data`. */
export function verifyDetached(data, signBase64) {
  return verifySignature(data, signBase64);
}
