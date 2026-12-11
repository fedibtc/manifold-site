// Builds the request body for a form that posts to Leads Hub's website-form
// endpoint: the form's fields as JSON plus "altcha", a solved proof-of-work
// challenge fetched from <action>/challenge. forms.js loads this module at the
// first interaction with the form and calls prepare(), so the solving (a few
// seconds on a phone) runs while the visitor types; request() then uses that
// solution, or solves a new challenge if it failed or expired.
// The same module as fedi.xyz's (fedibtc/fedi-website, assets/js/altcha-form.js),
// which Hugo bundles; this site serves it as is.
import { solveChallengeWorkers } from "./vendor/altcha-3.8.0/lib.js";

const workerURL = new URL("./vendor/altcha-3.8.0/pbkdf2-worker.js", import.meta.url);

// Leave time for the request itself before the challenge's expiry.
const EXPIRY_MARGIN_SECS = 30;

const prepared = new WeakMap();

async function solve(form) {
  const response = await fetch(`${form.action}/challenge`);
  if (!response.ok) throw new Error(String(response.status));
  const challenge = await response.json();
  const solution = await solveChallengeWorkers({
    challenge,
    concurrency: Math.min(navigator.hardwareConcurrency || 2, 8),
    createWorker: () => new Worker(workerURL),
  });
  if (!solution) throw new Error("challenge not solved");
  return { challenge, solution };
}

/** Starts solving a challenge for the form's next submission. */
export function prepare(form) {
  if (!prepared.has(form)) prepared.set(form, solve(form).catch(() => null));
}

export async function request(form) {
  // A prepared solution serves one attempt; a retry solves a new challenge.
  const ready = await prepared.get(form);
  prepared.delete(form);
  const fresh = ready && ready.challenge.parameters.expiresAt - EXPIRY_MARGIN_SECS > Date.now() / 1000;
  const { challenge, solution } = fresh ? ready : await solve(form);
  const fields = Object.fromEntries(new FormData(form));
  const altcha = btoa(JSON.stringify({ challenge, solution }));
  return {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...fields, altcha }),
  };
}
