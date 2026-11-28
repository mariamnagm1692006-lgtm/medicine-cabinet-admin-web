const timeZone = "Africa/Cairo";
const dateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});
const timeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});

function formattedParts(formatter, date) {
  return Object.fromEntries(formatter.formatToParts(date)
    .filter(part => part.type !== "literal")
    .map(part => [part.type, part.value]));
}

function dateKeyInCairo(date) {
  const parts = formattedParts(dateFormatter, date);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function minuteOfDayInCairo(date) {
  const parts = formattedParts(timeFormatter, date);
  return Number(parts.hour) * 60 + Number(parts.minute);
}

function addDateKeyDays(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function scheduleDateKey(value, scheduleId, fieldName) {
  const date = value && typeof value.toDate === "function" ? value.toDate() : new Date(value);
  if (Number.isNaN(date.getTime())) {
    console.warn(`Skipping schedule ${scheduleId}: invalid ${fieldName}.`);
    return null;
  }
  return dateKeyInCairo(date);
}

function getDueDoseOccurrences(schedule, now, defaultLeadMinutes, scheduleId) {
  const times = Array.isArray(schedule.times) ? schedule.times : [];
  const lead = Number(schedule.lead ?? schedule.reminderLeadMinutes ?? defaultLeadMinutes);
  if (!Number.isInteger(lead) || lead < 0 || lead > 1440) {
    console.warn(`Skipping schedule ${scheduleId}: invalid reminder lead.`);
    return [];
  }

  const start = schedule.start || schedule.startDate;
  const end = schedule.end || schedule.endDate;
  const startDate = start ? scheduleDateKey(start, scheduleId, "start date") : "";
  const endDate = end ? scheduleDateKey(end, scheduleId, "end date") : "";
  if ((start && !startDate) || (end && !endDate)) return [];

  const due = new Map();
  for (const doseTime of times) {
    if (typeof doseTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(doseTime)) {
      console.warn(`Skipping invalid dose time in schedule ${scheduleId}.`);
      continue;
    }

    const [hour, minute] = doseTime.split(":").map(Number);
    const triggerMinute = hour * 60 + minute - lead;
    const expectedMinute = (triggerMinute + 1440) % 1440;
    const doseDateOffset = triggerMinute < 0 ? 1 : 0;

    for (let minutesAgo = 0; minutesAgo < 3; minutesAgo++) {
      const candidate = new Date(now.getTime() - minutesAgo * 60000);
      if (minuteOfDayInCairo(candidate) !== expectedMinute) continue;
      const doseDate = addDateKeyDays(dateKeyInCairo(candidate), doseDateOffset);
      if ((startDate && doseDate < startDate) || (endDate && doseDate > endDate)) continue;
      due.set(`${doseDate}_${doseTime}`, { doseDate, doseTime });
    }
  }
  return [...due.values()];
}

module.exports = { getDueDoseOccurrences };
