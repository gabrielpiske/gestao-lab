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

Sirva a pasta por HTTP para testes locais. Para configuração real no `vercel dev` ou produção, defina as variáveis listadas em `.env.example`; elas não devem ser versionadas. Em produção, `js/firebase-config.js` chama `GET /api/firebase-config`. Para desenvolvimento local com emuladores (sem depender da Vercel), acesse `http://127.0.0.1:5000/login.html?emulator=1` em `localhost`/`127.0.0.1` ou defina `window.USE_FIREBASE_EMULATOR = true` / `localStorage.setItem("USE_FIREBASE_EMULATOR", "true")`: `js/firebase-config.js` detecta a flag antes da requisição HTTP e conecta `auth`, `secondaryAuth` e `db` aos emuladores locais (`9099` e `8080`).

## Estrutura e páginas

```text
gestao-lab/
├── index.html                 # Dashboard (KPIs, estoque crítico e empréstimos/kits atrasados)
├── login.html / register.html # Entrada, recuperação de senha e auto-cadastro Firebase
├── kits.html                  # Kits de aulas práticas (1-clique e devolução com baixa/avaria)
├── cabinets.html              # Visualização espacial de armários e gaveteiros numerados (componentes + ferramentas)
├── components.html            # Catálogo padronizado por gaveta, filtro/ordenação por gaveta e modal de baixa rápida
├── component-form.html        # Cadastro padronizado (modo inventário contínuo, prévia ao vivo e anti-duplicidade)
├── movements.html             # Histórico de entradas e saídas de estoque com especificação e gaveta
├── tools.html                 # Equipamentos/ferramentas (categoria padronizada, local estruturado e empréstimos)
├── microcontrollers.html      # Placas, status operacional, empréstimos e histórico
├── search.html                # Busca global multi-termo (kits, componentes + gavetas, placas e ferramentas)
├── admin-users.html           # Administração de usuários e papéis (Admin)
├── admin-types.html           # Tipos de componente e gerador das 10 categorias padronizadas (Admin)
├── admin-history.html         # Histórico global unificado, auditoria, CSV e hub de reservas (Admin)
├── favicon.svg / favicon.ico  # Ícone vetorial e fallback ICO da marca LabTrack nas abas do navegador
├── js/
│   ├── firebase-config.js     # Inicialização Firebase e fallback para emuladores locais
│   ├── auth-guard.js          # Sessão, perfil, guarda de rotas e avisos não bloqueantes
│   ├── catalog-standards.js   # Normalizadores eletrônicos (1k5, códigos EIA 104K/2A104J), gavetas e tipos preset
│   ├── data.js                # Única camada de dados e transações do Firestore
│   ├── nav.js                 # Casca responsiva (offcanvas-md), tema e modal Meus Empréstimos
│   ├── utils.js               # Escape HTML, datas, toasts e reexportação de constantes de domínio
│   └── <página>.js            # Comportamento específico de cada tela
├── css/styles.css             # Estilos globais, badges de gaveta/armário, temas claro/escuro e mobile
├── api/firebase-config.js     # Endpoint Vercel de configuração pública
├── tests/                     # Verificação estática, testes unitários, testes de firestore.rules e script de limpeza CLI
├── firestore.rules            # Autorização definitiva, RBAC e validação de esquema no banco
├── firestore.indexes.json     # Índices compostos requeridos pelas queries
├── firebase.json              # Configuração de Hosting, regras/índices e portas dos emuladores
└── vercel.json                # URLs limpas e cabeçalhos HTTP de segurança (incluindo CSP)
```

## Domínio e coleções Firestore

| Coleção | Função e campos-chave |
| --- | --- |
| `users` | Perfil: `name`, `email`, `role`, `active`, `createdAt`; ID é o UID do Auth. |
| `cabinets` | Móveis físicos configuráveis (`GAVETEIRO` ou `ARMARIO`): `name`, `kind`, `slotPrefix` (`GAVETA`/`PRATELEIRA`/`DIVISORIA`), `startNumber`, `totalSlots` (1..300), `columns`, `isDefaultDrawerUnit`, `description` e `sortOrder`. |
| `componentTypes` | Tipos configuráveis e presets (`presetKey`): `name`, `description`, `icon`, `attributes[]` (com opções e flag `sticky`). |
| `components` | Inventário padronizado: `componentTypeId`, `componentTypeName`, `name` (especificação gerada automaticamente), `markingCode`, `searchTokens`, `cabinet`, `drawers[]`, `primaryDrawer`, `location`, `internalCode`, `manufacturer`, `quantity`, `minQuantity` e `critical`. |
| `stockMovements` | Auditoria imutável de entradas/saídas: componente (`componentId`, `componentTypeName`, `componentName`, `componentLocation`), `type`, `reason`, `quantity`, `userId`, `userName` e `occurredAt`. |
| `tools` | Ferramentas: `name`, `category`, `cabinet`, `shelfOrDrawer`, `location`, `patrimonio`, `condition`, `status` e `currentLoan`. |
| `toolLoans` | Histórico de empréstimos de ferramentas (inclui `returnedAt`, `returnedByUid`, `returnedByName`). |
| `microcontrollers` | Placas: família, conectividade, `condition`, `status` e `currentLoan`. |
| `microcontrollerLoans` | Histórico de empréstimos de microcontroladores (inclui `returnedAt`, `returnedByUid`, `returnedByName`). |
| `kits` | Kits de aulas práticas: `name`, `description`, `targetClass`, `items[]`, `createdBy`. |
| `kitLoans` | Empréstimos de kits (sem `userEmail` por privacidade): `kitId`, `kitName`, `userId`, `userName`, `items[]`, `status` (`ATIVO`/`DEVOLVIDO`), `borrowedAt`, `expectedReturnAt`, `returnedAt`, `returnedByUid`, `returnedByName`, `returnedItems[]`, `hasLoss`, `totalLostCount`, `returnNotes`. |

Estados operacionais de item emprestável (`tools` e `microcontrollers`): `DISPONIVEL`, `EMPRESTADA`, `MANUTENCAO`, `INDISPONIVEL`. Um componente é crítico quando `quantity <= minQuantity`.

## Fluxos importantes

### Padronização Eletrônica, Gavetas Numeradas e Modo Inventário Contínuo

- `seedStandardComponentTypes()` em `js/data.js` (acionado em `admin-types.html` por `ADMIN`) semeia de forma idempotente as 10 categorias padronizadas do laboratório (`Resistor`, `Capacitor`, `Potenciômetro / Trimpot`, `Circuito Integrado`, `Transistor / Tiristor`, `Regulador de Tensão`, `Diodo / Retificador`, `LED / Display`, `Sensor / Módulo / Atuador` e `Chave / Conector / Passivo Diverso`).
- `buildComponentStandardization()` em `js/catalog-standards.js` gera automaticamente a especificação (`name`, ex.: `Eletrolítico · 100 µF · 25V`, `1,5 kΩ · 1/4W · 5%`, `LM358N · AmpOp / Comparador · DIP-8`), decodifica notações de engenharia (`1k5`, `4R7`) e códigos comerciais/EIA de capacitores (`104K`, `2A104J`, `473K250V`, `µ22K63`), normaliza Part Numbers de CIs e gera `searchTokens` equivalentes.
- A localização física de componentes combina `cabinet` (opcional) + `drawers[]` (uma ou múltiplas gavetas numeradas, ex.: `["20", "30"]` -> `Gavetas 20, 30`), com filtro e ordenação numérica por gaveta (`primaryDrawer`) e destaque visual no modal de baixa rápida em `components.html`, nos Kits, na Busca Global e no Histórico.
- `cabinets.html` (`js/cabinets.js` + `buildCabinetInventoryMap()` em `js/catalog-standards.js`) apresenta a estante interativa de **Armários e Gaveteiros** do laboratório: funciona imediatamente por autodescoberta (incluindo o **Gaveteiro Principal** numerado de `1` a `72` e armários usados em `components` e `tools`) e permite que `DOCENTE`/`ADMIN` cadastrem ou personalizem móveis na coleção `cabinets` (com trava contra exclusão de móveis ocupados). Ao abrir um móvel, exibe toda a sequência numerada (posições ocupadas, críticas e livres) e, ao clicar em um número, abre o painel lateral com os componentes (baixa/reposição rápida) e equipamentos (empréstimo/devolução), além de atalhos diretos para cadastrar novo componente ou ferramenta já naquele espaço.
- `component-form.html` e `tools.html` oferecem modo de cadastro contínuo (**Salvar e cadastrar próximo/próxima**), preservando tipo/categoria, atributos fixos (`sticky`) e gaveta/armário atual, com verificação anti-duplicidade, atalho `+1 Gaveta` e pré-preenchimento via querystring (`?cabinet=...&drawer=...` e `?new=1&cabinet=...&shelf=...`).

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
| `DOCENTE` | Autonomia de bancada: criar, editar, mudar status operacional e excluir componentes, ferramentas, placas, kits e armários (`cabinets`); movimentar estoque; retirar e devolver empréstimos/kits próprios ou de alunos. |
| `ALUNO` | Retirar e devolver seus próprios empréstimos/kits (100% ou com baixa/avaria) e registrar movimentações manuais avulsas de estoque (`ENTRADA`/`SAIDA`). Visualiza armários e componentes em modo leitura; não cria, edita nem exclui itens do catálogo, armários ou kits. |
| `VISITANTE` | Somente consulta do catálogo (`cabinets`, `componentTypes`, `components` em modo leitura, `tools`, `microcontrollers`, `kits`). Sem acesso a `stockMovements` ou históricos/identidades de empréstimos de terceiros. |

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
# Verificação estática de sintaxe ES Modules, JSON, HTML, centralização em js/data.js + testes unitários de padronização
npm.cmd --prefix tests run check

# Testes automatizados completos (unitários + firestore.rules nos 4 perfis via Firestore Emulator)
Set-Location tests; npm.cmd test

# Utilitário CLI de limpeza seletiva de fim de ciclo (padrão em modo simulação/dry-run; preserva users, cabinets e microcontrollers)
node tests/cleanup-cycle.mjs --project <PROJECT_ID>
```

Para publicar regras e índices no Firebase de produção (**somente após autorização explícita do usuário**):

```powershell
npx firebase-tools deploy --only firestore:rules,firestore:indexes --non-interactive
```
