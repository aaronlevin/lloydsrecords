/*
 * The label page: sign in, see the labels from the spreadsheet, print.
 *
 * What's on screen is what prints. In Chrome (and Edge), Print and Ctrl/Cmd+P print a PDF
 * of it, because that opens the print dialog already set to no scaling and one-sided.
 * Everywhere else, and from the browser's own Print menu, the sheets on the page print
 * directly; labels.css puts them on Letter paper at exact size.
 */
const utils = importUtils();
const session = utils.session("labels");
const el = utils.el;
const button = (text, onClick) => utils.button(text, onClick);
const byId = (id) => document.getElementById(id);

const LABELS_SPREADSHEET_ID = "1ue6b2SIU-kh-WEHSNBwyWFjhHMFNGiB248ajE4blP9s";
const IS_CHROMIUM = /Chrome\//.test(navigator.userAgent) && !/Mobile/.test(navigator.userAgent);
const PRINT_KEYS = /Mac/.test(navigator.userAgent) ? "⌘P" : "Ctrl+P";

/** ---- corrections for this computer's printer ---- **/

const OFFSET_LIMITS = { "offset-x": 0.18, "offset-y": 0.25 };
// beyond this the grid doesn't fit the page, and it's a print setting that is wrong
const SCALE_LIMITS = [97, 104];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const corrections = {
  get(id) {
    const initial = id.startsWith("scale") ? 100 : 0;
    try {
      const value = parseFloat(localStorage.getItem(`labels-${id}`));
      return Number.isNaN(value) ? initial : value;
    } catch(e) {
      return initial;
    }
  },
  set(id, value) {
    try { localStorage.setItem(`labels-${id}`, String(value)); } catch(e) {}
  },
  // in the form labelRect() wants
  all() {
    return {
      offsetX: this.get("offset-x"),
      offsetY: this.get("offset-y"),
      scaleX: this.get("scale-x") / 100,
      scaleY: this.get("scale-y") / 100
    };
  }
};

/** ---- what's on screen ---- **/

const testDraws = Array.from({ length: LABELS_PER_SHEET }, (_, i) => (ctx) => drawTestLabel(ctx, i + 1));
let labelDraws = []; // one function per label that draws it
let showingTest = false;
let pdf = null; // promise for the PDF of what's on screen, once asked for

const currentDraws = () => showingTest ? testDraws : labelDraws;

function getPdf() {
  if(pdf === null) {
    pdf = buildPdf(currentDraws(), corrections.all(), showingTest);
  }
  return pdf;
}

// positions are percentages of the sheet, so the preview can be any size
function placeLabels() {
  pdf = null;
  document.querySelectorAll(".sheet").forEach((sheet) => {
    Array.from(sheet.children).forEach((canvas, i) => {
      const { x, y, w, h } = labelRect(i, corrections.all());
      Object.assign(canvas.style, {
        left: `${100 * x / PAGE.w}%`,
        top: `${100 * y / PAGE.h}%`,
        width: `${100 * w / PAGE.w}%`,
        height: `${100 * h / PAGE.h}%`
      });
    });
  });
}

function showSheets() {
  const draws = currentDraws();
  const count = Math.ceil(draws.length / LABELS_PER_SHEET);
  const nodes = [];
  for(let i = 0; i < count; i++) {
    const sheet = el("div", showingTest ? "sheet test" : "sheet",
      ...draws.slice(i * LABELS_PER_SHEET, (i + 1) * LABELS_PER_SHEET).map((draw) => labelCanvas(PREVIEW_DPI, draw)));
    nodes.push(el("p", "caption quiet", showingTest ? "Test sheet" : `Sheet ${i + 1} of ${count}`), sheet);
  }
  byId("sheets").replaceChildren(...nodes);
  placeLabels();
}

/** ---- printing ---- **/

let printing = false;

async function print() {
  if(currentDraws().length === 0 || printing) {
    return;
  }
  if(!IS_CHROMIUM) {
    window.print();
    return;
  }
  printing = true;
  document.body.classList.add("busy");
  try {
    const url = URL.createObjectURL(await getPdf());
    const old = byId("print-frame");
    if(old !== null) {
      URL.revokeObjectURL(old.src);
      old.remove();
    }
    const frame = el("iframe", "");
    frame.id = "print-frame";
    frame.title = "Labels to print";
    await new Promise((resolve) => {
      frame.addEventListener("load", resolve, { once: true });
      frame.src = url;
      document.body.append(frame);
    });
    frame.contentWindow.focus();
    frame.contentWindow.print();
  } catch(error) {
    console.error(error);
    window.print();
  } finally {
    printing = false;
    document.body.classList.remove("busy");
  }
}

async function openPdf() {
  // open the tab during the click, or popup blockers stop it
  const tab = window.open("", "_blank");
  const url = URL.createObjectURL(await getPdf());
  if(tab !== null) {
    tab.location.href = url;
  }
}

/** ---- page ---- **/

function printButton(text) {
  const node = button(text, print);
  node.className = "print";
  return node;
}

function showMain() {
  const count = labelDraws.length;
  const sheets = Math.ceil(count / LABELS_PER_SHEET);
  const editLink = el("a", "", "Edit in Google Sheets");
  editLink.href = `https://docs.google.com/spreadsheets/d/${LABELS_SPREADSHEET_ID}/edit`;
  editLink.target = "_blank";
  editLink.rel = "noopener";
  const source = el("div", "source", editLink, button("Refresh", load));

  if(count === 0) {
    byId("main").replaceChildren(
      el("p", "", "There's nothing on the “labels” tab. Add some records in Google Sheets, then hit Refresh."), source);
    return;
  }
  byId("main").replaceChildren(
    el("div", "total",
      el("strong", "", `${count} label${count === 1 ? "" : "s"}`),
      el("div", "", `Put ${sheets} sheet${sheets === 1 ? "" : "s"} of Avery 5160 in the printer.`)),
    printButton("Print labels"),
    el("p", "quiet hint", `or press ${PRINT_KEYS}`),
    source);
}

function showSignIn(message) {
  labelDraws = [];
  const signIn = button("Sign in with Google", session.signIn);
  signIn.className = "print";
  byId("main").replaceChildren(el("p", "", message), signIn);
  if(!showingTest) {
    showSheets();
  }
}

function setTest(on) {
  showingTest = on;
  byId("test").textContent = on ? "Hide test sheet" : "Show test sheet";
  const old = byId("print-test");
  if(old !== null) {
    old.remove();
  }
  if(on) {
    const node = button("Print test sheet", print);
    node.id = "print-test";
    byId("test").before(node, " ");
  }
  // the main button would print the test sheet while it's showing
  byId("main").hidden = on;
  byId("open-pdf").disabled = currentDraws().length === 0;
  showSheets();
}

function showCorrection(message) {
  const { offsetX, offsetY, scaleX, scaleY } = corrections.all();
  const changed = offsetX !== 0 || offsetY !== 0 || scaleX !== 1 || scaleY !== 1;
  const percent = (scale) => `${Number((scale * 100).toFixed(1))}%`;
  byId("correction").textContent = message || (changed
    ? `This computer's correction: ${percent(scaleX)} wide, ${percent(scaleY)} tall, ${offsetX} in right, ${offsetY} in down.`
    : "No corrections on this computer.");
  byId("reset").disabled = !changed;
  byId("offset-x").value = offsetX;
  byId("offset-y").value = offsetY;
}

// the test sheet was printed with the current correction, so adjust from there
function fixSize() {
  const fixes = [["x", 8.125], ["y", 10]].map(([axis, expected]) => {
    const measured = parseFloat(byId(`measured-${axis}`).value);
    return { axis, percent: corrections.get(`scale-${axis}`) * (measured > 0 ? expected / measured : 1) };
  });
  if(fixes.some(({ percent }) => percent < SCALE_LIMITS[0] || percent > SCALE_LIMITS[1])) {
    showCorrection("That's too far off to be the printer. Set the print dialog to Letter paper and 100% (not “fit to page”), then print the test sheet again.");
    return;
  }
  fixes.forEach(({ axis, percent }) => {
    corrections.set(`scale-${axis}`, Number(percent.toFixed(2)));
    byId(`measured-${axis}`).value = "";
  });
  placeLabels();
  showCorrection();
}

function setupHelp() {
  byId("test").addEventListener("click", () => setTest(!showingTest));
  // don't leave the test sheet up when the help is closed
  byId("help").addEventListener("toggle", () => {
    if(!byId("help").open && showingTest) {
      setTest(false);
    }
  });
  byId("fix-size").addEventListener("click", fixSize);
  Object.entries(OFFSET_LIMITS).forEach(([id, limit]) => {
    byId(id).addEventListener("change", (event) => {
      corrections.set(id, clamp(parseFloat(event.target.value) || 0, -limit, limit));
      placeLabels();
      showCorrection();
    });
  });
  byId("reset").addEventListener("click", () => {
    ["scale-x", "scale-y"].forEach((id) => corrections.set(id, 100));
    ["offset-x", "offset-y"].forEach((id) => corrections.set(id, 0));
    placeLabels();
    showCorrection();
  });
  byId("open-pdf").addEventListener("click", openPdf);
  byId("open-pdf").disabled = true;
  showCorrection();
}

function loadLogo() {
  return new Promise((resolve, reject) => {
    const logo = new Image();
    logo.onload = () => resolve(logo);
    logo.onerror = () => reject(new Error("the logo didn't load"));
    logo.src = "/g8.svg";
  });
}

function load() {
  const token = session.load();
  if(token === null) {
    showSignIn("Sign in with the Google account that can open the labels spreadsheet.");
    return;
  }
  byId("main").replaceChildren(el("p", "quiet", "Loading labels…"));
  Promise.all([utils.handleSpreadsheet(LABELS_SPREADSHEET_ID, "labels", utils.clientId, token), loadLogo()])
    .then(([json, logo]) => {
      labelDraws = (json.valueRanges[0].values || []).slice(1)
        .filter((row) => row.some((cell) => String(cell ?? "").trim() !== ""))
        .map(mkLabel)
        .map((label) => (ctx) => drawLabel(ctx, label, logo));
      showMain();
      setTest(showingTest);
    })
    .catch((error) => {
      console.error(error);
      if(error.status === 401) {
        session.clear();
        showSignIn("Your sign-in expired. Sign in again to carry on.");
      } else if(error.status === 403) {
        session.clear();
        showSignIn("That Google account can't open the labels spreadsheet. Try a different one.");
      } else {
        byId("main").replaceChildren(el("p", "", `Couldn't load the labels: ${error.message}`), button("Try again", load));
      }
    });
}

document.addEventListener("DOMContentLoaded", () => {
  setupHelp();
  if(IS_CHROMIUM) {
    document.addEventListener("keydown", (event) => {
      if((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "p"
          && currentDraws().length > 0) {
        event.preventDefault();
        print();
      }
    });
  }
  load();
});
