import fs from "node:fs";
import path from "node:path";

const candidates = [
  "node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
  "node_modules/react-pdf/node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
];

const target = path.resolve("public/pdf.worker.min.mjs");
fs.mkdirSync(path.dirname(target), { recursive: true });

const found = candidates.find((p) => fs.existsSync(path.resolve(p)));
if (found) {
  fs.copyFileSync(path.resolve(found), target);
  console.log(`Copied PDF worker from ${found} -> public/pdf.worker.min.mjs`);
} else {
  console.warn("Warning: pdf.worker.min.mjs not found in node_modules.");
}
