// Regenerates fixtures/long_operations_manual.md: a deterministic ~20k-token
// manual, long enough that the API must search instead of sending it whole.
import fs from 'node:fs';
const areas = ['Receiving','Cold Storage','Hazardous Goods','Returns','Fleet Dispatch','Customs','Packaging','Inventory Audit','Night Operations','Contractor Access','Forklift Safety','Data Retention'];
const sites = ['Rotterdam','Pune','Memphis','Osaka','Leipzig'];
let seed = 7;
const pick = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
const out = ['# Meridian Freight Operations Manual', '', 'Issued by the Operations Standards Office. Applies to every Meridian Freight site.', ''];
areas.forEach((area, a) => {
  out.push(`## ${a + 1}. ${area}`, '');
  sites.forEach((site, s) => {
    const hours = 6 + pick(40), temp = 2 + pick(18), fee = 100 + pick(90) * 10, days = 3 + pick(25);
    out.push(`### ${a + 1}.${s + 1} ${area} at ${site}`, '');
    out.push(`The ${site} site manager owns the ${area.toLowerCase()} procedure and reviews it every ${days} days. Any deviation must be logged in the shift register within ${hours} hours, and the duty supervisor countersigns the entry before the next handover. Staff who have not completed the ${area.toLowerCase()} induction may observe but may not operate equipment. The ambient limit for this work area is ${temp} degrees Celsius. Where a carrier causes a delay, the site recovers a handling charge of $${fee} per consignment, invoiced at month end. Records are kept in the site archive and are available to auditors on request. If the procedure conflicts with local law, local law prevails and the manager informs the Operations Standards Office in writing. Teams should rehearse the procedure once per quarter and note lessons learned in the register.`, '');
    out.push(`Equipment checks for ${area.toLowerCase()} at ${site} happen at the start of each shift. The operator inspects guards, alarms and labels, then signs the checklist. Faulty equipment is tagged out and may return to service only after the maintenance lead signs the release form. Visitors wear high-visibility clothing and stay on marked walkways at all times. Radio channel ${1 + pick(15)} is reserved for this area, and silence on the channel for more than ${5 + pick(20)} minutes triggers a welfare check by the control room.`, '');
  });
});
out.splice(out.findIndex((l) => l.startsWith('### 3.2')) + 1, 0, '', 'Lithium batteries arriving at Pune are held in quarantine bay Q7 for 36 hours before put-away, and the bay is limited to 14 pallets at any time.', '');
out.splice(out.findIndex((l) => l.startsWith('### 9.4')) + 1, 0, '', 'Night operations at Osaka are suspended when wind speed exceeds 62 km/h. Only the Regional Safety Director, Keiko Arata, may authorise a restart.', '');
out.push('## 13. Penalties and Escalation', '', '| Breach | First occurrence | Second occurrence | Escalation owner |', '| --- | --- | --- | --- |', '| Unsealed container | $1,250 | $4,800 | Head of Compliance |', '| Missed temperature log | $300 | $975 | Cold Chain Lead |', '| Unlicensed forklift use | $2,100 | Contract termination | Site Director |', '');
fs.writeFileSync(new URL('./fixtures/long_operations_manual.md', import.meta.url), out.join('\n'));
