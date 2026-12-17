// Created at: 2026-12-17 17:27
import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function initCompEnvironment() {
  const rootDir = path.resolve(__dirname, "../../../");
  const rawHtml = fs.readFileSync(path.join(rootDir, "index.html"), "utf-8");
  const cleanHtml = rawHtml
    .replace(/<link\b[^>]*>/gi, "")
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "");
  document.documentElement.innerHTML = cleanHtml;

  const compCode = fs.readFileSync(path.join(rootDir, "js/compensacao.js"), "utf-8");
  new Function("window", "document", "localStorage", compCode)(window, document, localStorage);
}

describe("Reconciliação e Limite de Horas-Falta por Carga Real da Aula", () => {
  beforeEach(() => {
    window.localStorage.clear();
    initCompEnvironment();
  });

  it("1. Deve limitar cálculos de falta à carga real da aula (3h00) mesmo se houver registro legado de 3h40", () => {
    window.CompState.turmaInfo.chTotal = 40;
    window.CompState.diasLetivos = ["2026-11-25", "2026-11-26", "2026-12-03"];
    window.CompState.aulasMap = new Map([
      ["2026-11-25", { dataKey: "2026-11-25", horas: 3, minutos: 180 }],
      ["2026-11-26", { dataKey: "2026-11-26", horas: 3, minutos: 180 }],
      ["2026-12-03", { dataKey: "2026-12-03", horas: 3, minutos: 180 }]
    ]);

    window.CompState.alunos = ["João Pedro", "Julia Queiroz", "Italo Oshiro"];
    window.CompState.faltasPorAluno = {
      "João Pedro": { "2026-11-25": 220 / 60 }, // legado 3h40
      "Julia Queiroz": {
        "2026-11-25": 220 / 60, // legado 3h40
        "2026-11-26": 220 / 60, // legado 3h40
        "2026-12-03": 3         // atual 3h00
      }
    };

    // Mesmo antes de reconciliar in-place, o cálculo já respeita os 3h00 da aula
    expect(window.compObterFaltasAteHoje("João Pedro")).toBe(3);
    expect(window.compObterFaltasAteHoje("Julia Queiroz")).toBe(9);
    expect(window.compObterFaltasAteHoje("Italo Oshiro")).toBe(0);

    // E na tabela renderizada, os totais exibidos devem ser 3h00 e 9h00 (jamais 3h40 ou 10h20)
    window.compRenderizarDiario();
    expect(document.getElementById("comp-total-Jo_o_Pedro")?.textContent.trim()).toBe("3h00");
    expect(document.getElementById("comp-total-Julia_Queiroz")?.textContent.trim()).toBe("9h00");
  });

  it("2. Deve reconciliar in-place faltas antigas maiores que a carga do dia preservando parciais e dias fantasmas", () => {
    window.CompState.aulasMap = new Map([
      ["2026-11-25", { dataKey: "2026-11-25", horas: 3, minutos: 180 }],
      ["2026-11-26", { dataKey: "2026-11-26", horas: 3, minutos: 180 }]
    ]);

    window.CompState.faltasPorAluno = {
      "Aluno Teste": {
        "2026-11-25": 220 / 60, // 3h40 legado -> deve virar 3h00
        "2026-11-26": 2,        // 2h00 parcial -> deve permanecer 2h00
        "2026-11-10": 220 / 60  // Dia fantasma (fora de aulasMap) -> preservado
      }
    };

    const alterado = window.compReconciliarFaltasComCargaHoraria(false);
    expect(alterado).toBe(true);
    expect(window.CompState.faltasPorAluno["Aluno Teste"]["2026-11-25"]).toBe(3);
    expect(window.CompState.faltasPorAluno["Aluno Teste"]["2026-11-26"]).toBe(2);
    expect(window.CompState.faltasPorAluno["Aluno Teste"]["2026-11-10"]).toBeCloseTo(220 / 60, 5);
  });
});
