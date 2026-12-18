# Contrato de API REST — Codex

Este documento define o contrato completo e autossuficiente da API REST do Codex (.NET 10 Minimal APIs). Define rotas, modelos de domínio, autenticação, formatos de entrada/saída, tratamento de erros e regras de negócio.

---

## 1. Convenções Globais

### 1.1 Comunicação e Portas
* **Host Padrão:** `http://localhost:5282` (HTTP) ou `https://localhost:7091` (HTTPS) em desenvolvimento; `:8080` interno em container.
* **Cliente:** Chamado pelo servidor Next.js (Server Components e Server Actions) e por serviços internos autorizados. O navegador cliente nunca faz requisições REST diretas à API.

### 1.2 Cabeçalhos de Segurança e Identificação
| Cabeçalho | Formato | Descrição |
|---|---|---|
| `x-service-token` | String | Token compartilhado entre serviços. Validação estrita (*fail-closed*): ausência resulta em `500 SERVICE_TOKEN_NOT_CONFIGURED`, token incorreto em `401 INVALID_SERVICE_TOKEN`. Rota `/health` é a única isenta. |
| `Authorization` | `Bearer <token>` | Token de sessão opaco gerado via ASP.NET Data Protection. Abrange tanto usuários logados quanto participantes convidados. |

### 1.3 Sessão Dual
O token de sessão decodifica para duas identidades coexistentes:
* **Usuário Autenticado:** Possui `userId`, criado via cadastro, login ou OAuth.
* **Participante Convidado:** Possui `participantId` e `roomCode`, criado ao entrar em uma sala sem conta cadastrada.
* **Usuário em Sala:** Quando um usuário autenticado entra em uma sala, o token armazena `userId`, `participantId` e `roomCode` simultaneamente.

### 1.4 Serialização JSON
* Propriedades em `camelCase`.
* Datas em formato ISO 8601 UTC terminadas em `Z` (ex: `2026-09-25T20:30:00Z`).
* Enums serializados como string. Exceção de nomenclatura: `MatchMode` usa kebab-case (`live`, `self-paced`).
* Valores nulos omitidos quando indicado (`WhenWritingNull`).

### 1.5 Padrão de Erro
Todas as respostas de erro seguem o formato padronizado com código estável:
```json
{
  "code": "ROOM_LOCKED",
  "message": "O apresentador travou a entrada."
}
```

#### Tabela de Códigos de Erro
| HTTP | Código | Descrição / Contexto |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Carga de requisição inválida, campos ausentes ou fora das regras |
| 400 | `OAUTH_STATE_INVALID` | Estado OAuth expirado, adulterado ou de outro provedor |
| 400 | `VERIFICATION_TOKEN_INVALID` | Link de confirmação de e-mail inválido ou já utilizado |
| 401 | `INVALID_CREDENTIALS` | E-mail ou senha incorretos |
| 401 | `INVALID_SERVICE_TOKEN` | Cabeçalho `x-service-token` inválido |
| 403 | `ACCOUNT_REQUIRED` | Ação restrita a contas cadastradas (sala exige conta ou criação de sala) |
| 403 | `EMAIL_NOT_VERIFIED` | Tentativa de login com e-mail ainda não confirmado |
| 403 | `NOT_ROOM_LEADER` | Rota de gestão da sala chamada por quem não é o líder |
| 410 | `VERIFICATION_TOKEN_EXPIRED` | Link de confirmação de e-mail expirado |
| 404 | `ROOM_NOT_FOUND` | Código de sala inexistente, expirado ou inválido |
| 404 | `USER_NOT_FOUND` | Perfil de usuário não localizado |
| 404 | `PHASE_SET_NOT_FOUND` | Conjunto de fases inexistente ou pertencente a outro autor |
| 404 | `PHASE_NOT_FOUND` | Desafio inexistente na fila ou no catálogo da comunidade |
| 404 | `MATCH_NOT_FOUND` | Partida não localizada ou chamada indevida por participante |
| 404 | `PARTICIPANT_NOT_FOUND`| Participante não encontrado na sala |
| 409 | `EMAIL_ALREADY_USED` / `EMAIL_TAKEN` | E-mail já utilizado por outra conta |
| 409 | `USERNAME_TAKEN` | Apelido já em uso por outro participante aprovado/pendente na sala |
| 409 | `ROOM_FULL` | Capacidade máxima da sala atingida |
| 409 | `ROOM_LOCKED` | Sala bloqueada para novas entradas |
| 409 | `MATCH_ALREADY_STARTED` | Ação incompatível com partida em andamento (ex: alterar fila) |
| 409 | `TOO_MANY_SETS` | Fila da sala atingiu o limite de 8 conjuntos |
| 409 | `QUEUE_MISMATCH` | IDs divergentes na reordenação da fila |
| 409 | `EMPTY_QUEUE` | Tentativa de iniciar partida sem fases na fila |
| 409 | `NO_PLAYERS` | Tentativa de iniciar partida sem participantes aprovados |
| 409 | `INCOMPLETE_PHASE` | Fase na fila com dados incompletos ou sem gabarito |
| 409 | `MODE_NOT_AVAILABLE` | Modo de partida não suportado (ex: `self-paced`) |
| 409 | `PHASE_ALREADY_SUBMITTED` | Participante já enviou resposta para a fase atual |
| 409 | `PHASE_CLOSED` | Resposta enviada após encerramento do tempo da fase |
| 409 | `PHASE_STILL_OPEN` | Comparação solicitada antes do encerramento da fase |
| 409 | `INVALID_DIRECTION` | Direção inválida de avanço (ex: voltar fase no modo live) |
| 409 | `OAUTH_EMAIL_NOT_VERIFIED` | Provedor OAuth não forneceu e-mail verificado |
| 429 | `RATE_LIMITED` | Limite de requisições excedido |
| 429 | `AI_QUOTA_EXCEEDED` | Cota mensal de créditos de IA ou limite diário de sugestões atingido (inclui `usage` no corpo) |
| 429 / 503 | `AI_BUSY` | Já há uma geração em andamento para a conta ou a fila do provedor de IA está ocupada |
| 404 | `AI_GENERATION_NOT_FOUND` | Registro de geração de IA não encontrado ou de outro usuário |
| 500 | `SERVICE_TOKEN_NOT_CONFIGURED` | API sem token de serviço configurado |
| 501 | `OAUTH_PROVIDER_NOT_CONFIGURED`| Credenciais do provedor OAuth não configuradas |
| 501 | `AI_NOT_CONFIGURED` | Nenhum provedor de IA configurado para o plano do usuário |
| 502 | `OAUTH_EXCHANGE_FAILED` | Falha de comunicação com o provedor OAuth externo |
| 502 | `AI_INVALID_OUTPUT` | O modelo de IA retornou uma resposta inválida mesmo após nova tentativa |
| 503 | `AI_PROVIDER_UNAVAILABLE` | Provedor de IA fora do ar ou tempo limite esgotado |

---

## 2. Tipos de Desafio e Projeções de Conteúdo

O sistema trabalha com 4 tipos (`kind`) de desafios gamificados. Cada um possui duas formas: **Autoria (`DraftPhase`)**, com gabaritos completos para edição pelo autor, e **Partida (`Phase`)**, projetada para os jogadores.

### 2.1 Quiz (`quiz`)
* **Autoria (`DraftPhase`):**
  * `question`: string.
  * `options`: string[] (mínimo 2, máximo 6).
  * `correctIndexes`: number[] (índices 0-based; não vazio; nunca todas as alternativas).
* **Partida (`Phase`):**
  * `question`: string.
  * `options`: `[{ "id": "o1", "label": "Texto" }, { "id": "o2", "label": "Texto" }]`.
  * `correctOptionId`: string ou null (omitido enquanto a fase estiver aberta).
* **Resposta do Aluno:**
  * `{ "kind": "quiz", "optionId": "o1" }`.

### 2.2 Completar Frase (`fill`)
* **Autoria (`DraftPhase`):**
  * `question`: string contendo marcadores de lacuna no padrão `___` ou `PALAVRA`.
  * `words`: string[] (banco de palavras, incluindo distratores).
  * `blanks`: (string | null)[] (palavras corretas posicionais para cada lacuna; tamanho idêntico à contagem de lacunas).
* **Partida (`Phase`):**
  * `segments`: `[{ "type": "text", "value": "Texto " }, { "type": "blank", "index": 0 }]`.
  * `words`: string[] (banco completo de alternativas).
* **Resposta do Aluno:**
  * `{ "kind": "fill", "blanks": ["palavra1", "palavra2"] }`.

### 2.3 Resposta Dissertativa (`text`)
* **Autoria (`DraftPhase`):**
  * `question`: string.
  * `expectedAnswer`: string (gabarito de referência para correção).
* **Partida (`Phase`):**
  * `question`: string.
  * `placeholder`: string opcional.
* **Resposta do Aluno:**
  * `{ "kind": "text", "value": "Texto digitado" }`.

### 2.4 Desafio de Código (`code`)
* **Autoria (`DraftPhase`):**
  * `question`: string (enunciado).
  * `starterCode`: string (esqueleto inicial de código).
  * `testCases`: string (casos no formato `"Entrada: 10\nSaída: 0"`).
* **Partida (`Phase`):**
  * `statement`: string (enunciado com suporte a código inline em crases).
  * `examples`: `[{ "input": "...", "output": "..." }]` (derivados dos primeiros casos).
  * `fileName`: string (ex: `solucao.js`).
  * `languages`: `[{ "id": "js", "label": "JavaScript", "enabled": true, "starterCode": "..." }]`.
* **Resposta do Aluno:**
  * `{ "kind": "code", "languageId": "js", "source": "function..." }`.

---

## 3. Especificação de Rotas

### 3.1 Autenticação e Sessão

#### `GET /session`
Retorna os dados da sessão corrente a partir do cookie/token.
* **Autenticação:** Opcional (não falha se anônimo).
* **Resposta `200`:**
```json
{
  "user": {
    "id": "01a069ee-9029-76e7-b874-9508fa1a2f13",
    "name": "Professora Marina",
    "email": "marina@codex.app",
    "avatarIndex": 1,
    "plan": "free",
    "audience": "teacher"
  },
  "participantId": null,
  "roomCode": null
}
```
*Caso anônimo:* `user`, `participantId` e `roomCode` retornam `null`.

#### `POST /auth/signup`
Cria nova conta pendente de validação com e-mail (normalizado para caixa baixa) e senha, e envia e-mail de confirmação.
* **Política de senha (apenas cadastro):** 12 a 32 caracteres, contendo ao menos uma letra minúscula e uma letra maiúscula. O `POST /auth/login` não aplica essa política para não bloquear contas legadas.
* **Corpo:**
```json
{
  "name": "Marina Duarte",
  "email": "marina@codex.app",
  "password": "senhaForte123!",
  "redirectTo": "/perfil"
}
```
* **Resposta `200`:** `{ "requiresEmailVerification": true, "email": "marina@codex.app" }`
* **Erros:** `409 EMAIL_ALREADY_USED`, `400 VALIDATION_ERROR`.

#### `POST /auth/email-verification/inspect`
Consulta o estado de um link de confirmação sem consumi-lo.
* **Corpo:** `{ "token": "..." }`
* **Resposta `200`:** `{ "status": "valid" | "expired" | "already_accepted" | "already_rejected" | "invalid", "purpose": "signup" | "email_change" | null, "email": "...", "userName": "...", "expiresAt": "..." }`

#### `POST /auth/email-verification/accept`
Valida o e-mail (no cadastro ou na troca de e-mail) e emite uma sessão autenticada.
* **Corpo:** `{ "token": "..." }`
* **Resposta `200`:** `{ "purpose": "signup" | "email_change", "token": "...", "expiresIn": 43200, "user": { ... }, "redirectTo": "/perfil" }`
* **Erros:** `400 VERIFICATION_TOKEN_INVALID`, `410 VERIFICATION_TOKEN_EXPIRED`, `409 EMAIL_TAKEN`.

#### `POST /auth/email-verification/reject`
Recusa a validação. No cadastro, remove a conta não verificada; na troca de e-mail, cancela a solicitação preservando o e-mail atual.
* **Corpo:** `{ "token": "..." }`
* **Resposta `200`:** `{ "purpose": "signup" | "email_change", "message": "..." }`
* **Erros:** `400 VERIFICATION_TOKEN_INVALID`, `410 VERIFICATION_TOKEN_EXPIRED`.

#### `POST /auth/email-verification/resend`
Reenvia o e-mail de confirmação para um cadastro ainda não validado (com cooldown de 60s).
* **Corpo:** `{ "email": "marina@codex.app" }`
* **Resposta `200`:** `{ "message": "..." }`
* **Erros:** `400 VALIDATION_ERROR`, `429 RATE_LIMITED`.

#### `POST /auth/login`
Autentica usuário com e-mail (normalizado para caixa baixa) e senha.
* **Corpo:**
```json
{
  "email": "marina@codex.app",
  "password": "senhaForte123!",
  "rememberMe": true
}
```
* **Resposta `200`:** `{ "token": "...", "expiresIn": 2592000, "user": { ... } }`
* `expiresIn`: 30 dias (2592000s) com `rememberMe: true`; 12 horas (43200s) com `false`.
* **Erros:** `401 INVALID_CREDENTIALS`, `403 EMAIL_NOT_VERIFIED`.

#### `POST /auth/oauth/{provider}/authorize`
Gera URL de autorização para provedor externo (`google`, `microsoft`, `github`).
* **Corpo:** `{ "redirectTo": "/perfil" }`
* **Resposta `200`:** `{ "authorizeUrl": "https://...", "state": "..." }`
* **Erros:** `501 OAUTH_PROVIDER_NOT_CONFIGURED`.

#### `POST /auth/oauth/{provider}/callback`
Conclui o fluxo OAuth via servidor.
* **Corpo:** `{ "code": "...", "state": "..." }`
* **Resposta `200`:** `{ "token": "...", "expiresIn": 43200, "user": { ... }, "redirectTo": "/perfil" }`
* **Erros:** `400 OAUTH_STATE_INVALID`, `409 OAUTH_EMAIL_NOT_VERIFIED`, `502 OAUTH_EXCHANGE_FAILED`.

#### `POST /auth/logout`
Encerra a sessão no cliente.
* **Resposta:** `204 No Content`.

#### `PATCH /users/me`
Atualiza dados cadastrais do usuário autenticado. Alterações de `email` são normalizadas para caixa baixa e exigem confirmação via link enviado ao novo endereço (o e-mail atual é mantido até o aceite, e o novo aparece em `pendingEmail`).
* **Corpo:**
```json
{
  "name": "Marina D.",
  "email": "novo@codex.app",
  "avatarIndex": 3
}
```
* **Resposta `200`:** Objeto `User` atualizado (com `pendingEmail` quando houver troca pendente).
* **Erros:** `401`, `409 EMAIL_TAKEN`, `400 VALIDATION_ERROR`.

#### `GET /users/{userId}/profile`
Obtém perfil público ou próprio (`userId = "me"`).
* **Resposta `200`:**
```json
{
  "user": { "id": "...", "name": "Marina", "email": "...", "avatarIndex": 1, "plan": "free", "audience": "teacher" },
  "sets": [
    { "id": "...", "title": "Frações", "phaseCount": 8, "source": "owned", "updatedLabel": "editado há 2 dias", "authorName": null }
  ],
  "matches": [
    {
      "id": "...",
      "setTitle": "Frações",
      "mode": "live",
      "playedAtLabel": "25 set 2026 · 14:00",
      "participantCount": 20,
      "avgScore": 140,
      "maxScore": 200,
      "accuracyRate": 70,
      "durationLabel": "15 min",
      "phaseAccuracy": [80, 60, 70]
    }
  ]
}
```

---

### 3.2 Entrada em Sala e Participação

#### `GET /rooms/{code}/availability`
Verifica se o código de 6 dígitos é válido e pode aceitar novos participantes.
* **Resposta `200`:** `{ "code": "969180", "capacity": 20, "requireAccount": false }`
* **Erros:** `404 ROOM_NOT_FOUND`, `423 ROOM_LOCKED`, `403 ACCOUNT_REQUIRED`, `409 ROOM_FULL`.

#### `POST /rooms/{code}/participants`
Cadastra entrada de participante na sala (anônimo ou logado).
* **Corpo:** `{ "displayName": "Carlos", "avatarIndex": 2 }`
* **Resposta `201`:**
```json
{
  "participant": {
    "id": "01a06cc4-a5bc-74a1-8a5d-3a443f5f3e59",
    "roomId": "01a06cc4-7b7f-7025-ba5d-98a2c92dfbb6",
    "displayName": "Carlos",
    "avatarIndex": 2,
    "loggedIn": false,
    "userId": null,
    "status": "pending",
    "joinedAt": "2026-09-25T20:00:00Z"
  },
  "token": "...",
  "expiresIn": 14400
}
```
* **Erros:** Mesmos de `availability` + `409 USERNAME_TAKEN`.

#### `POST /rooms/{code}/participants/me/return`
Chamado pelo participante ao clicar em "Continuar jogando" na tela de pódio para sair dos resultados e retornar ao lobby.
* **Resposta:** `204 No Content`.

---

### 3.3 Gestão de Salas e Lobby

#### `POST /rooms`
Cria uma nova sala. Requer usuário logado como líder.
* **Corpo:** `{ "setId": "01a069f5-8351-7c3f-aa88-50364832e5c1" }` (`setId` opcional).
* **Resposta `201`:** Objeto `Room` com código de 6 dígitos gerado.
* **Erros:** `403 ACCOUNT_REQUIRED`.

#### `GET /rooms/active`
Lista até 10 salas ativas associadas à sessão corrente (como líder ou participante).
* **Resposta `200`:**
```json
[
  {
    "code": "969180",
    "status": "lobby",
    "matchMode": null,
    "role": "leader",
    "leaderName": "Marina",
    "setTitle": "Frações",
    "phaseCount": 5,
    "currentPhase": null,
    "participantCount": 4,
    "createdAtLabel": "há 10 min"
  }
]
```

#### `GET /rooms/{code}`
Dados detalhados da sala.
* **Resposta `200`:** `{ "id": "...", "code": "969180", "status": "lobby", "capacity": 20, "locked": false, "requireAccount": false, "leader": { "id": "...", "name": "..." }, "createdAt": "..." }`

#### `GET /rooms/{code}/participants?status=approved|pending`
Lista participantes da sala. Filtro `pending` restrito ao líder.
* **Resposta `200`:** Array de `Participant`.
* **Erros:** `403 NOT_ROOM_LEADER` se participante não líder requisitar `pending`.

#### `PATCH /rooms/{code}`
Atualiza configurações da sala (apenas líder).
* **Corpo:** `{ "locked": true, "requireAccount": false, "capacity": 30 }`
* **Resposta `200`:** Objeto `Room` atualizado.

#### `DELETE /rooms/{code}`
Encerra a sala e desconecta os participantes (apenas líder).
* **Resposta:** `204 No Content`.

#### Gestão de Participantes pelo Líder
* `POST /rooms/{code}/participants/{id}/approve` -> `204 No Content`.
* `POST /rooms/{code}/participants/{id}/reject` -> `204 No Content` (libera o apelido de volta à sala).
* `DELETE /rooms/{code}/participants/{id}` -> `204 No Content` (remove da sala).

---

### 3.4 Conjuntos de Fases, Comunidade e Autoria

#### `GET /phase-sets?scope=owned|community&q={termo}`
Busca conjuntos para o seletor de sala. Retorna resumos (`PhaseSetSummary[]`) com contagem de fases e títulos, lendo `private_phase_sets` no MongoDB (`scope=owned`) ou `community_phase_sets` no PostgreSQL (`scope=community`).

#### `GET /phase-sets/owned`
Retorna os conjuntos privados do usuário e os metadados do workspace (disciplinas, pastas e capa) para a aba "Meus conjuntos" da tela `/conjuntos` em uma leitura exclusiva no MongoDB (`user_workspaces` e `private_phase_sets` com projeção `{ phases: 0 }`).
* **Resposta `200`:**
```json
{
  "sets": [
    {
      "id": "01a069f5-8351-7c3f-aa88-50364832e5c1",
      "title": "Frações & Funções Básicas",
      "phaseCount": 8,
      "source": "owned",
      "updatedLabel": "editado há 2 dias",
      "authorName": null,
      "phaseKindCounts": { "quiz": 5, "fill": 3 },
      "accuracyRate": 78,
      "durationLabel": "32 min",
      "subject": "Matemática",
      "folder": "Matemática 2º ano",
      "useCount": 12,
      "coverUrl": null
    }
  ],
  "subjects": ["Matemática", "Programação"],
  "folders": ["Matemática 2º ano", "Provas"],
  "coverUrl": null
}
```

#### `GET /phase-sets/community?q={termo}&subject={disciplina}&kind={tipo}&sort=recent|popular`
Busca conjuntos publicados na comunidade para a aba "Comunidade" da tela `/conjuntos`. Retorna a versão mais recente ativa de cada conjunto publicado (inclusive do próprio usuário), lendo exclusivamente da tabela `community_phase_sets` no PostgreSQL (sem JOIN na tabela N:N).
* **Resposta `200`:**
```json
{
  "sets": [
    {
      "id": "01a069f5-8351-7c3f-aa88-50364832e5c2",
      "title": "Introdução a Algoritmos",
      "phaseCount": 6,
      "source": "community",
      "updatedLabel": null,
      "authorName": "Prof. Carlos",
      "phaseKindCounts": { "code": 4, "quiz": 2 },
      "accuracyRate": 85,
      "durationLabel": "25 min",
      "subject": "Programação",
      "folder": null,
      "useCount": 45,
      "coverUrl": null,
      "version": 1
    }
  ]
}
```

#### `GET /phase-sets/{setId}/draft`
Retorna o conjunto privado na íntegra no formato do editor (com gabaritos e alternativas completas a partir de `private_phase_sets`). Restrito ao autor.

#### `POST /phase-sets` e `PUT /phase-sets/{setId}/draft`
Criação e substituição completa do rascunho de um conjunto privado no MongoDB (`private_phase_sets`), recalculando automaticamente o subdocumento `summary`.
* **Corpo:**
```json
{
  "title": "Conjunto de Matemática",
  "subject": "Matemática",
  "folder": "Matemática 2º ano",
  "coverUrl": null,
  "phases": [
    {
      "id": "draft_1",
      "originCommunityPhaseId": null,
      "kind": "quiz",
      "name": "Soma Básica",
      "basePoints": 100,
      "pointsMultiplier": 1.0,
      "timeSeconds": 30,
      "fromAI": false,
      "question": "Quanto é 2 + 2?",
      "options": ["4", "3", "5"],
      "correctIndexes": [0]
    }
  ]
}
```
* **Metadados opcionais de organização:** `subject` (até 64 caracteres, padrão `"Geral"`), `folder` (opcional, até 64 caracteres) e `coverUrl` (opcional).
* **Linhagem por fase:** `originCommunityPhaseId` (opcional) preserva a referência de origem quando o autor adiciona um desafio da comunidade no editor; toda fase no rascunho privado é gravada como cópia isolada e embutida com seu `contentHash`.
* **Validações:** Título até 160 caracteres, máximo 50 fases por conjunto. Limites de texto: enunciado até 4000 caracteres, código base até 8000 caracteres.

#### `PATCH /phase-sets/{setId}`
Atualiza metadados do conjunto privado (título, disciplina, pasta ou capa): `{ "title": "Novo Título", "subject": "Matemática", "folder": "Provas", "coverUrl": null }`.

#### `DELETE /phase-sets/{setId}`
Exclui o conjunto privado de `private_phase_sets`. Não afeta partidas passadas nem versões já publicadas na comunidade.

#### `POST /phase-sets/{setId}/publish`
Publica uma versão imutável do conjunto privado na comunidade.
* **Comportamento:**
  * Para cada fase do conjunto privado: se possuir `originCommunityPhaseId` e seu `contentHash` canônico for idêntico ao da fase original em `community_phases`, reutiliza o UUID existente; caso contrário (fase inédita ou cópia modificada), insere um novo registro imutável em `community_phases` (PostgreSQL).
  * Na mesma transação ACID do PostgreSQL, grava o conjunto público imutável em `community_phase_sets` (com contadores pré-calculados) e os vínculos ordenados em `community_phase_set_phases`, incrementando `publishedVersion` de forma estritamente monotônica no rascunho privado.
* **Resposta `201`:** Resumo do conjunto publicado (`PhaseSetLibraryEntry` com `source: "community"` e `version`).
* **Erros:** `403 ACCOUNT_REQUIRED`, `404 PHASE_SET_NOT_FOUND`, `409 INCOMPLETE_PHASE` (se o conjunto não tiver fases válidas).

#### `DELETE /phase-sets/{setId}/publish?scope=latest|all`
Remove da comunidade a última versão enviada (`scope=latest`, padrão) ou todas as versões publicadas (`scope=all`) de um conjunto de autoria do usuário. Aceita tanto o `setId` privado quanto o `setId` público.
* **Comportamento:**
  * Marca o(s) registro(s) alvo em `community_phase_sets` com `Status = Delisted`.
  * Marca como `Delisted` em `community_phases` (na mesma transação ACID) as fases do próprio autor que não sejam mais referenciadas por nenhum conjunto `Published`.
  * Atualiza `publishedSetId` e `publishedVersion` no rascunho privado (`private_phase_sets`) para apontar para a versão `Published` anterior restante (ou `null`).
  * Usuários que já importaram alguma versão possuem cópias isoladas em `private_phase_sets` e não são afetados.
* **Resposta `200`:** `{ "removedCount": 1, "activePublishedSetId": "...", "activePublishedVersion": 1, "remainingPublishedVersionsCount": 1 }`.
* **Erros:** `400 VALIDATION_ERROR`, `403 ACCOUNT_REQUIRED`, `404 PHASE_SET_NOT_FOUND`.

#### `POST /phase-sets/{setId}/copy`
Cria uma cópia privada editável (`private_phase_sets` no MongoDB) para o usuário autenticado a partir de um conjunto da comunidade (`community_phase_sets` + `community_phase_set_phases` + `community_phases` no PostgreSQL).
* **Comportamento:** Carrega o conjunto e suas fases ordenadas em uma única consulta no PostgreSQL, embute a cópia completa de cada fase no novo documento privado preservando `originCommunityPhaseId` e `contentHash`, e devolve o rascunho criado.
* **Resposta `201`:** `PhaseSetDraftResponse` do novo conjunto privado.
* **Erros:** `403 ACCOUNT_REQUIRED`, `404 PHASE_SET_NOT_FOUND`.

#### `GET /community/phases?q={termo}&subject={disciplina}&kind={tipo}&sort=popular|recent&limit=30&cursor={offset}`
Busca paginada de desafios avulsos no catálogo imutável `community_phases` (PostgreSQL), utilizando índices compostos e *Full-Text Search* (`GIN` em português).
* **Resposta `200`:** Lista paginada com resumos dos desafios (`id`, `name`, `questionPreview`, `kind`, `subject`, `difficulty`, `authorId`, `authorName`, `basePoints`, `pointsMultiplier`, `timeSeconds`, `useCount`, `accuracyRate`, `publishedAt`).

#### `GET /community/phases/{phaseId}`
Retorna o detalhe completo de um desafio da comunidade no formato `DraftPhase` (incluindo `originCommunityPhaseId = phaseId`) para importação e cópia isolada no editor de conjuntos.
* **Erros:** `404 PHASE_NOT_FOUND`.

#### `POST /community/phases`
Publica um desafio avulso diretamente no catálogo imutável `community_phases` (PostgreSQL).
* **Corpo:** `DraftPhase` + `{ "subject": "Matemática", "difficulty": "medium", "originPhaseId": null }`.
* **Resposta `201`:** Resumo e `id` do desafio publicado na comunidade.
* **Erros:** `403 ACCOUNT_REQUIRED`, `400 VALIDATION_ERROR`.

#### 3.4.1 Geração Assistida por IA (`/ai`)

Todas as rotas exigem sessão de usuário autenticado (`403 ACCOUNT_REQUIRED`). As fases geradas retornam com `fromAI: true` e **não** são gravadas em `phases` até que o autor revise e salve o conjunto.

* `GET /ai/usage` -> `200 OK`: Retorna `{ "plan", "creditsUsed", "creditsLimit", "suggestionsUsedToday", "suggestionsDailyLimit", "resetsAt", "enabled" }`.
* `POST /ai/phases/generate` -> `200 OK`:
  * **Corpo:** `{ "kind": "quiz|fill|text|code", "topic": "...", "difficulty": "easy|medium|hard", "notes": "..." }`.
  * **Resposta:** `{ "generationId": "uuid", "phase": DraftPhase, "usage": AiUsage }`. Custo padrão: `1` crédito.
* `POST /ai/phases/variations` -> `200 OK`:
  * **Corpo:** `{ "source": DraftPhase, "options": { "count": 1..5, "aspects": ["wording", "values", "context", "distractors"], "difficulty": "same|easier|harder", "keepSettings": true, "notes": "..." } }`.
  * **Resposta:** `{ "generationId": "uuid", "phases": DraftPhase[], "discarded": 0, "usage": AiUsage }`. Custo padrão: `1` crédito para `count <= 3`, `2` créditos para `count > 3`.
* `POST /ai/quiz/options/suggest` -> `200 OK`:
  * **Corpo:** `{ "question": "...", "options": ["..."], "correctIndexes": [0], "count": 1..6, "mode": "distractors|correct|any" }`.
  * **Resposta:** `{ "generationId": "uuid", "suggestions": [{ "label": "...", "isCorrect": false, "rationale": "..." }], "usage": AiUsage }`. Custo: `0` créditos (limitado por `suggestionsDailyLimit`).
* `POST /ai/generations/{generationId}/decision` -> `204 No Content`:
  * **Corpo:** `{ "decision": "accepted|partial|discarded", "acceptedCount": 1 }`. Registra a decisão do autor na revisão.
* `POST /matches/{matchId}/report/ai-review` -> `200 OK`:
  * Revisa pedagogicamente as fases de uma partida encerrada (apenas líder, máximo configurável de 60 fases). **Idempotente**: se a partida já tiver `aiReview` salvo, retorna a revisão existente sem nova chamada ao LLM nem cobrança de créditos.
* `GET /ai/metrics/users?from=...&to=...&limit=50&offset=0` -> `200 OK` *(administrativa, protegida por `x-service-token`)*:
  * Retorna o gasto total estimado em USD, tokens consumidos e ranking paginado de gasto por usuário no período (padrão: mês corrente).
* `GET /ai/metrics/users/{userId}?from=...&to=...` -> `200 OK` *(administrativa, protegida por `x-service-token`)*:
  * Retorna o detalhamento do gasto em USD e tokens de um usuário específico, quebrado por operação e provedor/modelo.
* **Erros de guardrails de IA:** `429 RATE_LIMITED` (rajada por usuário ou global), `429 AI_BUSY`, `429 AI_QUOTA_EXCEEDED`, `400 AI_PROMPT_REJECTED` (Prompt Injection), `400 AI_CONTENT_FLAGGED` (moderação de conteúdo sensível), `503 AI_BUDGET_EXCEEDED` (circuit breaker de orçamento global em USD).

#### 3.4.2 Pesquisa Provisória de Planos (`/billing`)

Rotas autenticadas (`403 ACCOUNT_REQUIRED` sem sessão) da seção provisória **Pagamentos e plano**, persistidas na coleção `plan_intents` do MongoDB.

* `GET /billing/plan-intent` -> `200 OK`: Retorna `{ "intent": PlanIntent | null }`.
* `PUT /billing/plan-intent` -> `200 OK`:
  * **Corpo:** `{ "selectedPlan": "free|intermediate|pro", "pricePerception": "expectedLower|fair|expectedHigher", "subscriptionIntent": "yes|maybe|no", "expectedPriceBrl": null, "comment": null }`.
  * **Resposta:** Objeto `PlanIntent` salvo, com `suggestedPriceBrl` definido autoritativamente no servidor (`0`, `11` ou `35`), `submissionCount`, `createdAt` e `updatedAt`.
  * **Erros:** `403 ACCOUNT_REQUIRED`, `400 VALIDATION_ERROR`.

---

### 3.5 Fila de Fases da Sala

A fila é uma cópia congelada das fases autoradas, executada durante a partida. Toda mutação devolve a fila completa recalculada: `{ "sets": [...], "phases": [...] }`.

* `GET /rooms/{code}/queue`: Consulta a fila completa (apenas líder).
* `POST /rooms/{code}/queue/sets`: Adiciona conjunto à fila (`{ "setId": "..." }`). Máximo de 8 conjuntos por sala (`409 TOO_MANY_SETS`).
* `DELETE /rooms/{code}/queue/sets/{setId}`: Remove conjunto e suas respectivas fases da fila.
* `PATCH /rooms/{code}/queue/sets/{setId}`: Altera em lote `{ "basePoints", "pointsMultiplier", "timeSeconds" }` para todas as fases do conjunto.
* `PATCH /rooms/{code}/queue/phases/{phaseId}`: Altera valores de uma fase específica da fila.
* `DELETE /rooms/{code}/queue/phases/{phaseId}`: Remove uma fase individual da fila.
* `PUT /rooms/{code}/queue/order`: Reordenação de fases via arrastar-e-soltar (`{ "phaseIds": [...] }`). Requer envio exato dos IDs atuais (`409 QUEUE_MISMATCH`).
* `GET /rooms/{code}/queue/phases/{phaseId}`: Detalhe com gabarito para modal do líder.

---

### 3.6 Execução da Partida

#### `POST /rooms/{code}/match`
Inicia uma partida na sala (apenas líder).
* **Corpo:** `{ "mode": "live" }` (`mode: "self-paced"` responde `409 MODE_NOT_AVAILABLE`).
* **Validações:** Fila não vazia (`409 EMPTY_QUEUE`), ao menos um aluno aprovado (`409 NO_PLAYERS`), fases com gabarito válido (`409 INCOMPLETE_PHASE`).
* **Resposta `201`:** Objeto `Match` em estado `running`.

#### `GET /matches/{id}/current-phase`
Retorna a fase atual em execução.
* **Regra de Ouro:** Para alunos com fase em andamento, `correctOptionId`, `correctWords` e `expectedAnswer` são sempre omitidos (`null`).
* **Resposta `200`:**
```json
{
  "phase": {
    "id": "01a06cc4-7b82-7cfb-b7b8-a7520c076f7b",
    "setId": "01a06a04-380f-737c-b7c7-9f5363bed6ef",
    "kind": "quiz",
    "name": "Pergunta fácil",
    "basePoints": 50,
    "pointsMultiplier": 1.0,
    "timeSeconds": 15,
    "question": "Quanto é 1 + 2?",
    "options": [{ "id": "o1", "label": "3" }, { "id": "o2", "label": "2" }]
  },
  "phaseNumber": 1,
  "totalPhases": 4,
  "secondsLeft": 12,
  "paused": false,
  "submittedCount": 3,
  "totalPlayers": 4,
  "mySubmission": null
}
```

#### `POST /matches/{matchId}/phases/{phaseId}/submissions`
Envio de resposta do participante.
* **Corpo:** `{ "answer": { "kind": "quiz", "optionId": "o1" } }`
* **Resposta `201`:**
```json
{
  "id": "sub_1",
  "phaseId": "...",
  "participantId": "...",
  "answer": { "kind": "quiz", "optionId": "o1" },
  "submittedAt": "2026-09-25T20:15:00Z",
  "elapsedSeconds": 4,
  "grading": "graded",
  "correct": true,
  "score": 45,
  "explanation": null
}
```
* **Correção:** `quiz` e `fill` retornam corrigidos imediatamente (`graded`). `text` e `code` retornam `pending` com `score: null`.
* **Erros:** `409 PHASE_ALREADY_SUBMITTED`, `409 PHASE_CLOSED`.

#### `POST /matches/{matchId}/phases/{phaseId}/ready`
Marca o participante como pronto para avançar para a próxima fase. Responde `204 No Content`.

#### `GET /matches/{matchId}/phases/{phaseId}/comparison`
Retorna dados de desempenho relativo da turma após o fechamento da fase.
* **Resposta `200`:**
```json
{
  "myScore": 45,
  "phaseScore": 45,
  "percentile": 85,
  "histogram": [
    { "score": 0, "isMe": false },
    { "score": 45, "isMe": true }
  ],
  "correctAnswerLabel": "3",
  "correct": true
}
```
* **Erros:** `409 PHASE_STILL_OPEN` (se requisitado antes da fase encerrar).

#### `GET /matches/{matchId}/podium`
Retorna o pódio final da partida com até 3 participantes ordenados por pontuação decrescente.
* **Critério de Desempate:** Maior pontuação total, menor tempo acumulado de resposta (`elapsedSeconds`), menor data de entrada (`joinedAt`).

#### `GET /matches/{matchId}/phases/{phaseId}/stats`
Estatísticas da fase para o painel do líder.
* **Resposta `200`:** Contagens agregadas (`submittedCount`, `accuracyRate`, `avgResponseSeconds`, `teamAvgScore`), distribuição de respostas por alternativa (`answerDistribution`), status de correção e lista de alunos.

#### Controles da Partida (Exclusivos do Líder)
| Rota | Efeito |
|---|---|
| `POST /matches/{id}/advance` | Avança para a próxima fase (`{ "direction": "next" }`). Responde `409 INVALID_DIRECTION` se após a última fase. |
| `POST /matches/{id}/pause` | Pausa ou retoma o cronômetro da fase atual (`{ "paused": true\|false }`). |
| `POST /matches/{id}/phases/{phaseId}/restart` | Reinicia a fase corrente, limpando suas submissões e restaurando o tempo original. |
| `POST /matches/{id}/finish` | Encerra a partida e calcula o pódio. Registra `ExpiresAt = FinishedAt + 24h` na sala. Retorna o pódio. |
| `POST /matches/{id}/return-to-lobby` | Devolve a sala ao estado `lobby`, destravando a fila para novas partidas. |
| `DELETE /matches/{id}/participants/{id}` | Expulsa o participante da partida e limpa seus registros. |

---

## 4. Regras de Cálculo e Negócio

### 4.1 Fórmula de Pontuação
O cálculo de pontos é determinístico e calculado integralmente no servidor:
$$\text{score} = \text{round}(\text{basePoints} \times \text{pointsMultiplier} \times \text{acerto} \times \text{bônusTempo})$$

* $\text{acerto}$: $1.0$ para resposta correta, $0.0$ para incorreta.
* $\text{bônusTempo}$:
$$\text{bônusTempo} = 0.5 + 0.5 \times \left(\frac{\text{segundosRestantes}}{\text{tempoTotalFase}}\right)$$
* $\text{segundosRestantes} = \text{endsAt} - \text{submittedAt}$. Pausas efetuadas pelo líder não penalizam o bônus de tempo dos participantes.
* Arredondamento: `MidpointRounding.AwayFromZero` em precisão decimal.

### 4.2 Encerramento Preguiçoso e Automático
1. **Fechamento de Fase por Tempo:** Não requer timers no servidor. O primeiro cliente cujo cronômetro zera dispara a verificação preguiçosa (`CurrentPhaseEndedAt`), publicando o encerramento da fase de forma idempotente.
2. **Fechamento por Submissões:** Ao atingir o envio de todos os participantes aprovados, a fase fecha imediatamente.
3. **Fim da Partida:** O fechamento da última fase da fila encerra a partida automaticamente, gerando o pódio.

---

## 5. Endpoints Internos e de Integração

Acessíveis exclusivamente por outros serviços (como o serviço de Realtime) com cabeçalho `x-service-token`:

* `POST /internal/realtime/resolve`: Recebe `{ "token": "..." }` ou `{ "ticket": "..." }`. Decifra o token Data Protection e devolve `{ "userId", "participantId", "isLeader", "participantStatus", "displayName", "avatarIndex", "roomCode" }`.
* `POST /realtime-ticket`: Emite token de uso único de 32 bytes randômicos com TTL de 30 segundos para handshake WebSocket.
* `POST /internal/phases/grade`: Submete resposta para cálculo de nota síncrono.
* `POST /internal/matches`: Commit consolidado de partida finalizada (gravação em documento). Idempotente.
