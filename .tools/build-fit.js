import { build } from "esbuild";
import { readFile, mkdir, writeFile } from "node:fs/promises";
const result = await build({
  stdin: { contents: `import { encodeSession } from "./.tools/fit.js";
const input = document.querySelector("textarea");
const status = document.querySelector("#status");
const link = document.querySelector("#download");
let url;
function clear() { if (url) URL.revokeObjectURL(url); url = null; link.hidden = true; link.removeAttribute("href"); }
input.addEventListener("input", () => { clear(); status.textContent = "Ready to convert."; });
document.querySelector("button").addEventListener("click", () => {
  clear();
  try {
    const session = JSON.parse(input.value);
    const bytes = encodeSession(session);
    url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
    link.href = url;
    link.download = "Crux-" + new Date(session.startedAt).toISOString().replace(/[:.]/g, "-") + ".fit";
    link.hidden = false;
    status.textContent = "FIT ready. Save it with the download link below.";
  } catch (error) { status.textContent = error.message; }
});
window.addEventListener("pagehide", clear);`, resolveDir: process.cwd() },
  bundle: true, minify: true, write: false, platform: "browser", format: "iife", target: "es2020", legalComments: "inline"
});
const escape = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const license = await readFile("node_modules/@garmin/fitsdk/LICENSE.txt", "utf8");
const template = await readFile(".tools/fit.html", "utf8");
const html = template.replace("<!--LICENSE-->", () => escape(license)).replace("<!--SCRIPT-->", () => result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script"));
await mkdir("dist", { recursive: true });
await writeFile("dist/Crux-FIT.html", html);
console.log("Built dist/Crux-FIT.html (standalone, offline)");
