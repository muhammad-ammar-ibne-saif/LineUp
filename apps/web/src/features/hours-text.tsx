import { DAY_GROUPS, DAY_KEYS, formatMinute, type Hours } from "@callcenter/contracts";

export function HoursText({ hours }: { hours: Hours }) {
  return (
    <ul>
      {DAY_KEYS.map((day) => (
        <li key={day}>
          {DAY_GROUPS[day]}: {hours[day] ? `${formatMinute(hours[day].opens)} to ${formatMinute(hours[day].closes)}` : "no calls"}
        </li>
      ))}
    </ul>
  );
}
