'use strict';

const STALE_CODES = [
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
];

/**
 * The tokens FCM reported as dead. `responses` comes from a multicast send
 * and is in the same order as `tokens`.
 */
function staleTokenErrors(tokens, responses) {
  return tokens.filter(
    (_, i) =>
      !responses[i].success && STALE_CODES.includes(responses[i].error?.code),
  );
}

module.exports = { staleTokenErrors };
