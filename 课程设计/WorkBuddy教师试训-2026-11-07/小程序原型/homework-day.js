const dayPattern = /^\d{4}-\d{2}-\d{2}$/;

// PostgreSQL DATE may reach JSON as a UTC timestamp for local midnight.
// The homework calendar uses the school's Asia/Shanghai date.
function homeworkDay(value) {
  const text = String(value || '');
  if (dayPattern.test(text)) return text;
  if (!/T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(text)) return '';
  const instant = Date.parse(text);
  return Number.isFinite(instant) ? new Date(instant + 8 * 3600000).toISOString().slice(0, 10) : '';
}

module.exports = {homeworkDay};
