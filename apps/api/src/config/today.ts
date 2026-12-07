/** Today in Europe/Sarajevo as `YYYY-MM-DD` (tech spec 02 §2.7: dates are zoned, never the server's UTC day). */
export function sarajevoToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Sarajevo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
