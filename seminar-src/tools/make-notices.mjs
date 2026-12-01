// Generates the open-source notices from what is actually bundled: every runtime dependency in
// package.json with its licence text, the licences of the PDF.js assets copied into the site
// (cMaps, fonts, colour profiles, wasm decoders), and the word list the Seminar codes come from.
// Writes public/notices.html and public/LICENSE.txt (run by `npm run assets`, not committed).
// `noticesText()` is also put inside a packed copy by tools/make-standalone.mjs.
import { readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...parts) => readFile(path.join(root, ...parts), "utf8");
const isLicence = (name) => /^(LICEN[CS]E|NOTICE|COPYING)/i.test(name);

/** The PDF.js asset folders that tools/copy-pdfjs-assets.mjs puts on the site. */
const PDFJS_ASSETS = [
  ["cmaps", "character maps (Adobe)"],
  ["standard_fonts", "standard fonts (Foxit, Liberation)"],
  ["iccs", "colour profiles"],
  ["wasm", "image and colour decoders (OpenJPEG, JBIG2, qcms, QuickJS)"],
];

/** [{ title, about, texts: [{ name, text }] }], Seminar itself first. */
export async function notices() {
  const pkg = JSON.parse(await read("package.json"));
  const sections = [{ title: "Seminar", about: "This app. MIT License.", texts: [{ name: "LICENSE", text: await read("LICENSE") }] }];
  for (const dep of Object.keys(pkg.dependencies ?? {}).sort()) {
    const dir = path.join("node_modules", dep);
    const meta = JSON.parse(await read(dir, "package.json"));
    const texts = [];
    for (const name of (await readdir(path.join(root, dir))).filter(isLicence).sort()) texts.push({ name, text: await read(dir, name) });
    if (texts.length === 0) throw new Error(`no licence file found for ${dep}: the notices would be incomplete`);
    const home = typeof meta.homepage === "string" ? meta.homepage : (meta.repository?.url ?? "");
    sections.push({ title: `${dep} ${meta.version}`, about: `${meta.license ?? "See the licence below"}. ${home}`.trim(), texts });
    if (dep !== "pdfjs-dist") continue;
    for (const [folder, what] of PDFJS_ASSETS) {
      let names = [];
      try {
        names = (await readdir(path.join(root, dir, folder))).filter(isLicence).sort();
      } catch {
        continue; // not every PDF.js version ships every folder
      }
      const parts = [];
      for (const name of names) parts.push({ name: `${folder}/${name}`, text: await read(dir, folder, name) });
      if (parts.length > 0) sections.push({ title: `PDF.js ${folder}`, about: `Shipped with pdfjs-dist: ${what}.`, texts: parts });
    }
  }
  sections.push({
    title: "EFF Short Wordlist",
    about: "The words Seminar codes are picked from. Electronic Frontier Foundation, https://www.eff.org/dice",
    texts: [{ name: "Licence", text: "Creative Commons Attribution 3.0 United States (CC BY 3.0 US).\nhttps://creativecommons.org/licenses/by/3.0/us/\n" }],
  });
  return sections;
}

const RULE = "=".repeat(78);

/** The same notices as plain text. */
export async function noticesText() {
  const out = ["Seminar: open-source notices", ""];
  for (const s of await notices()) {
    out.push(RULE, s.title, s.about, RULE, "");
    for (const t of s.texts) out.push(s.texts.length > 1 ? `--- ${t.name} ---\n` : "", t.text.trimEnd(), "");
  }
  return out.join("\n");
}

const esc = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const linked = (text) => esc(text).replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}" rel="noopener">${url}</a>`);

async function page() {
  const body = (await notices())
    .map(
      (s) =>
        `<section><h2>${esc(s.title)}</h2><p>${linked(s.about)}</p>${s.texts
          .map((t) => `<details${s.title === "Seminar" ? " open" : ""}><summary>${esc(t.name)}</summary><pre>${esc(t.text.trimEnd())}</pre></details>`)
          .join("")}</section>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Open-source notices · Seminar</title>
<style>
  body { margin: 0 auto; max-width: 50rem; padding: 1.5rem 1rem 3rem; font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; background: #0f1115; color: #e5e7eb; }
  a { color: #93b4ff; }
  h1 { font-size: 1.5rem; }
  h2 { font-size: 1.1rem; margin: 2rem 0 0.2rem; }
  p { margin: 0.2rem 0 0.6rem; color: #b6bcc8; }
  summary { cursor: pointer; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; font: 0.8rem/1.45 ui-monospace, Menlo, Consolas, monospace; background: #171a21; border: 1px solid #2a2f3a; border-radius: 0.5rem; padding: 0.8rem; }
</style>
</head>
<body>
<h1>Open-source notices</h1>
<p>Seminar is open source, and is built with the software below. This page is generated from what the site actually ships. <a href="./">Back to Seminar</a></p>
${body}
</body>
</html>
`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await mkdir(path.join(root, "public"), { recursive: true });
  await writeFile(path.join(root, "public", "notices.html"), await page());
  await writeFile(path.join(root, "public", "LICENSE.txt"), await read("LICENSE"));
}
