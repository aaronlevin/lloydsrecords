// Unit tests for the payout logic in static/admin.js.
// Run with: node tests/admin.test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const staticDir = path.join(__dirname, '..', 'static');
const src = fs.readFileSync(path.join(staticDir, 'util.js'), 'utf8')
  + '\n' + fs.readFileSync(path.join(staticDir, 'admin.js'), 'utf8');

// admin.js expects a browser; stub just enough to load it
const ctx = {
  document: { addEventListener() {} },
  window: {},
  Intl, console, Number, Math, Date, Map, String, RegExp, JSON, parseFloat, Error, Promise,
};
vm.createContext(ctx);
vm.runInContext(src + '\n;__exports = { parseMoney, normalizeId, timeToFraction, ConsignorRate, CardSale, CashSale, Payout, Consignor, zipColumns, SALES_COLUMNS, dateToSerial, formatDate, formatMoney, buildAccounts, storeTotals, findConsignors };', ctx);
const { parseMoney, normalizeId, timeToFraction, ConsignorRate, CardSale, CashSale, Payout, Consignor, zipColumns, SALES_COLUMNS, dateToSerial, formatDate, formatMoney, buildAccounts, storeTotals, findConsignors } = ctx.__exports;

let failures = 0;
function eq(label, actual, expected) {
  const pass = (typeof expected === 'number' && typeof actual === 'number')
    ? (Number.isNaN(expected) ? Number.isNaN(actual) : Math.abs(actual - expected) < 1e-9)
    : actual === expected;
  if (!pass) { failures++; console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`); }
  else console.log(`ok   ${label} = ${JSON.stringify(actual)}`);
}

// parseMoney: Square strings, refunds, comma amounts, raw numbers, blanks
eq('parseMoney("$23.00")', parseMoney("$23.00"), 23);
eq('parseMoney("-$2.30")', parseMoney("-$2.30"), -2.3);
eq('parseMoney("$1,234.00")', parseMoney("$1,234.00"), 1234);
eq('parseMoney("$0.00")', parseMoney("$0.00"), 0);
eq('parseMoney(140)', parseMoney(140), 140);
eq('parseMoney("")', parseMoney(""), 0);
eq('parseMoney(undefined)', parseMoney(undefined), 0);

// normalizeId: canonical 3-digit strings regardless of cell formatting
eq('normalizeId("086")', normalizeId("086"), "086");
eq('normalizeId(86)', normalizeId(86), "086");
eq('normalizeId(420)', normalizeId(420), "420");
eq('normalizeId("???")', normalizeId("???"), "???");
eq('normalizeId(" 001 ")', normalizeId(" 001 "), "001");

// timeToFraction: serial fractions and HH:MM:SS strings
eq('timeToFraction("12:00:00")', timeToFraction("12:00:00"), 0.5);
eq('timeToFraction(0.25)', timeToFraction(0.25), 0.25);
eq('timeToFraction("junk")', timeToFraction("junk"), 0);

// ConsignorRate tiers — boundaries 20 / 150 / 400, no gaps or overlaps
eq('rate($10)', ConsignorRate.amount(10), 5);
eq('rate($19)', ConsignorRate.amount(19), 9.5);
eq('rate($19.50)', ConsignorRate.amount(19.5), 9.75);
eq('rate($20)', ConsignorRate.amount(20), 14);
eq('rate($149)', ConsignorRate.amount(149), 104.3);
eq('rate($150)', ConsignorRate.amount(150), 120);
eq('rate($155)', ConsignorRate.amount(155), 124);
eq('rate($399)', ConsignorRate.amount(399), 319.2);
eq('rate($400)', ConsignorRate.amount(400), 360);

// CardSale note parsing: id must be exactly 3 digits + whitespace (or nothing)
const mk = (note) => new CardSale(45678, "19:52:57", 1, "$23.00", "-$2.30", "$20.70", note);
eq('note "123 cool" id', mk("123 cool").consignor, "123");
eq('note "123 cool" note', mk("123 cool").note, "cool");
eq('note "123" bare id', mk("123").consignor, "123");
eq('note "123" bare note is ""', mk("123").note, "");
eq('note "123  two spaces" note', mk("123  double space").note, "double space");
eq('note "1234 bowie" -> ???', mk("1234 bowie").consignor, "???");
eq('note "123abc" -> ???', mk("123abc").consignor, "???");
eq('note "555-1234 call" -> ???', mk("555-1234 call").consignor, "???");
eq('note "123: cool" -> ??? (strict: space required)', mk("123: cool").consignor, "???");
eq('note "" -> ???', mk("").consignor, "???");
eq('note undefined -> ??? (no crash)', mk(undefined).consignor, "???");
eq('note "bob s" -> ???', mk("bob s").consignor, "???");

// CardSale money + refund behavior
const sale = mk("123 cool");
eq('gross parsed', sale.gross, 23);
eq('discount keeps sign', sale.discount, -2.3);
eq('net parsed', sale.net, 20.7);
eq('owed = 70% of 20.70', sale.owed, 20.7 * 0.7);
const refund = new CardSale(45678, "10:00:00", 1, "-$10.00", "$0.00", "-$10.00", "123 refund");
eq('refund net = -10 (not NaN)', refund.net, -10);
eq('refund owed = -5 (not NaN)', refund.owed, -5);
const big = new CardSale(45678, "10:00:00", 1, "$1,234.00", "$0.00", "$1,234.00", "123 rare");
eq('big sale net 1234 (not 1)', big.net, 1234);
eq('sortKey = date + time fraction', sale.sortKey, 45678 + timeToFraction("19:52:57"));

// CashSale / Payout normalization + rows with truncated trailing columns
const cash = new CashSale(45678, 140, 420, "multiple", undefined);
eq('cash consignor normalized', cash.consignor, "420");
eq('cash owed 70% of 140', cash.owed, 98);
const cashNum = new CashSale(45678, "15", 1, "diva tape", undefined);
eq('cash numeric id 1 -> "001"', cashNum.consignor, "001");
const payout = new Payout(45678, "086", "55");
eq('payout amount parsed', payout.amount, 55);
eq('payout consignor', payout.consignor, "086");
eq('payout missing note ok', payout.note, undefined);

// dates: real dates and text dates agree, and don't shift with the computer's time zone
eq('dateToSerial(number)', dateToSerial(45674), 45674);
eq('dateToSerial(text)', dateToSerial("2025-01-17"), 45674);
eq('dateToSerial(blank)', dateToSerial(undefined), 0);
eq('formatDate', formatDate(45674), "Jan 17, 2025");
eq('formatMoney hides rounding dust', formatMoney(-0.001), "$0.00");

// accounts: totals per consignor, with the shop and unassigned sales kept apart
const accounts = buildAccounts(
  [new Consignor("000", "Shop"), new Consignor(1, "Pete", "p@example.com"), new Consignor("002", "Ann")],
  [new Payout(45690, "001", 50, "venmo"), new Payout(45690, "002", 10)],
  [mk("001 lp"), mk("no number"), mk("777 mystery")],
  [cashNum, cash, new CashSale(45700, 100, "000", "stock"), new CashSale(45700, 30, undefined, "blank id")]);
const pete = accounts.get("001");
eq('pete sold = card + cash', pete.sold, 20.7 + 15);
eq('pete owed = cut - paid', pete.owed, 20.7 * 0.7 + 7.5 - 50);
eq('pete history newest first', pete.activity.map((a) => a.kind).join(), "payout,card,cash");
eq('unlisted id keeps its money', accounts.get("777").sold, 20.7);
eq('blank and unnumbered sales are unassigned', accounts.get("???").sold, 20.7 + 30);
const totals = storeTotals(accounts);
eq('store sold counts everything', totals.sold, 20.7 * 3 + 15 + 140 + 100 + 30);
eq('store cut is consignors only', totals.cut, 2 * 20.7 * 0.7 + 7.5 + 98);
eq('store owed ignores overpaid people', totals.owed, 98 + 20.7 * 0.7);
eq('search by name', findConsignors(accounts, " PET", "owed").map((a) => a.id).join(), "001");
eq('search by number', findConsignors(accounts, "42", "owed").map((a) => a.id).join(), "420");
eq('list excludes shop and unassigned', findConsignors(accounts, "", "number").map((a) => a.id).join(), "001,002,420,777");

// zipColumns: single-column ranges -> rows, tolerating the API's omitted trailing cells/rows
const zipped = zipColumns([{ values: [["a1"], ["a2"], ["a3"]] }, { values: [["b1"], [], ["b3"]] }, { values: [["c1"]] }, {}]);
eq('zip row count = longest column', zipped.length, 3);
eq('zip row 0', JSON.stringify(zipped[0]), JSON.stringify(["a1", "b1", "c1", undefined]));
eq('zip empty middle cell', zipped[1][1], undefined);
eq('zip short column', zipped[2][2], undefined);
eq('zip no ranges', zipColumns([]).length, 0);

// fetching only SALES_COLUMNS builds the same CardSales as indexing full 33-column Square rows
const colIndex = (col) => col.charCodeAt(0) - 65;
const fullRows = [
  ["Date", "Time", "Time Zone", "Category", "Item", "Qty", "PPN", "SKU", "Mods", "Gross Sales", "Discounts", "Net Sales", "Tax", "Txn", "Pay", "Device", "Notes"],
  [45677, "16:24:47", "Pacific", "None", "used", 1, "Regular", "", "", "$23.00", "-$2.30", "$20.70", "$2.12", "t", "p", "", "666 miles", "https://x", "Payment"],
  [45678, 0.9, "Pacific", "None", "1 used", 2, "Regular", "", "", 100, 0, 100, 10.25, "t", "p", "dev"],
  [45679, "10:00:00", "Pacific", "None", "used", 1, "", "", "", "$5.00", "$0.00", "$5.00"],
];
const oldSales = fullRows.slice(1).map((e) => new CardSale(e[0], e[1], e[5], e[9], e[10], e[11], e[16]));
const columnRanges = SALES_COLUMNS.map((col) => ({ values: fullRows.map((row) => row.length > colIndex(col) ? [row[colIndex(col)]] : []) }));
const newSales = zipColumns(columnRanges).slice(1).map((e) => new CardSale(...e));
const saleFields = (s) => JSON.stringify([s.date, s.time, s.sortKey, s.quantity, s.gross, s.discount, s.net, s.owed, s.consignor, s.note]);
eq('column fetch: same sale count', newSales.length, oldSales.length);
oldSales.forEach((sale, i) => eq(`column fetch: sale ${i} identical`, saleFields(newSales[i]), saleFields(sale)));

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
