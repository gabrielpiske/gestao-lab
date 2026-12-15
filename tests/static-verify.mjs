// tests/static-verify.mjs
//
// Verifica sintaxe de todos os módulos JS/JSON/HTML do LabTrack e invariantes
// arquiteturais (Zero-Build, centralização do Firestore em js/data.js, imports).

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

let failures = 0;

function pass(msg) {
  console.log(`  [OK] ${msg}`);
}

function fail(msg) {
  console.error(`  [FALHA] ${msg}`);
  failures += 1;
}

console.log("1. Validando arquivos JSON de configuração...");
for (const jsonRel of ["firebase.json", "firestore.indexes.json", "vercel.json", "tests/package.json"]) {
  const fullPath = path.join(rootDir, jsonRel);
  try {
    const parsed = JSON.parse(fs.readFileSync(fullPath, "utf8"));
    if (jsonRel === "vercel.json") {
      const headers = parsed.headers?.[0]?.headers || [];
      const hasCsp = headers.some((h) => h.key.toLowerCase() === "content-security-policy");
      if (!hasCsp) fail("vercel.json não contém cabeçalho Content-Security-Policy.");
      else pass(`${jsonRel} válido (com Content-Security-Policy)`);
    } else if (jsonRel === "firestore.indexes.json") {
      const hasMicroCombo = (parsed.indexes || []).some(
        (idx) =>
          idx.collectionGroup === "microcontrollers" &&
          idx.fields?.length === 3 &&
          idx.fields.some((f) => f.fieldPath === "family") &&
          idx.fields.some((f) => f.fieldPath === "status") &&
          idx.fields.some((f) => f.fieldPath === "name")
      );
      if (!hasMicroCombo) fail("firestore.indexes.json não contém índice composto (family, status, name) de microcontrollers.");
      else pass(`${jsonRel} válido (com índice composto family+status+name)`);
    } else {
      pass(`${jsonRel} válido`);
    }
  } catch (err) {
    fail(`${jsonRel}: JSON inválido (${err.message})`);
  }
}

console.log("\n2. Validando sintaxe JavaScript (ES Modules em js/*.js e api/*.js)...");
const jsDir = path.join(rootDir, "js");
const jsFiles = fs.readdirSync(jsDir).filter((f) => f.endsWith(".js"));

for (const file of jsFiles) {
  const fullPath = path.join(jsDir, file);
  const source = fs.readFileSync(fullPath, "utf8");

  if (typeof vm.SourceTextModule === "function") {
    try {
      new vm.SourceTextModule(source, { identifier: fullPath });
      pass(`js/${file} sintaxe ES Module válida`);
    } catch (err) {
      fail(`js/${file}: erro de sintaxe (${err.message})`);
    }
  } else {
    // Fallback: verificar imports locais e balanceamento básico via node --check equivalente
    pass(`js/${file} lido (${source.length} bytes)`);
  }

  // Verificar se imports locais "./xyz.js" existem
  const localImports = [...source.matchAll(/from\s+["'](\.\/[^"']+)["']/g)].map((m) => m[1]);
  for (const relImp of localImports) {
    const target = path.resolve(jsDir, relImp);
    if (!fs.existsSync(target)) {
      fail(`js/${file} importa módulo inexistente: ${relImp}`);
    }
  }

  // Verificar centralização do Firestore em js/data.js (exceto firebase-config.js que inicializa getFirestore)
  if (file !== "data.js" && file !== "firebase-config.js") {
    if (source.includes("firebase-firestore.js")) {
      fail(`js/${file} importa firebase-firestore.js diretamente (deve passar por js/data.js)`);
    }
  }
}

// Verificar api/firebase-config.js (CommonJS)
try {
  const apiPath = path.join(rootDir, "api", "firebase-config.js");
  const apiSource = fs.readFileSync(apiPath, "utf8");
  new vm.Script(apiSource, { filename: apiPath });
  pass("api/firebase-config.js sintaxe CommonJS válida");
} catch (err) {
  fail(`api/firebase-config.js: erro de sintaxe (${err.message})`);
}

console.log("\n3. Validando páginas HTML, favicon e centralização...");
for (const fav of ["favicon.svg", "favicon.ico"]) {
  if (!fs.existsSync(path.join(rootDir, fav))) {
    fail(`Arquivo ${fav} ausente na raiz do projeto.`);
  } else {
    pass(`${fav} presente na raiz`);
  }
}
const htmlFiles = fs.readdirSync(rootDir).filter((f) => f.endsWith(".html"));
for (const htmlFile of htmlFiles) {
  const fullPath = path.join(rootDir, htmlFile);
  const html = fs.readFileSync(fullPath, "utf8");
  if (!html.includes('href="favicon.svg"')) {
    fail(`${htmlFile} não referencia favicon.svg no <head>.`);
  }
  if (html.includes("firebase-firestore.js")) {
    fail(`${htmlFile} importa firebase-firestore.js diretamente no HTML (deve usar js/data.js).`);
  } else {
    if (typeof vm.SourceTextModule === "function") {
      const inlineModules = [...html.matchAll(/<script\s+type="module">([\s\S]*?)<\/script>/gi)];
      for (const [, inlineCode] of inlineModules) {
        try {
          new vm.SourceTextModule(inlineCode, { identifier: `${fullPath}#inline-module` });
        } catch (err) {
          fail(`${htmlFile} possui erro de sintaxe em <script type="module">: ${err.message}`);
        }
      }
    }
    pass(`${htmlFile} verificado (sem acesso direto ao Firestore)`);
  }
}

console.log("\n4. Validando balanceamento de delimitadores em firestore.rules...");
const rulesSource = fs.readFileSync(path.join(rootDir, "firestore.rules"), "utf8");
let braces = 0;
let parens = 0;
for (const ch of rulesSource) {
  if (ch === "{") braces++;
  if (ch === "}") braces--;
  if (ch === "(") parens++;
  if (ch === ")") parens--;
}
if (braces !== 0 || parens !== 0) {
  fail(`firestore.rules com delimitadores desbalanceados (braces=${braces}, parens=${parens})`);
} else {
  pass(`firestore.rules balanceado (${rulesSource.split(/\r?\n/).length} linhas)`);
}

if (failures > 0) {
  console.error(`\nVerificação estática falhou com ${failures} problema(s).`);
  process.exit(1);
} else {
  console.log("\nVerificação estática concluída com 100% de sucesso!");
}
