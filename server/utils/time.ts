export function getStartOfDay() {
  const now = Date.now();
  return now - (now % 86400000);
}

export function getStartOfHour() {
  const now = Date.now();
  return now - (now % 3600000);
}
