// The IIT library reports times (signing time, timestamps, certificate validity) as wall-clock time in
// Ukraine (checked 2026-12-01: a certificate with notBefore 20:31:01 GMT came back as 22:31:01), and its
// SystemTimeToDate() builds a Date from those fields in the process time zone. This converts such a Date
// to the real instant. KEP_LIBRARY_TZ overrides the zone.

const LIBRARY_TZ = process.env.KEP_LIBRARY_TZ || 'Europe/Kyiv';

const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: LIBRARY_TZ, hourCycle: 'h23',
  year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric'
});

// Offset of LIBRARY_TZ from UTC at the instant `utcMs`, in milliseconds.
function zoneOffsetMs(utcMs) {
  const p = Object.fromEntries(formatter.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  const wallAsUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return wallAsUtc - (utcMs - (((utcMs % 1000) + 1000) % 1000));
}

/** ISO string of the real instant for a Date produced by the IIT library, or null. */
function libraryTimeToIso(value) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return null;
  const wall = Date.UTC(value.getFullYear(), value.getMonth(), value.getDate(),
    value.getHours(), value.getMinutes(), value.getSeconds(), value.getMilliseconds());
  // Two passes settle the offset near daylight-saving changes.
  let utc = wall - zoneOffsetMs(wall);
  utc = wall - zoneOffsetMs(utc);
  return new Date(utc).toISOString();
}

module.exports = { libraryTimeToIso, LIBRARY_TZ };
