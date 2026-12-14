// js/nav.js
import { logout, consumeFlashError } from "./auth-guard.js";
import { escapeHtml, formatDate, showSuccess, showError } from "./utils.js";
import { getMyActiveLoans, returnLoan, returnMicrocontrollerLoan, returnKitLoan } from "./data.js";

const NAV_ITEMS = [
  { key: "dashboard", href: "index.html", label: "Dashboard", icon: "bi-speedometer2" },
  { key: "kits", href: "kits.html", label: "Kits de Aulas", icon: "bi-box-seam-fill" },
  { key: "cabinets", href: "cabinets.html", label: "Armários", icon: "bi-grid-3x3-gap" },
  { key: "components", href: "components.html", label: "Componentes", icon: "bi-cpu" },
  { key: "microcontrollers", href: "microcontrollers.html", label: "Microcontroladores", icon: "bi-motherboard" },
  { key: "tools", href: "tools.html", label: "Equipamentos e Ferramentas", icon: "bi-tools" },
  { key: "movements", href: "movements.html", label: "Movimentações", icon: "bi-clock-history", operatorOnly: true },
];

const ADMIN_ITEM = { key: "admin", href: "admin-types.html", label: "Administração", icon: "bi-gear" };

/**
 * Monta a casca da aplicação (sidebar responsiva offcanvas-md + topbar) dentro de #app-shell
 * e move o conteúdo original da página para dentro de <main>.
 */
export function renderLayout(user, activePageKey) {
  const shell = document.getElementById("app-shell");
  if (!shell) return;

  const isVisitor = user.role === "VISITANTE";
  const existingContent = shell.innerHTML;

  const visibleNavItems = NAV_ITEMS.filter((item) => !(item.operatorOnly && isVisitor));

  const navLinks = visibleNavItems
    .map(
      (item) => `
      <a href="${item.href}" class="nav-link ${item.key === activePageKey ? "active" : ""}">
        <i class="bi ${item.icon}"></i> ${item.label}
      </a>`
    )
    .join("");

  const adminLink =
    user.role === "ADMIN"
      ? `<a href="${ADMIN_ITEM.href}" class="nav-link ${
          ["admin", "admin-users", "admin-history"].includes(activePageKey) ? "active" : ""
        }"><i class="bi ${ADMIN_ITEM.icon}"></i> ${ADMIN_ITEM.label}</a>`
      : "";

  const userInitials = getInitials(user.name);

  const topbarRightAction = isVisitor
    ? `<span class="small text-body-secondary ms-auto d-flex align-items-center gap-2 px-2 py-1 border rounded-2" title="Peça a um administrador para liberar seu perfil de Aluno ou Docente">
         <i class="bi bi-eye"></i>
         <span class="d-none d-sm-inline">Modo consulta (Visitante)</span>
         <span class="d-inline d-sm-none">Visitante</span>
       </span>`
    : `<!-- Botão Meus Empréstimos -->
       <button id="my-loans-btn" class="btn btn-sm btn-outline-primary ms-auto d-flex align-items-center gap-2" title="Ver meus itens emprestados">
         <i class="bi bi-person-workspace"></i>
         <span class="d-none d-sm-inline">Meus Empréstimos</span>
         <span id="my-loans-badge" class="badge bg-primary rounded-pill d-none">0</span>
       </button>`;

  shell.innerHTML = `
    <div class="d-flex vh-100 overflow-hidden">
      <aside
        class="offcanvas-md offcanvas-start labtrack-sidebar d-flex flex-column p-3"
        tabindex="-1"
        id="labtrack-sidebar-offcanvas"
        aria-labelledby="labtrack-sidebar-label"
      >
        <!-- Cabeçalho Superior da Sidebar -->
        <div class="lt-sidebar-brand">
          <div class="d-flex align-items-center justify-content-between gap-2">
            <div class="d-flex align-items-center gap-2">
              <span class="lt-brand-mark" aria-hidden="true">
                <i class="bi bi-cpu-fill"></i>
              </span>
              <span class="lt-brand-name" id="labtrack-sidebar-label">LabTrack</span>
            </div>
            <button
              type="button"
              class="btn-close d-md-none"
              data-bs-dismiss="offcanvas"
              data-bs-target="#labtrack-sidebar-offcanvas"
              aria-label="Fechar menu"
            ></button>
          </div>
          <p class="lt-brand-subtitle mb-0">Laboratório Didático · SENAI</p>
        </div>

        <nav class="nav flex-column gap-1 flex-grow-1 overflow-auto" aria-label="Navegação principal">
          ${navLinks}
          ${adminLink}
        </nav>

        <!-- Rodapé do Usuário Logado -->
        <div class="lt-sidebar-footer">
          <div class="d-flex align-items-center gap-2 mb-3 px-1">
            <span class="lt-user-avatar" aria-hidden="true">${escapeHtml(userInitials)}</span>
            <div class="min-w-0 flex-grow-1">
              <p class="small fw-semibold mb-0 text-truncate" title="${escapeHtml(user.name)}">${escapeHtml(user.name)}</p>
              <p class="small text-body-secondary mb-0">${roleLabel(user.role)}</p>
            </div>
          </div>
          <button id="logout-btn" class="btn btn-sm btn-outline-secondary w-100 d-flex align-items-center justify-content-center gap-2">
            <i class="bi bi-box-arrow-right"></i> Sair
          </button>
        </div>
      </aside>

      <div class="flex-grow-1 d-flex flex-column overflow-hidden">
        <header class="labtrack-topbar d-flex align-items-center px-3 px-md-4 gap-2 gap-md-3">
          <button
            class="btn btn-sm btn-outline-secondary d-md-none"
            type="button"
            data-bs-toggle="offcanvas"
            data-bs-target="#labtrack-sidebar-offcanvas"
            aria-controls="labtrack-sidebar-offcanvas"
            aria-label="Abrir menu de navegação"
          >
            <i class="bi bi-list fs-5 lh-1"></i>
          </button>

          <form id="global-search-form" class="lt-search-bar flex-grow-1" style="max-width: 440px;">
            <div class="input-group input-group-sm">
              <span class="input-group-text border-end-0"><i class="bi bi-search"></i></span>
              <input
                id="global-search-input"
                type="search"
                class="form-control border-start-0"
                placeholder="Buscar: 100uF 25V, 1k5, LM358, gaveta 12, multímetro..."
              />
            </div>
          </form>

          ${topbarRightAction}

          <button id="theme-toggle-btn" class="btn btn-sm btn-outline-secondary" title="Alternar tema" aria-label="Alternar tema claro ou escuro">
            <i class="bi bi-moon-stars"></i>
          </button>
        </header>

        <main class="flex-grow-1 overflow-auto p-3 p-md-4">
          ${existingContent}
        </main>
      </div>
    </div>

    <!-- Modal Global: Meus Empréstimos -->
    <div class="modal fade" id="my-loans-modal" tabindex="-1" aria-hidden="true">
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title h6 d-flex align-items-center gap-2">
              <i class="bi bi-person-workspace text-primary"></i>
              Meus Itens Emprestados
            </h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
          </div>
          <div class="modal-body small" id="my-loans-body">
            <div class="d-flex align-items-center gap-2 py-3">
              <div class="spinner-border spinner-border-sm text-primary" role="status"></div>
              <span>Carregando seus empréstimos...</span>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-sm btn-outline-secondary" data-bs-dismiss="modal">Fechar</button>
          </div>
        </div>
      </div>
    </div>
  `;

  document.getElementById("logout-btn").addEventListener("click", logout);

  document.getElementById("global-search-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = document.getElementById("global-search-input").value.trim();
    if (q) window.location.href = `search.html?q=${encodeURIComponent(q)}`;
  });

  const themeBtn = document.getElementById("theme-toggle-btn");
  themeBtn.addEventListener("click", toggleTheme);
  updateThemeIcon(themeBtn);

  // Exibir eventual mensagem de redirecionamento de permissão sem alert() bloqueante
  const flashMsg = consumeFlashError();
  if (flashMsg) {
    setTimeout(() => showError(flashMsg), 100);
  }

  // Inicializar Meus Empréstimos para perfis operacionais
  if (!isVisitor) {
    setupMyLoans(user);
  }
}

function roleLabel(role) {
  return { ADMIN: "Administrador", DOCENTE: "Docente", VISITANTE: "Visitante", ALUNO: "Aluno" }[role] || role;
}

function getInitials(name) {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "LT";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function applyStoredTheme() {
  const stored = localStorage.getItem("labtrack_theme") || "dark";
  document.documentElement.setAttribute("data-bs-theme", stored);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-bs-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-bs-theme", current);
  localStorage.setItem("labtrack_theme", current);
  updateThemeIcon(document.getElementById("theme-toggle-btn"));
}

function updateThemeIcon(btn) {
  if (!btn) return;
  const isDark = document.documentElement.getAttribute("data-bs-theme") === "dark";
  btn.innerHTML = isDark ? '<i class="bi bi-sun"></i>' : '<i class="bi bi-moon-stars"></i>';
}

/**
 * Carrega e controla o modal e badge de "Meus Empréstimos"
 */
async function setupMyLoans(user) {
  const myLoansBtn = document.getElementById("my-loans-btn");
  const myLoansBadge = document.getElementById("my-loans-badge");
  const myLoansBody = document.getElementById("my-loans-body");
  const modalEl = document.getElementById("my-loans-modal");

  let modalInstance = null;
  if (modalEl && window.bootstrap?.Modal) {
    modalInstance = new bootstrap.Modal(modalEl);
  }

  async function refreshLoansList() {
    try {
      const items = await getMyActiveLoans(user.uid, user.role);
      const count = items.length;

      if (count > 0) {
        myLoansBadge.textContent = count;
        myLoansBadge.classList.remove("d-none");
        const hasOverdue = items.some((i) => i.isOverdue);
        myLoansBadge.className = `badge rounded-pill ${hasOverdue ? "bg-danger" : "bg-primary"}`;
      } else {
        myLoansBadge.classList.add("d-none");
      }

      if (!myLoansBody) return;

      if (count === 0) {
        myLoansBody.innerHTML = `
          <div class="text-center py-4 text-body-secondary">
            <i class="bi bi-check2-circle fs-3 text-success d-block mb-2"></i>
            <p class="mb-0 fw-medium">Você não possui nenhum equipamento, placa ou kit emprestado no momento.</p>
          </div>`;
        return;
      }

      myLoansBody.innerHTML = `
        <p class="text-body-secondary mb-3">Você possui <strong>${count}</strong> item(ns) sob sua responsabilidade:</p>
        <div class="list-group gap-2">
          ${items
            .map(
              (item) => `
            <div class="list-group-item d-flex justify-content-between align-items-center gap-2 p-3 rounded-3 border">
              <div>
                <div class="d-flex align-items-center gap-2 mb-1 flex-wrap">
                  <i class="bi ${item.icon} text-primary"></i>
                  <span class="fw-semibold">${escapeHtml(item.name)}</span>
                  <span class="badge bg-secondary-subtle text-body border" style="font-size: 0.7rem;">${escapeHtml(item.typeLabel)}</span>
                </div>
                ${item.details ? `<div class="text-body-secondary small mb-1">${escapeHtml(item.details)}</div>` : ""}
                <div class="small">
                  ${
                    item.isOverdue
                      ? `<span class="text-danger fw-medium"><i class="bi bi-exclamation-octagon me-1"></i>Devolução atrasada! Prevista para ${formatDate(item.expectedReturnAt)}</span>`
                      : `<span class="text-body-secondary">Devolução prevista: ${formatDate(item.expectedReturnAt)}</span>`
                  }
                </div>
              </div>
              <div>
                <button
                  class="btn btn-sm btn-outline-primary return-my-loan-btn text-nowrap"
                  data-type="${item.type}"
                  data-id="${item.id}"
                  data-loan-id="${item.loanId}"
                  title="Devolver este item ao laboratório (100%)"
                >
                  <i class="bi bi-box-arrow-in-left me-1"></i> Devolver
                </button>
              </div>
            </div>`
            )
            .join("")}
        </div>
        <p class="text-body-secondary mt-3 mb-0" style="font-size: 0.75rem;">
          <i class="bi bi-info-circle me-1"></i> Para informar baixa/avaria de componentes de um Kit de Aula, acesse a página <a href="kits.html">Kits de Aulas</a>.
        </p>`;

      myLoansBody.querySelectorAll(".return-my-loan-btn").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const type = btn.dataset.type;
          const id = btn.dataset.id;
          const loanId = btn.dataset.loanId;

          btn.disabled = true;
          btn.innerHTML = `<span class="spinner-border spinner-border-sm" role="status"></span>`;

          try {
            if (type === "KIT") {
              await returnKitLoan(loanId, user);
            } else if (type === "TOOL") {
              await returnLoan(id, loanId, user);
            } else {
              await returnMicrocontrollerLoan(id, loanId, user);
            }
            showSuccess("Item/Kit devolvido com sucesso!");
            await refreshLoansList();
          } catch (err) {
            console.error(err);
            showError("Erro ao devolver item: " + err.message);
            btn.disabled = false;
            btn.innerHTML = `<i class="bi bi-box-arrow-in-left me-1"></i> Devolver`;
          }
        });
      });
    } catch (err) {
      console.error("Erro ao carregar meus empréstimos:", err);
    }
  }

  if (myLoansBtn) {
    myLoansBtn.addEventListener("click", () => {
      refreshLoansList();
      modalInstance?.show();
    });
  }

  // Carregar contagem inicial em segundo plano
  refreshLoansList();
}

// Limpeza de segurança para garantir que nenhum backdrop de modal trave a interface
document.addEventListener("hidden.bs.modal", () => {
  const openModals = document.querySelectorAll(".modal.show");
  if (openModals.length === 0) {
    document.querySelectorAll(".modal-backdrop").forEach((b) => b.remove());
    document.body.classList.remove("modal-open");
    document.body.style.removeProperty("overflow");
    document.body.style.removeProperty("padding-right");
  }
});
