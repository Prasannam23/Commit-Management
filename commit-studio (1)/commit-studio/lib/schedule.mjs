
/**
 * Date and schedule validation utilities.
 *
 * No Node.js imports are required.
 * This file can be shared between the browser and server.
 */

/**
 * Converts epoch milliseconds into a local date string.
 *
 * @param {number} epochMs - Date in milliseconds.
 * @param {number} tzOffsetMinutes - JavaScript timezone offset
 *                                  (Date.getTimezoneOffset()).
 * @returns {string} Date in YYYY-MM-DD format.
 */
export function localDateString(epochMs, tzOffsetMinutes) {
  if (!Number.isFinite(epochMs)) {
    return null;
  }

  return new Date(epochMs - tzOffsetMinutes * 60000)
    .toISOString()
    .slice(0, 10);
}

/**
 * Validates a list of scheduled commits.
 *
 * Rules:
 * 1. Past dates are allowed.
 * 2. Today's dates are allowed.
 * 3. Future dates are allowed.
 * 4. Every commit must have a valid date and time.
 * 5. Commits must be arranged chronologically.
 *
 * @param {Array<{epochMs: number}>} commits
 * @returns {string|null} Error message or null if valid.
 */
export function validateSchedule(commits) {
  if (!Array.isArray(commits)) {
    return "Invalid schedule: expected a list of commits.";
  }

  let prev = -Infinity;

  for (let i = 0; i < commits.length; i++) {
    const t = commits[i]?.epochMs;

    // Check that a valid date and time have been selected.
    if (!Number.isFinite(t)) {
      return `Commit ${i + 1}: pick a date and time.`;
    }

    // Check chronological ordering.
    if (t < prev) {
      return `Commit ${i + 1}: must not be earlier than commit ${i}. Keep the order.`;
    }

    prev = t;
  }

  return null;
}
