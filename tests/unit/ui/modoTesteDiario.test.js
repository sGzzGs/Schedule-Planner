// Created at: 2026-12-15 16:52
import { describe, it, expect, beforeEach, vi } from "vitest";
import fs from "fs";
import path from "path";

describe("Modo Teste do Diário (Simulação de Datas sem Persistência)", () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = `
      <div id="tab-compensacao">
        <span id="comp-banner-turma"></span>
        <span id="comp-banner-curso"></span>
        <span id="comp-banner-ano"></span>
        <span id="comp-banner-ano-wrapper" style="display:none;"></span>
        <span id="comp-banner-ano-dot" style="display:none;"></span>
        <strong id="comp-banner-horas-ministradas">0h00</strong>
        <strong id="comp-banner-hoje-data"></strong>
        <div id="comp-diary-body"></div>
        <div id="comp-vars-grid"></div>
        <div id="comp-toast-container"></div>
        <div id="comp-modal-modo-teste-confirm" style="display: none;"></div>
      </div>
    `;

    const code = fs.readFileSync(
      path.resolve(process.cwd(), "js/compensacao.js"),
      "utf-8"
    );
    // Avalia js/compensacao.js no escopo global do happy-dom
    window.eval(code);

    window.CompState.turmaInfo = {
      curso: "Desenvolvimento de Sistemas",
      turma: "DS_2601",
      docente: "Prof. Teste",
      chTotal: 80
    };
    window.CompState.alunos = ["Ana Silva"];
    window.CompState.diasLetivos = ["2026-12-14", "2026-12-15", "2026-12-16"];
    window.CompState.faltasPorAluno = { "Ana Silva": { "2026-12-14": 2 } };
    window.CompState.modoTesteAtivo = false;
    window.CompState.modoTesteSnapshot = null;
    window.CompState.dataSimuladaHoje = null;
  });

  it("deve manter a data travada quando Modo Teste está desativado", () => {
    window.compNavegarDataSimulada(1);
    expect(window.CompState.dataSimuladaHoje).toBeNull();
    expect(document.getElementById("comp-toast-container").textContent).toContain("Data Travada em Hoje");
  });

  it("deve ativar Modo Teste com toast, aplicar classe visual e permitir navegar para datas futuras/passadas", () => {
    window.compToggleModoTeste();

    expect(window.CompState.modoTesteAtivo).toBe(true);
    expect(window.CompState.modoTesteSnapshot).not.toBeNull();
    expect(document.getElementById("tab-compensacao").classList.contains("comp-test-mode")).toBe(true);
    expect(document.getElementById("comp-toast-container").textContent).toContain("Modo Teste Ativo");
    expect(document.getElementById("comp-btn-modo-teste")).not.toBeNull();

    // Navega para o dia letivo futuro (2026-12-16)
    window.compNavegarDataSimulada(1);
    expect(window.CompState.dataSimuladaHoje).toBe("2026-12-16");

    // Permite digitar/alterar a data diretamente pelo input
    const input = document.getElementById("comp-input-data-simulada");
    expect(input).not.toBeNull();
    window.compAlterarDataSimuladaInput("2027-02-10");
    expect(window.CompState.dataSimuladaHoje).toBe("2027-02-10");
  });

  it("não deve persistir alterações fake no localStorage durante o Modo Teste", () => {
    window.compSalvarTurmaAtualStorage();
    const antes = localStorage.getItem("SENAI_COMP_TURMAS_DATA");
    expect(antes).toBeTruthy();

    window.compToggleModoTeste();
    window.CompState.faltasPorAluno["Ana Silva"]["2026-12-16"] = 4;
    window.compSalvarTurmaAtualStorage();

    const durante = localStorage.getItem("SENAI_COMP_TURMAS_DATA");
    expect(durante).toBe(antes);
  });

  it("deve abrir popup de confirmação ao desativar e restaurar dados reais ao confirmar", () => {
    window.compToggleModoTeste();
    window.CompState.faltasPorAluno["Ana Silva"]["2026-12-16"] = 4;
    window.CompState.anotacoesDiario = "Anotação fake";
    window.compNavegarDataSimulada(1);

    // Tenta desativar -> abre modal de confirmação
    window.compToggleModoTeste();
    const modal = document.getElementById("comp-modal-modo-teste-confirm");
    expect(modal.style.display).toBe("flex");
    expect(window.CompState.modoTesteAtivo).toBe(true);

    // Confirma desativação -> descarta alterações fake e restaura snapshot
    window.compConfirmarDesativarModoTeste();
    expect(modal.style.display).toBe("none");
    expect(window.CompState.modoTesteAtivo).toBe(false);
    expect(window.CompState.dataSimuladaHoje).toBeNull();
    expect(window.CompState.faltasPorAluno["Ana Silva"]["2026-12-16"]).toBeUndefined();
    expect(window.CompState.faltasPorAluno["Ana Silva"]["2026-12-14"]).toBe(2);
    expect(window.CompState.anotacoesDiario).toBe("");
    expect(document.getElementById("tab-compensacao").classList.contains("comp-test-mode")).toBe(false);
  });
});
