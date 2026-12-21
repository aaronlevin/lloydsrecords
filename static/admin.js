const utils = importUtils();

/**
 * Parse a money value from the spreadsheet, which may arrive as a number
 * or as a Square-formatted string like "$23.00", "-$2.30", or "$1,234.00".
 */
function parseMoney(value) {
  if(typeof value === "number") {
    return value;
  }
  if(value === undefined || value === null) {
    return 0;
  }
  const parsed = parseFloat(String(value).replace(/[^0-9.-]/g, ''));
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Normalize a consignor id to its canonical 3-digit string form
 * ("086", not 86) so Map lookups work no matter how the cell is formatted.
 */
function normalizeId(value) {
  const id = String(value).trim();
  return /^[0-9]+$/.test(id) ? id.padStart(3, "0") : id;
}

/**
 * Convert a time value to a fraction of a day. Handles both spreadsheet
 * serial fractions (numbers) and "HH:MM:SS" strings.
 */
function timeToFraction(value) {
  if(typeof value === "number") {
    return value;
  }
  const match = /^([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?$/.exec(String(value).trim());
  if(match === null) {
    return 0;
  }
  return (Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0)) / 86400;
}

/**
 * Convert a date cell to a spreadsheet serial day number. Real dates already
 * arrive that way; dates typed as text ("2025-01-17") are parsed. 0 = no date.
 */
function dateToSerial(value) {
  if(typeof value === "number") {
    return value;
  }
  const time = Date.parse(String(value ?? "").trim());
  return Number.isNaN(time) ? 0 : time / 86400000 + 25569;
}

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
function formatDate(serial) {
  return serial === 0 ? "No date" : dateFormat.format(new Date((serial - 25569) * 86400000));
}

const moneyFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
function formatMoney(amount) {
  // don't show tiny rounding leftovers as "-$0.00"
  return moneyFormat.format(Math.abs(amount) < 0.005 ? 0 : amount);
}

/**
 * Stitch single-column ranges (e.g. "sales!A:A", "sales!Q:Q") from one
 * batchGet back into rows, one cell per range in request order. The API
 * omits trailing empty rows and cells, so missing cells become undefined.
 */
function zipColumns(valueRanges) {
  const columns = valueRanges.map((range) => range.values || []);
  const rowCount = Math.max(0, ...columns.map((column) => column.length));
  return Array.from({ length: rowCount }, (_, i) => columns.map((column) => (column[i] || [])[0]));
}

// sales tab columns, in CardSale constructor order. The Square export is ~33 columns
// wide, so only fetch: Date, Time, Qty, Gross Sales, Discounts, Net Sales, Notes
const SALES_COLUMNS = ["A", "B", "F", "J", "K", "L", "Q"];

class ConsignorRate {
  static amount(sale) {
    if(sale < 20) {
      return sale * 0.5;
    } else if(sale < 150) {
      return sale * 0.7;
    } else if(sale < 400) {
      return sale * 0.8;
    } else {
      return sale * 0.9;
    }
  }
}

class Payout {
  constructor(date, consignor, amount, note) {
    this.date = date;
    this.consignor = normalizeId(consignor);
    this.amount = parseMoney(amount);
    this.note = note;
  }
}

class CashSale {
  constructor(date, price, consignor, item, note) {
    this.date = date;
    this.price = parseMoney(price);
    this.consignor = normalizeId(consignor);
    this.item = item;
    this.note = note;
    this.owed = ConsignorRate.amount(this.price);
  }
}

class CardSale {
  // exactly three digits followed by whitespace (or nothing);
  // anything else ("1234 x", "123abc", "555-1234 call me") goes to the ??? bucket
  ConsignorIdRegex = /^([0-9]{3})(?:\s+([\s\S]*))?$/;
  constructor(date, time, quantity, gross, discount, net, note) {
    this.date = date;
    this.time = time;
    this.sortKey = dateToSerial(date) + timeToFraction(time);
    this.quantity = quantity;
    this.gross = parseMoney(gross);
    this.discount = parseMoney(discount);
    this.net = parseMoney(net);
    this.owed = ConsignorRate.amount(this.net);

    const match = this.ConsignorIdRegex.exec(String(note ?? "").trim());
    if(match !== null) {
      this.consignor = match[1];
      this.note = match[2] ?? "";
    } else {
      this.consignor = "???";
      this.note = String(note ?? "");
    }
  }
}

class Consignor {
  constructor(id, name, email) {
    this.id = normalizeId(id);
    this.name = name;
    this.email = email;
  }
}

// the shop's own stock is tracked under this id; nobody is owed for it
const SHOP_ID = "000";
// where sales without a usable consignor number go
const UNASSIGNED_ID = "???";

/** One consignor's running totals and history (also used for the shop and unassigned sales). */
class Account {
  constructor(id, name, email) {
    this.id = id;
    this.name = name;
    this.email = email;
    this.cardSales = 0;
    this.cashSales = 0;
    this.cut = 0;
    this.paid = 0;
    this.activity = [];
  }

  get sold() { return this.cardSales + this.cashSales; }
  get owed() { return this.cut - this.paid; }

  addCard(sale) {
    this.cardSales += sale.net;
    this.cut += sale.owed;
    const details = [];
    if(Number(sale.quantity) > 1) {
      details.push(`qty ${sale.quantity}`);
    }
    if(sale.discount !== 0) {
      details.push(`${formatMoney(Math.abs(sale.discount))} off`);
    }
    this.activity.push({
      kind: "card", sortKey: sale.sortKey, amount: sale.net, cut: sale.owed, text: sale.note, details
    });
  }

  addCash(sale) {
    this.cashSales += sale.price;
    this.cut += sale.owed;
    const text = [sale.item, sale.note ? `(${sale.note})` : ""].filter(Boolean).join(" ");
    this.activity.push({
      kind: "cash", sortKey: dateToSerial(sale.date), amount: sale.price, cut: sale.owed, text, details: []
    });
  }

  addPayout(payout) {
    this.paid += payout.amount;
    this.activity.push({
      kind: "payout", sortKey: dateToSerial(payout.date), amount: payout.amount, text: String(payout.note ?? ""), details: []
    });
  }
}

/**
 * Add everything up, once, for every consignor.
 * Ids with activity that aren't on the consignors tab still get an account, so no money goes missing.
 */
function buildAccounts(consignors, payouts, cardSales, cashSales) {
  const accounts = new Map();
  const add = (id, name, email) => {
    if(!accounts.has(id)) {
      accounts.set(id, new Account(id, name, email));
    }
    return accounts.get(id);
  };
  add(SHOP_ID, "Shop");
  add(UNASSIGNED_ID, "No consignor number");
  consignors.forEach(({ id, name, email }) => add(id, String(name || "(no name)"), email));

  const accountFor = (id) =>
    ["", "undefined", "null"].includes(id) ? accounts.get(UNASSIGNED_ID) : add(id, "Not on the consignors tab");
  cardSales.forEach((sale) => accountFor(sale.consignor).addCard(sale));
  cashSales.forEach((sale) => accountFor(sale.consignor).addCash(sale));
  payouts.forEach((payout) => accountFor(payout.consignor).addPayout(payout));

  // newest first
  accounts.forEach((account) => account.activity.sort((a, b) => b.sortKey - a.sortKey));
  return accounts;
}

const isConsignor = (account) => account.id !== SHOP_ID && account.id !== UNASSIGNED_ID;

/** Store-wide totals. Only real consignors get a cut. */
function storeTotals(accounts) {
  const totals = { sold: 0, cut: 0, paid: 0, owed: 0 };
  accounts.forEach((account) => {
    totals.sold += account.sold;
    if(isConsignor(account)) {
      totals.cut += account.cut;
      totals.paid += account.paid;
      // someone who was overpaid doesn't reduce what the others are owed
      totals.owed += Math.max(0, account.owed);
    }
  });
  return totals;
}

const SORTS = {
  owed: (a, b) => b.owed - a.owed || a.id.localeCompare(b.id),
  name: (a, b) => a.name.localeCompare(b.name),
  number: (a, b) => a.id.localeCompare(b.id)
};

/** Consignors whose number or name contains the search text. */
function findConsignors(accounts, search, sort) {
  const query = search.trim().toLowerCase();
  return Array.from(accounts.values())
    .filter(isConsignor)
    .filter((account) => `${account.id} ${account.name}`.toLowerCase().includes(query))
    .sort(SORTS[sort]);
}

/** ---- fetching ---- **/

const SPREADSHEET_ID = "14O0EDOq9luZvaxUd69uyFBWFe0tQt5xxQEas2E_i0pc";

/** Everything in one request, as plain rows without headers or blank lines. */
function fetchRows(accessToken) {
  const ranges = ["consignors!A:C", "'consignor-payouts'!A:D", "tracker!A:E"]
    .concat(SALES_COLUMNS.map((column) => `sales!${column}:${column}`));
  return utils.handleSpreadsheet(SPREADSHEET_ID, ranges, utils.clientId, accessToken).then((json) => {
    const [consignors, payouts, cash, ...sales] = json.valueRanges;
    const clean = (rows) => (rows || []).slice(1)
      .filter((row) => row.some((cell) => String(cell ?? "").trim() !== ""));
    return {
      consignors: clean(consignors.values),
      payouts: clean(payouts.values),
      cardSales: clean(zipColumns(sales)),
      cashSales: clean(cash.values)
    };
  });
}

function accountsFromRows(rows) {
  return buildAccounts(
    rows.consignors.map((row) => new Consignor(...row)),
    rows.payouts.map((row) => new Payout(...row)),
    rows.cardSales.map((row) => new CardSale(...row)),
    rows.cashSales.map((row) => new CashSale(...row))
  );
}

/**
 * Loaded sales, remembered in this browser tab so that reloading the page (or a phone
 * dropping it from memory) doesn't mean waiting for the spreadsheet again.
 */
const cache = {
  MAX_AGE_MS: 10 * 60 * 1000,
  load() {
    try {
      const saved = JSON.parse(sessionStorage.getItem("admin-sales"));
      return saved !== null && Date.now() - saved.time < cache.MAX_AGE_MS ? saved : null;
    } catch(e) {
      return null;
    }
  },
  save(saved) {
    try {
      sessionStorage.setItem("admin-sales", JSON.stringify(saved));
    } catch(e) {
      // too big for this browser: drop any older copy and just load every time
      cache.clear();
    }
  },
  clear() {
    sessionStorage.removeItem("admin-sales");
  }
};

/**
 * The Google sign-in lasts an hour. Keep it for this browser tab, and take it out of the
 * address bar so it isn't bookmarked or shared, and so the address can say who is open.
 */
const session = {
  load() {
    const params = new URLSearchParams(window.location.hash.substring(1));
    if(params.has("access_token")) {
      const expires = Date.now() + Number(params.get("expires_in") || 3600) * 1000;
      sessionStorage.setItem("admin-token", JSON.stringify({ token: params.get("access_token"), expires }));
      const returnTo = sessionStorage.getItem("admin-return") || "";
      history.replaceState(null, "", window.location.pathname + returnTo);
    }
    const saved = JSON.parse(sessionStorage.getItem("admin-token") || "null");
    return saved !== null && saved.expires > Date.now() ? saved.token : null;
  },
  signIn() {
    sessionStorage.setItem("admin-return", window.location.hash);
    window.location.href = utils.oauthURI(utils.clientId, "admin");
  },
  clear() {
    sessionStorage.removeItem("admin-token");
  }
};

/** ---- page ---- **/

const PAGE_SIZE = 100;
const KINDS = { card: "Card", cash: "Cash", payout: "Payout" };

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if(className) {
    node.className = className;
  }
  node.append(...children);
  return node;
}

function button(text, onClick) {
  const node = el("button", "", text);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function owedText(account) {
  return account.owed <= -0.005 ? `${formatMoney(-account.owed)} overpaid` : formatMoney(account.owed);
}

function accountRow(account, amount) {
  const link = el("a", "row",
    el("span", "row-main", el("span", "number", account.id), " ", account.name),
    el("span", Math.abs(account.owed) < 0.005 ? "amount quiet" : "amount", amount));
  link.href = `#${encodeURIComponent(account.id)}`;
  return el("li", "", link);
}

/** Label / amount pairs. */
function sums(rows) {
  const list = el("dl", "sums");
  rows.forEach(([label, amount, className]) =>
    list.append(el("div", className || "", el("dt", "", label), el("dd", "", formatMoney(amount)))));
  return list;
}

function activityRow(account, item) {
  const main = el("div", "row-main",
    el("div", "", item.text || (item.kind === "payout" ? "Payout" : "No description")),
    el("div", "quiet", [formatDate(Math.floor(item.sortKey)), KINDS[item.kind], ...item.details].join(" · ")));
  const amount = el("div", "amount", item.kind === "payout" ? `−${formatMoney(item.amount)}` : formatMoney(item.amount));
  if(item.kind !== "payout" && isConsignor(account)) {
    amount.append(el("div", "quiet", `cut ${formatMoney(item.cut)}`));
  }
  return el("li", `row ${item.kind}`, main, amount);
}

function renderActivity(account) {
  const section = el("section", "");
  const list = el("ul", "rows");
  const filters = el("div", "filters");
  const more = el("div", "more");
  const show = (kind, count) => {
    const items = account.activity.filter((item) => kind === "all" || item.kind === kind);
    list.replaceChildren(...items.slice(0, count).map((item) => activityRow(account, item)));
    more.replaceChildren();
    if(items.length > count) {
      more.append(button(`Show more (${items.length - count} left)`, () => show(kind, count + PAGE_SIZE)));
    }
    Array.from(filters.children).forEach((node) =>
      node.setAttribute("aria-pressed", String(node.dataset.kind === kind)));
  };

  [["all", "All"], ["card", "Card"], ["cash", "Cash"], ["payout", "Payouts"]].forEach(([kind, label]) => {
    const count = account.activity.filter((item) => kind === "all" || item.kind === kind).length;
    const node = button(`${label} ${count}`, () => show(kind, PAGE_SIZE));
    node.dataset.kind = kind;
    node.disabled = count === 0;
    filters.append(node);
  });

  section.append(el("h3", "", "History"));
  if(account.activity.length === 0) {
    section.append(el("p", "quiet", "Nothing yet."));
  } else {
    section.append(filters, list, more);
    show("all", PAGE_SIZE);
  }
  return section;
}

function renderAccount(account) {
  const back = el("a", "back", "← All consignors");
  back.href = "#";
  const page = el("div", "", back, el("h2", "", isConsignor(account) ? `${account.id} ${account.name}` : account.name));

  if(account.email) {
    const email = el("a", "", account.email);
    email.href = `mailto:${account.email}`;
    page.append(el("p", "email", email));
  }

  if(isConsignor(account)) {
    page.append(
      el("div", "total", el("div", "", account.owed <= -0.005 ? "Balance" : "You owe"), el("strong", "", owedText(account))),
      sums([
        ["Card sales", account.cardSales],
        ["Cash sales", account.cashSales],
        ["Total sold", account.sold, "sum"],
        ["Their cut", account.cut],
        ["Paid so far", -account.paid],
        ["Owed", account.owed, "sum"]
      ]));
  } else {
    if(account.id === UNASSIGNED_ID) {
      page.append(el("p", "", "Nobody gets credit for these. If one belongs to a consignor, fix it in the spreadsheet: " +
        "card sales need the 3-digit number at the start of the note, like “086 bowie lp”, and cash sales need the consignor column filled in."));
    }
    page.append(
      el("div", "total", el("div", "", "Total sold"), el("strong", "", formatMoney(account.sold))),
      sums([["Card sales", account.cardSales], ["Cash sales", account.cashSales]]));
  }
  page.append(renderActivity(account));
  return page;
}

function renderHome(accounts, loadedAt, onRefresh) {
  const totals = storeTotals(accounts);
  const search = el("input", "");
  search.type = "search";
  search.placeholder = "Name or number";
  search.setAttribute("aria-label", "Search consignors by name or number");
  search.autocomplete = "off";

  const sort = el("select", "");
  sort.setAttribute("aria-label", "Sort by");
  [["owed", "Most owed"], ["name", "Name"], ["number", "Number"]].forEach(([value, label]) => {
    const option = el("option", "", label);
    option.value = value;
    sort.append(option);
  });

  const list = el("ul", "rows");
  let found = [];
  const update = () => {
    found = findConsignors(accounts, search.value, sort.value);
    list.replaceChildren(...found.map((account) => accountRow(account, owedText(account))));
    if(found.length === 0) {
      list.append(el("li", "quiet empty", "No consignors match."));
    }
  };
  search.addEventListener("input", update);
  sort.addEventListener("change", update);
  // Enter opens the top match
  search.addEventListener("keydown", (event) => {
    if(event.key === "Enter" && found.length > 0) {
      window.location.hash = encodeURIComponent(found[0].id);
    }
  });
  update();

  const others = el("ul", "rows");
  [SHOP_ID, UNASSIGNED_ID].map((id) => accounts.get(id))
    .filter((account) => account.activity.length > 0)
    .forEach((account) => others.append(accountRow(account, `${formatMoney(account.sold)} sold`)));

  return el("div", "",
    el("h2", "", "Consignors"),
    el("div", "total", el("div", "", "You owe, in total"), el("strong", "", formatMoney(totals.owed))),
    el("div", "updated",
      el("span", "quiet", `As of ${new Date(loadedAt).toLocaleTimeString("en-US", { timeStyle: "short" })}`),
      button("Refresh", onRefresh)),
    el("div", "find", search, sort),
    list,
    el("h3", "", "Not owed to anyone"),
    others,
    el("details", "", el("summary", "", "Store totals"), sums([
      ["All sales", totals.sold],
      ["Consignors' cut", totals.cut],
      ["Shop keeps", totals.sold - totals.cut, "sum"],
      ["Paid to consignors so far", totals.paid]
    ])));
}

document.addEventListener("DOMContentLoaded", () => {
  const app = document.getElementById("admin");
  let accounts = null;
  let loadedAt = 0;
  let home = null; // kept around, so going back keeps the search and scroll position
  let homeScroll = 0;

  const showSignIn = (message) => {
    accounts = null;
    cache.clear();
    app.replaceChildren(el("h2", "", "Consignors"), el("p", "", message),
      button("Sign in with Google", session.signIn));
  };

  const showPage = () => {
    if(accounts === null) {
      return;
    }
    if(home !== null && home.isConnected) {
      homeScroll = window.scrollY;
    }
    let id = "";
    try { id = decodeURIComponent(window.location.hash.substring(1)); } catch(e) {}
    const account = accounts.get(id);
    if(account !== undefined) {
      app.replaceChildren(renderAccount(account));
      window.scrollTo(0, 0);
    } else {
      home = home || renderHome(accounts, loadedAt, () => load(session.load()));
      app.replaceChildren(home);
      window.scrollTo(0, homeScroll);
    }
  };
  window.addEventListener("hashchange", showPage);

  const showRows = ({ time, rows }) => {
    accounts = accountsFromRows(rows);
    loadedAt = time;
    home = null;
    showPage();
  };

  // always asks the spreadsheet
  const load = (token) => {
    if(token === null) {
      showSignIn("Your sign-in expired. Sign in again to carry on.");
      return;
    }
    app.replaceChildren(el("p", "quiet", "Loading sales…"));
    fetchRows(token)
      .then((rows) => {
        const loaded = { time: Date.now(), rows };
        cache.save(loaded);
        showRows(loaded);
      })
      .catch((error) => {
        console.error(error);
        if(error.status === 401) {
          session.clear();
          showSignIn("Your sign-in expired. Sign in again to carry on.");
        } else if(error.status === 403) {
          session.clear();
          showSignIn("That Google account can't open the sales spreadsheet. Try a different one.");
        } else {
          app.replaceChildren(el("p", "", `Couldn't load the sales: ${error.message}`),
            button("Try again", () => load(token)));
        }
      });
  };

  const token = session.load();
  if(token === null) {
    showSignIn("Sign in with the Google account that can open the sales spreadsheet.");
  } else {
    const saved = cache.load();
    if(saved !== null) {
      showRows(saved);
    } else {
      load(token);
    }
  }
});
