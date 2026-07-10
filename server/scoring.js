const MAX_POINTS = 1000;
const MIN_POINTS = 100;

// Faster correct answers earn more points, sliding from MAX_POINTS (instant)
// down to MIN_POINTS (right at the buzzer). Wrong or missing answers score 0.
function computePoints(correct, responseMs, durationMs) {
  if (!correct) return 0;
  const clampedResponseMs = Math.max(0, Math.min(responseMs, durationMs));
  const remainingFraction = durationMs > 0 ? (durationMs - clampedResponseMs) / durationMs : 0;
  return Math.round(MIN_POINTS + (MAX_POINTS - MIN_POINTS) * remainingFraction);
}

module.exports = { computePoints, MAX_POINTS, MIN_POINTS };
