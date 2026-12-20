import { build } from "esbuild";
import { readFile, mkdir, writeFile } from "node:fs/promises";
const result = await build({
  stdin: { contents: `import { encodeSession, encodeGPX, decodeVoiceMemo } from "./common/fit.js"; import { encodeTCX, mountBulk } from "./.tools/bulk.js"; import { mountImport } from "./.tools/import-view.js";
const input = document.querySelector("textarea");
const status = document.querySelector("#status");
const links = { fit: document.querySelector("#download"), gpx: document.querySelector("#download-gpx"), opus: document.querySelector("#download-opus") };
const tcxLink = document.querySelector("#download-tcx");
if (tcxLink) links.tcx = tcxLink;
let cancelBulk = () => {};
const audio = document.querySelector("#memo-audio");
const urls = {};
function clear(kind) {
  if (kind === "opus") {
    audio.pause();
    audio.hidden = true;
    audio.removeAttribute("src");
    audio.load();
  }
  if (urls[kind]) URL.revokeObjectURL(urls[kind]);
  delete urls[kind];
  links[kind].hidden = true;
  links[kind].removeAttribute("href");
}
function clearAll() { Object.keys(links).forEach(clear); cancelBulk(); }
input.addEventListener("input", () => { clearAll(); status.textContent = "Ready to convert."; });
function convert(kind, encode, type) {
  clear(kind);
  cancelBulk();
  try {
    const inputSize = typeof TextEncoder === "function" ? new TextEncoder().encode(input.value).byteLength : new Blob([input.value]).size;
    if (inputSize > 16 * 1024 * 1024) throw new Error("JSON exceeds 16 MiB");
    const session = JSON.parse(input.value);
    const bytes = encode(session);
    if (kind === "opus" && bytes.length >= 27 && bytes[0] === 79 && bytes[1] === 103 && bytes[2] === 103 && bytes[3] === 83 && bytes[4] === 0) type = "audio/ogg";
    urls[kind] = URL.createObjectURL(new Blob([bytes], { type }));
    links[kind].href = urls[kind];
    links[kind].download = kind === "opus" ? "Crux-memo-" + session.startedAt + "-pin-" + session.pin + ".opus" :
      "Crux-" + new Date(session.startedAt).toISOString().replace(/[:.]/g, "-") + "." + kind;
    links[kind].hidden = false;
    status.textContent = kind.toUpperCase() + " ready. Save it with the download link below.";
    if (kind === "opus") { audio.src = urls.opus; audio.hidden = false; }
  } catch (error) { status.textContent = error.message; }
}
document.querySelector("#create-fit").addEventListener("click", () => convert("fit", encodeSession, "application/octet-stream"));
document.querySelector("#create-gpx").addEventListener("click", () => convert("gpx", encodeGPX, "application/gpx+xml"));
document.querySelector("#create-opus").addEventListener("click", () => convert("opus", decodeVoiceMemo, "audio/opus"));
const tcxButton = document.querySelector("#create-tcx");
if (tcxButton) tcxButton.addEventListener("click", () => convert("tcx", encodeTCX, "application/vnd.garmin.tcx+xml"));
if (typeof mountBulk === "function") cancelBulk = mountBulk({ document, input, status, clearDownloads: () => Object.keys(links).forEach(clear), URL, Blob });
if (typeof mountImport === "function") mountImport(document);
audio.addEventListener("error", () => {
  if (!audio.hidden && urls.opus) status.textContent = "This browser cannot play this firmware codec. The original .opus file is still downloadable.";
});
window.addEventListener("pagehide", clearAll);`, resolveDir: process.cwd() },
  bundle: true, minify: true, write: false, platform: "browser", format: "iife", target: "es2020", legalComments: "inline"
});
const escape = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const license = await readFile("node_modules/@garmin/fitsdk/LICENSE.txt", "utf8") + "\n\nJSZip 3.10.2\n" + await readFile("node_modules/jszip/LICENSE.markdown", "utf8");
const template = await readFile(".tools/fit.html", "utf8");
const html = template.replace("<!--LICENSE-->", () => escape(license)).replace("<!--SCRIPT-->", () => result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script"));
await mkdir("dist", { recursive: true });
await writeFile("dist/Crux-FIT.html", html);
console.log("Built dist/Crux-FIT.html (standalone, offline)");
