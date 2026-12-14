export const titleCaseName = (s) => String(s || '').trim().split(/(\s+|-)/)
  .map((w) => (w.length > 0 && w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join('');
