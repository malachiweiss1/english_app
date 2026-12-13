// Copies the PDF.js worker, CMaps and standard fonts into /public so the browser can load
// them from the same origin (no CDN). Runs on postinstall and before builds.
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = dirname(require.resolve("pdfjs-dist/package.json"));
const target = join(process.cwd(), "public", "pdfjs");
mkdirSync(target, { recursive: true });
cpSync(join(root, "build", "pdf.worker.min.mjs"), join(target, "pdf.worker.min.mjs"));
cpSync(join(root, "cmaps"), join(target, "cmaps"), { recursive: true });
cpSync(join(root, "standard_fonts"), join(target, "standard_fonts"), { recursive: true });
cpSync(join(root, "wasm"), join(target, "wasm"), { recursive: true });
console.log("Copied PDF.js assets to public/pdfjs");
