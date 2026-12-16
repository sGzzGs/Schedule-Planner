// Created at: 2026-12-16 16:11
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

  document.dispatchEvent(new Event("DOMContentLoaded"));
}

describe("SCO63-d: Almoço, Cálculos de Aulas/Dia e Criação de Novas Turmas", () => {
  beforeEach(() => {
    window.localStorage.clear();
    initEnvironment();
  });

  it("1. Deve ativar Almoço automaticamente acima de 7h/dia (07:30-16:30 -> 08:00) e respeitar desmarcação manual", () => {
    const hi = document.getElementById("horaInicio");
    const hf = document.getElementById("horaFim");
    const hd = document.getElementById("horasPorDia");
    const almoco = document.getElementById("almocoCheck");

    hi.value = "07:30";
    hf.value = "16:30";
    hf.dispatchEvent(new Event("change", { bubbles: true }));

    expect(almoco.checked).toBe(true);
    expect(hd.value).toBe("08:00");

    // Usuário desmarca manualmente: prioridade manual deve atualizar Hora Fim para 15:30
    almoco.checked = false;
    almoco.dispatchEvent(new Event("change", { bubbles: true }));

    expect(almoco.checked).toBe(false);
    expect(hf.value).toBe("15:30");
  });

  it("2. Deve ativar Almoço automaticamente ao selecionar Sábado", () => {
    const satBtn = document.querySelector('.day-btn[data-day="6"]');
    const almoco = document.getElementById("almocoCheck");
    expect(almoco.checked).toBe(false);

    satBtn.click();
    expect(almoco.checked).toBe(true);
  });

  it("3. Deve permitir apagar Aulas/Dia e Total/dia sem forçar valores padrão, e manter relação proporcional com Horas/Aula", () => {
    const hi = document.getElementById("horaInicio");
    const hf = document.getElementById("horaFim");
    const ha = document.getElementById("horasPorAula");
    const ad = document.getElementById("aulasPorDia");
    const hd = document.getElementById("horasPorDia");

    // Total/dia não é readonly e pode ser apagado
    expect(hd.hasAttribute("readonly")).toBe(false);
    hd.value = "";
    hd.dispatchEvent(new Event("input", { bubbles: true }));
    hd.dispatchEvent(new Event("change", { bubbles: true }));
    expect(hd.value).toBe("");

    // Aulas/Dia pode ser apagado sem voltar para 4
    ad.value = "";
    ad.dispatchEvent(new Event("input", { bubbles: true }));
    ad.dispatchEvent(new Event("blur", { bubbles: true }));
    ad.dispatchEvent(new Event("change", { bubbles: true }));
    expect(ad.value).toBe("");

    // Ao preencher Aulas/Dia=8 e Horas/Aula=00:55 -> Total/dia=07:20 e Hora Fim reflete
    hi.value = "08:00";
    ad.value = "8";
    ad.dispatchEvent(new Event("input", { bubbles: true }));
    ha.value = "00:55";
    ha.dispatchEvent(new Event("input", { bubbles: true }));
    expect(hd.value).toBe("07:20");
    // >7h ativa almoço automaticamente -> Hora Fim = 08:00 + 07:20 + 01:00 = 16:20
    expect(hf.value).toBe("16:20");

    // Ao alterar Hora Fim para 15:20 (com almoço ativo -> 06:20 de aula) e Aulas/Dia=8 -> Horas/Aula = 00:48 (ou 380/8 = 47.5 -> 48m)
    hf.value = "17:00"; // 09:00 bruto - 01:00 almoço = 08:00; 08:00 / 8 = 01:00
    hf.dispatchEvent(new Event("change", { bubbles: true }));
    expect(hd.value).toBe("08:00");
    expect(ha.value).toBe("01:00");
  });

  it("4. Deve criar nova turma do zero (só Escola e Coordenador) e a partir da atual (com Docente, Horário e Dias, sem alunos)", () => {
    window.CompState = { alunos: ["Maria", "João"], faltasPorAluno: { Maria: { "2026-04-14": 2 } } };

    document.getElementById("escola").value = "SENAI 102";
    document.getElementById("coordenador").value = "Coord Teste";
    document.getElementById("docente").value = "Prof. Carlos";
    document.getElementById("codigoTurma").value = "TURMA_BASE";
    document.getElementById("nomeCurso").value = "Curso Base";
    document.getElementById("horaInicio").value = "18:20";
    document.getElementById("horaFim").value = "22:00";
    document.getElementById("horasPorDia").value = "03:40";
    document.querySelector('.day-btn[data-day="1"]').click();
    document.querySelector('.day-btn[data-day="3"]').click();

    // Botões devem existir no topo do dropdown
    const btnZero = document.getElementById("btn-nova-turma-zero");
    const btnAtual = document.getElementById("btn-nova-turma-atual");
    expect(btnZero).not.toBeNull();
    expect(btnAtual).not.toBeNull();

    // Criar a partir da atual
    btnAtual.click();
    expect(document.getElementById("escola").value).toBe("SENAI 102");
    expect(document.getElementById("coordenador").value).toBe("Coord Teste");
    expect(document.getElementById("docente").value).toBe("Prof. Carlos");
    expect(document.getElementById("horaInicio").value).toBe("18:20");
    expect(document.getElementById("horaFim").value).toBe("22:00");
    expect(document.getElementById("codigoTurma").value).toBe("");
    expect(document.getElementById("nomeCurso").value).toBe("");
    expect(document.querySelector('.day-btn[data-day="1"]').classList.contains("active")).toBe(true);
    expect(document.querySelector('.day-btn[data-day="3"]').classList.contains("active")).toBe(true);
    expect(window.CompState.alunos).toEqual([]);

    // Criar do zero
    document.getElementById("docente").value = "Prof. Carlos";
    btnZero.click();
    expect(document.getElementById("escola").value).toBe("SENAI 102");
    expect(document.getElementById("coordenador").value).toBe("Coord Teste");
    expect(document.getElementById("docente").value).toBe("");
    expect(document.getElementById("horaInicio").value).toBe("");
    expect(document.getElementById("codigoTurma").value).toBe("");
    expect(document.querySelector('.day-btn[data-day="1"]').classList.contains("active")).toBe(false);
    expect(window.CompState.alunos).toEqual([]);
  });

  it("5. Deve atualizar Horas/Aula e Aulas/Dia automaticamente ao trocar o horário pré-definido", () => {
    const presetSel = document.getElementById("horarioPresetSelect");
    const ha = document.getElementById("horasPorAula");
    const ad = document.getElementById("aulasPorDia");
    const hd = document.getElementById("horasPorDia");
    const almoco = document.getElementById("almocoCheck");

    // 18:20 - 22:00 (03:40) -> 00:55 e 4 aulas
    presetSel.value = "18:20|22:00|Noite|03:40";
    presetSel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(hd.value).toBe("03:40");
    expect(ha.value).toBe("00:55");
    expect(ad.value).toBe("4");

    // 08:00 - 12:00 (04:00) -> 01:00 e 4 aulas
    presetSel.value = "08:00|12:00|Manhã|04:00";
    presetSel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(hd.value).toBe("04:00");
    expect(ha.value).toBe("01:00");
    expect(ad.value).toBe("4");

    // 08:00 - 16:20 (07:20) -> 00:55, 8 aulas e almoço ativo
    presetSel.value = "08:00|16:20|Sábado|07:20";
    presetSel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(hd.value).toBe("07:20");
    expect(ha.value).toBe("00:55");
    expect(ad.value).toBe("8");
    expect(almoco.checked).toBe(true);
  });
});
