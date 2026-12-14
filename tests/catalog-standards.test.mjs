// tests/catalog-standards.test.mjs
//
// Testes unitários das regras de padronização eletrônica, localização física
// (armários e múltiplas gavetas) e decodificação de códigos comerciais.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  STANDARD_COMPONENT_TYPES,
  parseDrawersInput,
  formatComponentLocation,
  formatToolLocation,
  normalizeCabinetKey,
  parseSlotToken,
  buildCabinetInventoryMap,
  parseEngineeringValue,
  decodeCapacitorMarking,
  buildComponentStandardization,
} from "../js/catalog-standards.js";

describe("Padronização de Localização Física (Armários e Gavetas)", () => {
  it("normaliza, ordena numericamente e remove duplicatas de múltiplas gavetas", () => {
    const res1 = parseDrawersInput("Gavetas 72 e 64");
    assert.deepEqual(res1.drawers, ["64", "72"]);
    assert.equal(res1.primaryDrawer, 64);

    const res2 = parseDrawersInput("30, 05, 20 / 5");
    assert.deepEqual(res2.drawers, ["5", "20", "30"]);
    assert.equal(res2.primaryDrawer, 5);
  });

  it("formata localização combinando Armário opcional + Gaveta(s)", () => {
    assert.equal(formatComponentLocation({ cabinet: "", drawers: ["12"] }), "Gaveta 12");
    assert.equal(formatComponentLocation({ cabinet: "", drawers: ["20", "30"] }), "Gavetas 20, 30");
    assert.equal(
      formatComponentLocation({ cabinet: "Armário 2", drawers: ["15"] }),
      "Armário 2 · Gaveta 15"
    );
    assert.equal(
      formatToolLocation({ cabinet: "Armário B", shelfOrDrawer: "Prateleira 2" }),
      "Armário B · Prateleira 2"
    );
  });
});

describe("Normalização de Valores Eletrônicos e Marcações Comerciais", () => {
  it("converte notação de engenharia (1k5, 4R7, 2M2, 4.7) para padrão brasileiro com unidade", () => {
    assert.deepEqual(parseEngineeringValue("1k5"), {
      value: "1,5",
      unitHint: "kΩ",
      voltageHint: null,
    });
    assert.deepEqual(parseEngineeringValue("4R7"), {
      value: "4,7",
      unitHint: "Ω",
      voltageHint: null,
    });
    assert.deepEqual(parseEngineeringValue("4.70"), {
      value: "4,7",
      unitHint: null,
      voltageHint: null,
    });
  });

  it("corrige hábito antigo de separadores (-, /, espaço) em capacitores para o mesmo padrão único", () => {
    const capType = STANDARD_COMPONENT_TYPES.find((t) => t.presetKey === "CAPACITOR");
    const inputs = ["100uF - 25V", "100uF/25V", "100uF 25V", "100.0µF/25V"];

    const generated = inputs.map((raw) =>
      buildComponentStandardization({
        type: capType,
        rawAttributes: {
          dielectric: "opt_eletrolitico",
          capacitance: raw,
          unit: "opt_uf",
        },
        drawers: "12",
      })
    );

    for (const item of generated) {
      assert.equal(item.name, "Eletrolítico · 100 µF · 25V");
      assert.equal(item.location, "Gaveta 12");
      assert.equal(item.duplicateSignature, generated[0].duplicateSignature);
    }
  });

  it("decodifica códigos EIA e europeus de capacitores de poliéster/cerâmicos (2A104K, 473K250V, µ22K63)", () => {
    const c1 = decodeCapacitorMarking("2a104k");
    assert.equal(c1.code, "2A104K");
    assert.equal(c1.value, "100");
    assert.equal(c1.unit, "nF");
    assert.equal(c1.voltage, "100V");

    const c2 = decodeCapacitorMarking("473K250V");
    assert.equal(c2.value, "47");
    assert.equal(c2.unit, "nF");
    assert.equal(c2.voltage, "250V");

    const c3 = decodeCapacitorMarking("µ22K63");
    assert.equal(c3.value, "220");
    assert.equal(c3.unit, "nF");
    assert.equal(c3.voltage, "63V");
  });

  it("normaliza códigos de Circuitos Integrados removendo espaços e hífens soltos (ht12-e == HT12E)", () => {
    const icType = STANDARD_COMPONENT_TYPES.find((t) => t.presetKey === "IC");
    const a = buildComponentStandardization({
      type: icType,
      rawAttributes: {
        partNumber: "ht12-e",
        functionGroup: "opt_codificador_rf",
        package: "opt_dip_neg_18",
      },
      drawers: "70, 72",
    });
    const b = buildComponentStandardization({
      type: icType,
      rawAttributes: {
        partNumber: "  HT12E ",
        functionGroup: "opt_codificador_rf",
        package: "opt_dip_neg_18",
      },
      drawers: "72, 70",
    });

    assert.equal(a.name, b.name);
    assert.ok(a.name.startsWith("HT12E · "));
    assert.equal(a.location, "Gavetas 70, 72");
    assert.equal(a.duplicateSignature, b.duplicateSignature);
  });
});

describe("Mapa Espacial de Armários e Gaveteiros (buildCabinetInventoryMap)", () => {
  it("unifica variações de nome de armário e extrai números de prateleiras/gavetas", () => {
    assert.equal(normalizeCabinetKey("Armário 01"), "armario 1");
    assert.equal(normalizeCabinetKey("  armario   1 "), "armario 1");
    assert.equal(parseSlotToken("Prateleira 02"), "2");
    assert.equal(parseSlotToken("Gaveta 04A"), "4A");
    assert.equal(parseSlotToken("Porta Superior"), "Porta Superior");
  });

  it("gera sequência numerada completa (ocupadas, críticas e vazias) para Gaveteiro Principal e Armários", () => {
    const map = buildCabinetInventoryMap({
      cabinets: [
        {
          id: "cab-arm-1",
          name: "Armário 1",
          kind: "ARMARIO",
          slotPrefix: "PRATELEIRA",
          startNumber: 1,
          totalSlots: 4,
          columns: 2,
        },
      ],
      components: [
        {
          id: "c-res",
          componentTypeName: "Resistor",
          name: "1,5 kΩ · 1/4W · 5%",
          cabinet: null,
          drawers: ["20", "30"],
          quantity: 100,
          minQuantity: 10,
          critical: false,
        },
        {
          id: "c-ci-crit",
          componentTypeName: "Circuito Integrado",
          name: "LM358N · AmpOp / Comparador · DIP-8",
          cabinet: null,
          drawers: ["64"],
          quantity: 2,
          minQuantity: 5,
          critical: true,
        },
        {
          id: "c-no-loc",
          componentTypeName: "Diodo / Retificador",
          name: "Retificador · 1N4007",
          cabinet: null,
          drawers: [],
          location: null,
          quantity: 15,
          minQuantity: 5,
          critical: false,
        },
      ],
      tools: [
        {
          id: "t-mult",
          name: "Multímetro Fluke",
          category: "INSTRUMENTACAO",
          cabinet: "Armário 01",
          shelfOrDrawer: "Prateleira 2",
          status: "DISPONIVEL",
        },
      ],
    });

    assert.equal(map.cabinets.length, 2);
    assert.equal(map.unassignedComponents.length, 1);
    assert.equal(map.unassignedComponents[0].id, "c-no-loc");

    // 1. Gaveteiro Principal (72 gavetas numeradas: 3 ocupadas, 69 livres, 2 componentes únicos)
    const mainDrawer = map.cabinets.find((c) => c.isDefaultDrawerUnit);
    assert.ok(mainDrawer);
    assert.equal(mainDrawer.totalSlots, 72);
    assert.equal(mainDrawer.occupiedSlotsCount, 3);
    assert.equal(mainDrawer.emptySlotsCount, 69);
    assert.equal(mainDrawer.componentCount, 2);
    assert.equal(mainDrawer.criticalCount, 1);

    const slot1 = mainDrawer.slots.find((s) => s.token === "1");
    const slot20 = mainDrawer.slots.find((s) => s.token === "20");
    const slot30 = mainDrawer.slots.find((s) => s.token === "30");
    const slot64 = mainDrawer.slots.find((s) => s.token === "64");

    assert.equal(slot1.isEmpty, true);
    assert.equal(slot1.state, "EMPTY");
    assert.equal(slot20.components.length, 1);
    assert.equal(slot30.components.length, 1);
    assert.equal(slot64.state, "ALERT");

    // 2. Armário 1 ("Armário 01" da ferramenta converge com "Armário 1" configurado)
    const arm1 = map.cabinets.find((c) => c.id === "cab-arm-1");
    assert.ok(arm1);
    assert.equal(arm1.totalSlots, 4);
    assert.equal(arm1.toolCount, 1);
    assert.equal(arm1.occupiedSlotsCount, 1);
    assert.equal(arm1.emptySlotsCount, 3);

    const prat2 = arm1.slots.find((s) => s.token === "2");
    assert.equal(prat2.label, "Prateleira 2");
    assert.equal(prat2.tools.length, 1);
    assert.equal(prat2.tools[0].id, "t-mult");
  });
});
