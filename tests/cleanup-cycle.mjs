// tests/cleanup-cycle.mjs
//
// Utilitário seguro de linha de comando para limpeza seletiva de fim de ciclo do LabTrack.
// Apaga APENAS as 7 coleções de componentes/ferramentas/kits/históricos correlatos,
// preservando estritamente `users`, `microcontrollers` e `microcontrollerLoans`.
//
// Uso em modo simulação (padrão — não apaga nada):
//   node tests/cleanup-cycle.mjs --project <SEU_PROJECT_ID>
//
// Uso real (somente quando desejar efetivar a limpeza no Firebase):
//   node tests/cleanup-cycle.mjs --project <SEU_PROJECT_ID> --execute --confirm LIMPAR-ACERVO

import { spawnSync } from "node:child_process";

const TARGET_COLLECTIONS = Object.freeze([
  "components",
  "componentTypes",
  "kits",
  "kitLoans",
  "stockMovements",
  "tools",
  "toolLoans",
]);

const PRESERVED_COLLECTIONS = Object.freeze([
  "users",
  "cabinets",
  "microcontrollers",
  "microcontrollerLoans",
]);

function parseArgs(argv) {
  const args = { project: "", execute: false, confirm: "" };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--project" && argv[i + 1]) {
      args.project = argv[++i];
    } else if (token === "--execute") {
      args.execute = true;
    } else if (token === "--confirm" && argv[i + 1]) {
      args.confirm = argv[++i];
    }
  }
  return args;
}

const { project, execute, confirm } = parseArgs(process.argv.slice(2));

console.log("==============================================================");
console.log(" LabTrack — Limpeza Seletiva de Fim de Ciclo (Via Terminal)");
console.log("==============================================================");
console.log("\nColeções preservadas (NÃO serão tocadas):");
for (const col of PRESERVED_COLLECTIONS) {
  console.log(`  [MANTER]  ${col}`);
}

console.log("\nColeções alvo da limpeza:");
for (const col of TARGET_COLLECTIONS) {
  console.log(`  [APAGAR]  ${col}`);
}

if (!project) {
  console.log("\nInforme o ID do projeto Firebase com --project <PROJECT_ID>.");
  console.log("Dica: liste seus projetos com: npx firebase-tools projects:list");
  process.exit(0);
}

if (!execute || confirm !== "LIMPAR-ACERVO") {
  console.log(`\n[SIMULAÇÃO / DRY-RUN] Projeto alvo: ${project}`);
  console.log("Nenhum dado foi apagado. Para executar de fato, rode:");
  console.log(
    `\n  node tests/cleanup-cycle.mjs --project ${project} --execute --confirm LIMPAR-ACERVO\n`
  );
  process.exit(0);
}

console.log(`\nIniciando limpeza seletiva no projeto "${project}"...\n`);
const npxBin = process.platform === "win32" ? "npx.cmd" : "npx";

for (const col of TARGET_COLLECTIONS) {
  if (PRESERVED_COLLECTIONS.includes(col)) {
    throw new Error(`Trava de segurança acionada: tentativa de tocar coleção preservada (${col}).`);
  }
  console.log(`-> Limpando coleção "${col}"...`);
  const res = spawnSync(
    npxBin,
    ["firebase-tools", "firestore:delete", col, "-r", "--project", project, "--force"],
    { stdio: "inherit", shell: process.platform === "win32" }
  );
  if (res.status !== 0) {
    console.error(`\nFalha ao limpar a coleção "${col}" (código ${res.status}). Operação interrompida.`);
    process.exit(res.status || 1);
  }
}

console.log("\nLimpeza seletiva concluída com sucesso!");
console.log("As coleções users, microcontrollers e microcontrollerLoans foram preservadas.");
console.log("Próximo passo: acesse Administração -> Tipos de componente e clique em 'Gerar Tipos Padronizados'.");
