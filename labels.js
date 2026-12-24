/*
 * Avery 5160 labels: drawing, and a PDF to print them from.
 *
 * A PDF can ask the print dialog for no scaling and one-sided output; a web page can't.
 * See labels-page.js for how the two are used.
 *
 * All lengths are in points (1/72 in) unless noted. Label text is drawn to a canvas
 * so that any character the computer can display (accents, Japanese, ...) prints.
 */
const LABELS_PER_SHEET = 30;
const PAGE = { w: 612, h: 792 };
const LABEL = { w: 189, h: 72, stepX: 198, stepY: 72, left: 13.5, top: 36 };
const PDF_DPI = 600;
const PREVIEW_DPI = 300;

const FONT = 'Tahoma, Verdana, "DejaVu Sans", sans-serif';
const PAD = { x: 5, y: 3.6 };
const LINE = { size: 9, minSize: 6.5, height: 10.5 };
const DESC = { size: 8, height: 9.5, top: 37.3, maxLines: 3 };
const RELEASE_X = 73;
const LOGO_H = 10;

// the Sheets API drops trailing empty cells, so pad every row to 7 columns
function mkLabel(row) {
  const [artist, album, label, genre1, genre2, genre3, description] =
    Array.from({ length: 7 }, (_, i) => String(row[i] ?? "").replace(/\s+/g, " ").trim());
  return { genres: [genre1, genre2, genre3], artist, album, label, description };
}

// cut text with "…" until it fits; measure returns a width
function ellipsize(measure, text, maxWidth) {
  if(measure(text) <= maxWidth) {
    return text;
  }
  const chars = Array.from(text);
  while(chars.length > 0 && measure(chars.join("").trimEnd() + "…") > maxWidth) {
    chars.pop();
  }
  return chars.join("").trimEnd() + "…";
}

// break text into at most maxLines lines; whatever doesn't fit is cut with "…"
function wrapText(measure, text, maxWidth, maxLines) {
  const lines = [];
  let rest = text;
  while(rest !== "" && lines.length < maxLines - 1 && measure(rest) > maxWidth) {
    const chars = Array.from(rest);
    let n = 1;
    while(n < chars.length && measure(chars.slice(0, n + 1).join("")) <= maxWidth) {
      n++;
    }
    let line = chars.slice(0, n).join("");
    // prefer to break at a space; a single overlong word is split
    const space = chars[n] === " " ? line.length : line.lastIndexOf(" ");
    if(space > 0) {
      line = line.slice(0, space);
    }
    lines.push(line);
    rest = rest.slice(line.length).trimStart();
  }
  if(rest !== "") {
    lines.push(ellipsize(measure, rest, maxWidth));
  }
  return lines;
}

// one text line, shrunk to fit and then cut off if it is still too long
function drawLine(ctx, text, style, x, top, maxWidth) {
  const setSize = (size) => { ctx.font = `${style} ${size}px ${FONT}`; };
  setSize(LINE.size);
  const width = ctx.measureText(text).width;
  if(width > maxWidth) {
    setSize(Math.max(LINE.minSize, LINE.size * maxWidth / width * 0.995));
  }
  ctx.fillText(ellipsize((t) => ctx.measureText(t).width, text, maxWidth), x, top + LINE.height / 2);
}

function drawLabel(ctx, label, logo) {
  const right = LABEL.w - PAD.x;
  ctx.fillStyle = "black";
  ctx.textBaseline = "middle";

  label.genres.forEach((genre, i) =>
    drawLine(ctx, genre, "bold", PAD.x, PAD.y + i * LINE.height, RELEASE_X - PAD.x - 2));

  const release = [
    [label.artist, "normal"],
    [label.album, "italic"],
    [label.label ? `(${label.label})` : "", "normal"]
  ];
  release.forEach(([text, style], i) =>
    drawLine(ctx, text, style, RELEASE_X + 5, PAD.y + i * LINE.height, right - RELEASE_X - 5));

  ctx.fillStyle = "#d9d9d9";
  ctx.fillRect(RELEASE_X, PAD.y, 1.5, 3 * LINE.height);
  ctx.fillStyle = "black";

  const logoW = LOGO_H * logo.naturalWidth / logo.naturalHeight;
  ctx.globalAlpha = 0.5;
  ctx.drawImage(logo, right - logoW, LABEL.h - PAD.y - LOGO_H, logoW, LOGO_H);
  ctx.globalAlpha = 1;

  ctx.font = `${DESC.size}px ${FONT}`;
  wrapText((t) => ctx.measureText(t).width, label.description, right - PAD.x - logoW - 4, DESC.maxLines)
    .forEach((line, i) => ctx.fillText(line, PAD.x, DESC.top + (i + 0.5) * DESC.height));
}

// a numbered box for the test sheet
function drawTestLabel(ctx, number) {
  ctx.fillStyle = "black";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.font = `12px ${FONT}`;
  ctx.fillText(String(number), LABEL.w / 2, LABEL.h / 2);
}

function labelCanvas(dpi, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = LABEL.w * dpi / 72;
  canvas.height = LABEL.h * dpi / 72;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(dpi / 72, dpi / 72);
  draw(ctx);
  return canvas;
}

// where label i of a sheet goes, from the top left of the page. adjust corrects for the
// printer: scaleX/Y grow or shrink the grid about the page center, offsetX/Y (in) move it
function labelRect(i, adjust) {
  const x = LABEL.left + (i % 3) * LABEL.stepX;
  const y = LABEL.top + Math.floor(i / 3) * LABEL.stepY;
  return {
    x: PAGE.w / 2 + (x - PAGE.w / 2) * adjust.scaleX + adjust.offsetX * 72,
    y: PAGE.h / 2 + (y - PAGE.h / 2) * adjust.scaleY + adjust.offsetY * 72,
    w: LABEL.w * adjust.scaleX,
    h: LABEL.h * adjust.scaleY
  };
}

// 8-bit gray pixels of a canvas, zlib-compressed as PDF's FlateDecode expects
async function grayPixels(canvas) {
  const rgba = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  const gray = new Uint8Array(rgba.length / 4);
  for(let i = 0; i < gray.length; i++) {
    gray[i] = Math.round(0.299 * rgba[4 * i] + 0.587 * rgba[4 * i + 1] + 0.114 * rgba[4 * i + 2]);
  }
  const stream = new Blob([gray]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// draws: one function per label that draws it on a canvas context
async function buildPdf(draws, adjust, outlines) {
  const encoder = new TextEncoder();
  const parts = [];
  const offsets = [];
  let length = 0;
  const write = (data) => {
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    parts.push(bytes);
    length += bytes.length;
  };
  const writeObject = (id, dict, stream) => {
    offsets[id] = length;
    write(`${id} 0 obj\n${dict}\n`);
    if(stream !== undefined) {
      write("stream\n");
      write(stream);
      write("\nendstream\n");
    }
    write("endobj\n");
  };

  write("%PDF-1.7\n");
  writeObject(1, "<< /Type /Catalog /Pages 2 0 R " +
    "/ViewerPreferences << /PrintScaling /None /Duplex /Simplex >> >>");

  let nextId = 3;
  const pageIds = [];
  for(let start = 0; start < draws.length; start += LABELS_PER_SHEET) {
    const sheet = draws.slice(start, start + LABELS_PER_SHEET);
    const images = [];
    let content = "0.5 w\n";
    for(let i = 0; i < sheet.length; i++) {
      const canvas = labelCanvas(PDF_DPI, sheet[i]);
      const pixels = await grayPixels(canvas);
      const id = nextId++;
      writeObject(id, `<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} ` +
        `/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${pixels.length} >>`, pixels);
      images.push(`/L${i} ${id} 0 R`);

      const { x, y, w, h } = labelRect(i, adjust);
      const bottom = PAGE.h - y - h; // PDF measures up from the bottom
      const n = (value) => value.toFixed(3);
      content += `q ${n(w)} 0 0 ${n(h)} ${n(x)} ${n(bottom)} cm /L${i} Do Q\n`;
      if(outlines) {
        content += `${n(x)} ${n(bottom)} ${n(w)} ${n(h)} re S\n`;
      }
    }
    const contentId = nextId++;
    writeObject(contentId, `<< /Length ${content.length} >>`, content);
    const pageId = nextId++;
    writeObject(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] ` +
      `/Contents ${contentId} 0 R /Resources << /XObject << ${images.join(" ")} >> >> >>`);
    pageIds.push(pageId);
  }
  writeObject(2, `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] >>`);

  const xref = length;
  write(`xref\n0 ${nextId}\n0000000000 65535 f \n`);
  for(let id = 1; id < nextId; id++) {
    write(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  }
  write(`trailer\n<< /Size ${nextId} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}
