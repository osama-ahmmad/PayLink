/**
 * Dynamic step progress logger for k6 performance suites.
 * Prints clear step markers during setup(), scenario phases, and teardown().
 */

export function logPerfStep(suiteName, stepNumber, message) {
  console.log(`[${suiteName}] ▶ Step ${stepNumber}: ${message}`);
}

export function logPerfStepDone(suiteName, stepNumber, message) {
  console.log(`[${suiteName}] ✔ Step ${stepNumber}: ${message}`);
}
