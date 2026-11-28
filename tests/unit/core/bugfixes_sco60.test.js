// Created at: 2026-11-27 21:26
import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function initEnvironment() {
  const rootDir = path.resolve(__dirname, "../../../");
  const rawHtml = fs.readFileSync(path.join(rootDir, "index.html"), "utf-8");
  const cleanHtml = rawHtml
    .replace(/<link\b[^>]*>/gi, "")
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "");
  document.documentElement.innerHTML = cleanHtml;

  const holidayCode = fs.readFileSync(path.join(rootDir, "js/holidayService.js"), "utf-8");
  new Function("window", "document", "localStorage", holidayCode)(window, document, localStorage);

  const authCode = fs.readFileSync(path.join(rootDir, "js/authService.js"), "utf-8");
  new Function("window", "document", "localStorage", authCode)(window, document, localStorage);

  const appCode = fs.readFileSync(path.join(rootDir, "js/app.js"), "utf-8");
  new Function("window", "document", "localStorage", appCode)(window, document, localStorage);
}

describe("Correções de Estabilidade, Carga Horária 3h e Salvamento de Turmas", () => {
  beforeEach(() => {
    window.localStorage.clear();
    initEnvironment();
  });

  it("1. Não deve disparar senai:auth-changed ao revalidar o mesmo usuário em carregarPerfilUsuario", async () => {
    let authChangedCount = 0;
    window.addEventListener("senai:auth-changed", () => {
      authChangedCount++;
    });

    const authUser = {
      id: "user-123",
      email: "491201@senai.hub",
      user_metadata: { nif: "491201", nome: "Docente Teste" }
    };

    // Primeiro carregamento: usuário mudou de null para user-123 -> deve notificar 1 vez
    await window.authService.carregarPerfilUsuario(authUser);
    expect(authChangedCount).toBe(1);

    // Segundo carregamento (ex: SIGNED_IN após foco/refresh de token para o mesmo usuário) -> NÃO deve notificar
    await window.authService.carregarPerfilUsuario(authUser);
    expect(authChangedCount).toBe(1);
  });

  it("2. Deve atualizar as aulas de 4h para 3h quando horasPorDia mudar para 03:00 com preserveCustom=true", () => {
    const baseForm = {
      dataInicioStr: "2026-04-06",
      cargaHorariaTotal: "12",
      horasPorDia: "04:00",
      horasPorAula: "01:00",
      aulasPorDia: 4,
      diasSemana: [1, 2, 3, 4],
      ambienteTeoria: "S01",
      ambientePratica: "L01"
    };

    // Gera inicialmente com 4h/dia (3 aulas de 240 min)
    const res4h = window.calculateSchedule(baseForm, false);
    expect(res4h.aulas.length).toBe(3);
    expect(res4h.aulas.every(a => a.minutos === 240)).toBe(true);

    // Altera para 3h/dia mantendo preserveCustom=true (como fazem os inputs do formulário)
    const res3h = window.calculateSchedule(
      { ...baseForm, horasPorDia: "03:00", aulasPorDia: 3 },
      true
    );
    expect(res3h.aulas.length).toBe(4);
    expect(res3h.aulas.every(a => a.minutos === 180)).toBe(true);
  });

  it("3. Não deve salvar instâncias parciais de turma em SENAI_SAVED_MODELS durante autoSaveActiveTurma", () => {
    const codEl = document.getElementById("codigoTurma");
    const cursoEl = document.getElementById("nomeCurso");
    cursoEl.value = "Google Antigravity";

    // Simula digitação parcial com foco em #codigoTurma
    codEl.focus();
    codEl.value = "g";
    window.autoSaveActiveTurma();
    codEl.value = "gooan";
    window.autoSaveActiveTurma();
    codEl.value = "GOOANTIG_2606NG";
    window.autoSaveActiveTurma();

    // Mesmo após blur, uma turma ainda não salva explicitamente não deve ser criada no banco de modelos
    codEl.blur();
    window.autoSaveActiveTurma();

    const savedRaw = window.localStorage.getItem("SENAI_SAVED_MODELS");
    const saved = savedRaw ? JSON.parse(savedRaw) : {};
    expect(Object.keys(saved)).toEqual([]);

    // O rascunho transitório deve preservar o texto mais recente digitado
    const draftRaw = window.localStorage.getItem("SENAI_CRONOGRAMA_DRAFT");
    const draft = draftRaw ? JSON.parse(draftRaw) : {};
    expect(draft.codigoTurma).toBe("GOOANTIG_2606NG");
  });
});
