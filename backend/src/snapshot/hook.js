'use strict';

// Non-fatal snapshot capture used by automatic hooks.
//
// The primary operation (submitting a test, saving scores) has already
// committed when this runs, so a snapshot failure must not roll back or fail
// the user's request. It is never swallowed silently: the error is logged and
// returned so the route can surface it in the response.

const { captureSnapshot } = require('./store');

/**
 * @param {number} userId
 * @param {'interest_submit'|'profile_update'|'manual'} source
 * @param {{ attemptId?: number|null }} [options]
 * @returns {Promise<object>} capture result, or { created:false, reason:'error', error }
 */
async function captureAfter(userId, source, options = {}) {
  try {
    return await captureSnapshot(userId, source, options);
  } catch (error) {
    console.error(`[snapshot] Không thể chụp mốc sau sự kiện "${source}":`, error);
    return { created: false, reason: 'error', error: error.message };
  }
}

module.exports = { captureAfter };
