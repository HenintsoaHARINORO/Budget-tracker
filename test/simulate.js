const path = require('path');
const C = require(path.resolve(process.argv[2] || 'budget-core.js'));
let n = 0;
const e = (date, type, amount) => C.makeEntry(type, amount, '', date, 'e' + n++, n);
const entries = [
  e('2026-12-19','topup',372405), e('2026-12-19','to_savings',330000), e('2026-12-19','expense',10000),
  e('2026-12-20','expense',100), e('2026-12-21','expense',751),
  e('2026-12-23','to_pocket',325), e('2026-12-23','expense',164),
  e('2026-12-24','to_pocket',1500), e('2026-12-24','expense',1005),
  e('2026-12-26','to_pocket',1000), e('2026-12-26','expense',230)
];
for (const [day, next] of [['2026-12-23','2026-12-24'],['2026-12-24','2026-12-25'],['2026-12-26','2026-12-27']]) {
  const upTo = entries.filter((x) => x.date <= day);
  const unused = C.pocketRemainingForDate({ entries: upTo }, day);
  console.log(day, '| unused', unused, '| pot same day', C.computeTotals(upTo, day).pot,
    '| pot next day', C.computeTotals(upTo, next).pot);
}