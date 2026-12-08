# Contexto da aplicação — LabTrack

> Referência operacional para novas sessões. Atualize este arquivo junto com alterações relevantes de arquitetura, dados, segurança ou execução. Não inclua segredos, tokens, IDs de projeto ou dados pessoais.

## Identidade e escopo

- **Nome:** LabTrack — Gestão de Laboratório Didático.
- **Objetivo:** controlar inventário de componentes, ferramentas, microcontroladores e kits de aulas práticas; registrar movimentações de estoque e empréstimos; aplicar controle estrito de acesso baseado em papéis (RBAC).
- **Pasta do projeto:** `gestao-lab/`. Não depende nem deve alterar projetos vizinhos.
- **Arquitetura:** aplicação web estática **Zero-Build** (sem framework nem etapa de compilação no frontend). Cada página HTML carrega seu módulo JavaScript ES Module, que acessa Firebase Authentication e Cloud Firestore exclusivamente pela camada central `js/data.js`.

## Tecnologias e execução

| Área | Implementação |
| --- | --- |
| Interface | HTML5, CSS3, Bootstrap 5.3.3 (com sidebar responsiva `offcanvas-md`) e Bootstrap Icons via CDN |
| Lógica | JavaScript moderno, ES Modules nativos no navegador, sem `package.json` na raiz |
| Identidade | Firebase Authentication (login, auto-cadastro como `VISITANTE` e redefinição de senha) |
| Dados | Cloud Firestore com transações ACID |
| Configuração no deploy | função serverless Vercel `api/firebase-config.js` + variáveis de ambiente |
| Hospedagem | Vercel; alternativa Firebase Hosting |
| Regras, índices e testes | `firestore.rules`, `firestore.indexes.json`, Firebase CLI e pasta isolada `tests/` |

Sirva a pasta por HTTP para testes locais. Para configuração real no `vercel dev` ou produção, defina as variáveis listadas em `.env.example`; elas não devem ser versionadas. Em produção, `js/firebase-config.js` chama `GET /api/firebase-config`. Para desenvolvimento local com emuladores (sem depender da Vercel), defina `window.USE_FIREBASE_EMULATOR = true` ou `localStorage.setItem("USE_FIREBASE_EMULATOR", "true")`: `js/firebase-config.js` detecta a flag antes da requisição HTTP e conecta `auth`, `secondaryAuth` e `db` aos emuladores locais (`9099` e `8080`).

## Estrutura e páginas

```text
gestao-lab/
├── index.html                 # Dashboard (KPIs, estoque crítico e empréstimos/kits atrasados)
├── login.html / register.html # Entrada, recuperação de senha e auto-cadastro Firebase
├── kits.html                  # Kits de aulas práticas (1-clique e devolução com baixa/avaria)
├── components.html            # Catálogo de componentes
├── component-form.html        # Criar/editar componente (Docente/Admin) ou modo leitura (Visitante/Aluno)
├── movements.html             # Histórico de entradas e saídas de estoque (perfis operacionais)
├── tools.html                 # Equipamentos/ferramentas, status operacional, empréstimos e histórico
├── microcontrollers.html      # Placas, status operacional, empréstimos e histórico
├── search.html                # Busca global (kits, componentes, placas e ferramentas)
├── admin-users.html           # Administração de usuários e papéis (Admin)
├── admin-types.html           # Tipos e atributos dinâmicos de componentes (Admin)
├── admin-history.html         # Histórico global unificado, auditoria, CSV e hub de reservas (Admin)
├── js/
│   ├── firebase-config.js     # Inicialização Firebase e fallback para emuladores locais
│   ├── auth-guard.js          # Sessão, perfil, guarda de rotas e avisos não bloqueantes
│   ├── data.js                # Única camada de dados e transações do Firestore
│   ├── nav.js                 # Casca responsiva (offcanvas-md), tema e modal Meus Empréstimos
│   ├── utils.js               # Escape HTML, datas, toasts e constantes de domínio
│   └── <página>.js            # Comportamento específico de cada tela
├── css/styles.css             # Estilos globais, temas claro/escuro e responsividade mobile
├── api/firebase-config.js     # Endpoint Vercel de configuração pública
├── tests/                     # Verificação estática e testes de firestore.rules no Emulator
├── firestore.rules            # Autorização definitiva, RBAC e validação de esquema no banco
├── firestore.indexes.json     # Índices compostos requeridos pelas queries
├── firebase.json              # Configuração de Hosting, regras/índices e portas dos emuladores
└── vercel.json                # URLs limpas e cabeçalhos HTTP de segurança (incluindo CSP)
```

## Domínio e coleções Firestore

| Coleção | Função e campos-chave |
| --- | --- |
| `users` | Perfil: `name`, `email`, `role`, `active`, `createdAt`; ID é o UID do Auth. |
| `componentTypes` | Tipos configuráveis: `name`, `description`, `icon`, `attributes[]` (com opções embutidas). |
| `components` | Inventário: tipo, código, localização, fabricante, `quantity`, `minQuantity` e `critical`. |
| `stockMovements` | Auditoria imutável de entradas/saídas: componente, `type`, `reason`, `quantity`, `userId`, `userName` e `occurredAt`. |
| `tools` | Ferramentas: metadados, `condition`, `status` e `currentLoan`. |
| `toolLoans` | Histórico de empréstimos de ferramentas (inclui `returnedAt`, `returnedByUid`, `returnedByName`). |
| `microcontrollers` | Placas: família, conectividade, `condition`, `status` e `currentLoan`. |
| `microcontrollerLoans` | Histórico de empréstimos de microcontroladores (inclui `returnedAt`, `returnedByUid`, `returnedByName`). |
| `kits` | Kits de aulas práticas: `name`, `description`, `targetClass`, `items[]`, `createdBy`. |
| `kitLoans` | Empréstimos de kits (sem `userEmail` por privacidade): `kitId`, `kitName`, `userId`, `userName`, `items[]`, `status` (`ATIVO`/`DEVOLVIDO`), `borrowedAt`, `expectedReturnAt`, `returnedAt`, `returnedByUid`, `returnedByName`, `returnedItems[]`, `hasLoss`, `totalLostCount`, `returnNotes`. |

Estados operacionais de item emprestável (`tools` e `microcontrollers`): `DISPONIVEL`, `EMPRESTADA`, `MANUTENCAO`, `INDISPONIVEL`. Um componente é crítico quando `quantity <= minQuantity`.

## Fluxos importantes

### Estoque e Kits de Aulas Práticas

`registerMovement()` em `js/data.js` executa uma transação atômica para movimentação manual avulsa de estoque. Docentes e administradores criam e gerenciam kits em `kits.html`. A retirada com 1-clique (`borrowKit()`) valida disponibilidade, baixa atomicamente cada componente e grava as saídas em `stockMovements`.

Na devolução (`returnKitLoan(loanId, actorUser, options)`), há dois caminhos:
1. **Devolução 100% em 1-Clique:** repõe integralmente todas as unidades no estoque;
2. **Devolução com baixa/avaria:** permite informar quantidades efetivamente retornadas íntegras por item; repõe apenas as unidades íntegras em `stockMovements` (`ENTRADA` registrada com `userId: actorUser.uid`) e documenta as perdas/consumos (`hasLoss`, `totalLostCount`, `returnedItems`, `returnNotes`) no próprio `kitLoan`.

Tanto o responsável quanto perfis `DOCENTE` e `ADMIN` podem efetivar a devolução de kits ativos (pela tela de Kits ou pela Auditoria). Empréstimos de kits ativos e atrasados integram os alertas do Dashboard (`listActiveAndOverdueLoans`) e a trilha unificada de Auditoria (`loadUnifiedAuditData`).

### Empréstimos, Status Operacional e Integridade do Acervo

Ferramentas e microcontroladores compartilham o padrão transacional de empréstimo (`DISPONIVEL -> EMPRESTADA`) e devolução (`EMPRESTADA -> DISPONIVEL`), além de modal de histórico individual (`listLoanHistory` e `listMicrocontrollerLoanHistory`) e transição manual entre `DISPONIVEL`, `MANUTENCAO` e `INDISPONIVEL` (para `DOCENTE` e `ADMIN`, bloqueada enquanto o item estiver `EMPRESTADA`).

Travas de integridade impedem:
- excluir equipamentos/placas atualmente `EMPRESTADA` (na camada `js/data.js` e em `firestore.rules`);
- excluir componentes vinculados a Kits cadastrados ou a empréstimos de kits ativos;
- excluir Kits com retiradas em aberto;
- excluir Tipos de Componente utilizados por componentes cadastrados.

### Autenticação, Privacidade (LGPD) e Perfis (RBAC)

`requireAuth()` em `js/auth-guard.js` valida a sessão, carrega ou inicializa `users/{uid}` como `VISITANTE` via `js/data.js` e redireciona com notificações toast não bloqueantes (`sessionStorage`). A proteção definitiva reside em `firestore.rules`:

| Papel | Permissão |
| --- | --- |
| `ADMIN` | Governança completa (`componentTypes`, `users`, `admin-history`) e todas as operações do acervo. Não pode rebaixar, desativar ou excluir a própria conta. |
| `DOCENTE` | Autonomia de bancada: criar, editar, mudar status operacional e excluir componentes, ferramentas, placas e kits; movimentar estoque; retirar e devolver empréstimos/kits próprios ou de alunos. |
| `ALUNO` | Retirar e devolver seus próprios empréstimos/kits (100% ou com baixa/avaria) e registrar movimentações manuais avulsas de estoque (`ENTRADA`/`SAIDA`). Visualiza componentes em modo leitura; não cria, edita nem exclui itens do catálogo ou kits. |
| `VISITANTE` | Somente consulta do catálogo (`componentTypes`, `components` em modo leitura, `tools`, `microcontrollers`, `kits`). Sem acesso a `stockMovements` ou históricos/identidades de empréstimos de terceiros. |

## Segurança e configuração

- `api/firebase-config.js` aceita apenas `GET`, valida variáveis obrigatórias e responde com `Cache-Control: no-store`.
- `firestore.rules` valida esquema, tipos, limites de tamanho, imutabilidade de metadados de criação e listas estritas de chaves alteradas (`affectedKeys().hasOnly(...)`) tanto em `create` quanto em `update`, com bloqueio padrão (`default deny`) na raiz.
- `vercel.json` configura URLs limpas e cabeçalhos HTTP de segurança (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` e `Permissions-Policy`).
- Índices compostos estão declarados em `firestore.indexes.json` (incluindo filtro combinado `family + status + name` para `microcontrollers`).

## Convenções de manutenção

- Sempre use `escapeHtml()` antes de inserir texto dinâmico via `innerHTML`.
- Use `showToast`, `showSuccess` e `showError` em `js/utils.js` (evite `alert()` nativo).
- Centralize todo acesso ao Firestore em `js/data.js` (nenhum outro arquivo `.js` ou `.html` deve importar `firebase-firestore.js`).
- Mantenha `serverTimestamp()` para eventos e `runTransaction()` para alterações atômicas de saldo e empréstimo.
- Para novo status, papel, coleção ou campo, atualize em conjunto UI, `js/data.js`, `firestore.rules`, `firestore.indexes.json`, testes em `tests/` e este `CONTEXT.md`.

## Verificação e publicação

A pasta isolada `tests/` valida a aplicação sem introduzir etapa de build no frontend:

```powershell
# Verificação estática de sintaxe ES Modules, JSON, HTML e centralização em js/data.js
npm.cmd --prefix tests run check

# Testes automatizados de firestore.rules nos 4 perfis via Firestore Emulator
Set-Location tests; npm.cmd test
```

Para publicar regras e índices no Firebase de produção (**somente após autorização explícita do usuário**):

```powershell
npx firebase-tools deploy --only firestore:rules,firestore:indexes --non-interactive
```
