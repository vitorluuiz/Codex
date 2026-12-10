/**
 * Modelo de domínio do Codex.
 *
 * Este arquivo é o contrato: `contracts/api/api-rest-contract.md` e
 * `contracts/realtime/websocket-contract.md` descrevem exatamente estes formatos. Nada
 * aqui é dado de exemplo — são só os tipos que a API precisa devolver para a
 * interface conseguir se montar.
 */

/* -------------------------------------------------------------------------- */
/* Identidade                                                                  */
/* -------------------------------------------------------------------------- */

/** Índice na paleta de avatares (0..5). Ver `src/components/avatar/avatars.tsx`. */
export type AvatarIndex = 0 | 1 | 2 | 3 | 4 | 5;

export type PlanId = 'free' | 'intermediate' | 'pro';

/**
 * Para quem a pessoa cria partidas. Muda o vocabulário da interface
 * ("Participantes" vira "Candidatos"), não as permissões.
 */
export type Audience = 'teacher' | 'recruiter';

/** Provedores de login social do contrato (api-rest.md secao 2). */
export type OAuthProvider = 'google' | 'microsoft' | 'github';

export interface User {
  id: string;
  name: string;
  email: string;
  avatarIndex: AvatarIndex;
  plan: PlanId;
  audience: Audience;
  /** Preenchido apenas no proprio perfil quando ha troca de email aguardando confirmacao. */
  pendingEmail?: string | null;
}

export type EmailVerificationPurpose = 'signup' | 'email_change';

export type EmailVerificationStatus =
  | 'valid'
  | 'expired'
  | 'already_accepted'
  | 'already_rejected'
  | 'invalid';

export interface EmailVerificationInspect {
  status: EmailVerificationStatus;
  purpose: EmailVerificationPurpose | null;
  email: string | null;
  userName: string | null;
  expiresAt: string | null;
}

/** Sessão resolvida no servidor a partir do cookie. */
export interface Session {
  user: User | null;
  /** Presente quando a pessoa entrou numa sala como convidado. */
  participantId: string | null;
  roomCode: string | null;
}

/* -------------------------------------------------------------------------- */
/* Planos e pesquisa provisória de intenção                                    */
/* -------------------------------------------------------------------------- */

export type PlanPricePerception = 'expectedLower' | 'fair' | 'expectedHigher';
export type PlanSubscriptionIntent = 'yes' | 'maybe' | 'no';

export interface PlanIntent {
  selectedPlan: PlanId;
  suggestedPriceBrl: number;
  pricePerception: PlanPricePerception;
  subscriptionIntent: PlanSubscriptionIntent;
  expectedPriceBrl: number | null;
  comment: string | null;
  submissionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SavePlanIntentInput {
  selectedPlan: PlanId;
  pricePerception: PlanPricePerception;
  subscriptionIntent: PlanSubscriptionIntent;
  expectedPriceBrl?: number | null;
  comment?: string | null;
}

/* -------------------------------------------------------------------------- */
/* Sala e participantes                                                        */
/* -------------------------------------------------------------------------- */

export type RoomStatus = 'lobby' | 'running' | 'finished';
export type MatchMode = 'live' | 'self-paced';

export interface Room {
  id: string;
  /** Código de 6 dígitos digitado pelo aluno. */
  code: string;
  status: RoomStatus;
  matchMode: MatchMode | null;
  capacity: number;
  locked: boolean;
  requireAccount: boolean;
  leader: { id: string; name: string };
  createdAt: string;
}

/** Em que papel a pessoa está numa sala. Derivado de `leader.id`, não é uma coluna. */
export type RoomMembershipRole = 'leader' | 'participant';

/**
 * Uma sala que ainda está de pé e da qual a pessoa faz parte — o que "Voltar para
 * a sala" precisa saber (`GET /rooms/active`).
 *
 * Fechar a aba não tira ninguém da sala, então esta lista é o caminho de volta:
 * o líder a vê no histórico do perfil, e qualquer um a vê na tela de entrar sem
 * ter que digitar o código de novo.
 *
 * `setTitle` e `phaseCount` só vêm para `role: 'leader'`: a fila é o roteiro da
 * aula e `GET /rooms/{code}/queue` é rota de líder — o resumo aqui não pode
 * contornar isso.
 */
export interface ActiveRoom {
  code: string;
  status: RoomStatus;
  matchMode: MatchMode | null;
  role: RoomMembershipRole;
  leaderName: string;
  setTitle: string | null;
  phaseCount: number | null;
  participantCount: number;
  /**
   * Posição 1-based da fase em andamento. `null` fora de `status: 'running'`
   * ou fora de `role: 'leader'` — mesma regra de `setTitle`/`phaseCount`: é o
   * que o histórico do perfil mostra em "fase 3" para uma sala que o líder
   * ainda está conduzindo.
   */
  currentPhase: number | null;
  /** Já formatado pelo servidor. Ex.: "28 jul 2026 · 14:32". */
  createdAtLabel: string;
}

export type ParticipantStatus = 'pending' | 'approved' | 'rejected' | 'removed';

export interface Participant {
  id: string;
  roomId: string;
  displayName: string;
  avatarIndex: AvatarIndex;
  /** `true` quando entrou autenticado; `false` para convidado. */
  loggedIn: boolean;
  userId: string | null;
  status: ParticipantStatus;
  joinedAt: string;
  /**
   * `true` enquanto a pessoa está na tela de resultados da última partida e ainda
   * não voltou ao lobby. Encerrar a partida não arrasta mais ninguém de volta — cada
   * um sai do pódio quando quiser —, então o lobby marca quem ainda não voltou.
   *
   * Quem está assim **não conta como jogador**: fica fora do `totalPlayers` e da
   * regra "todos enviaram" da próxima partida.
   */
  inResults: boolean;
}

/** Motivos de recusa na entrada — exibidos inline ou em alerta contextual na UI. */
export type JoinRejectionReason =
  | 'not_found'
  | 'locked'
  | 'account_required'
  | 'username_taken'
  | 'full'
  | 'rate_limited'
  | 'validation'
  | 'network';

/* -------------------------------------------------------------------------- */
/* Conjuntos e fases                                                           */
/* -------------------------------------------------------------------------- */

export type PhaseKind = 'quiz' | 'code' | 'text' | 'fill';

export interface PhaseSetSummary {
  id: string;
  title: string;
  phaseCount: number;
  /** `owned` = criado pelo líder; `community` = publicado por outra pessoa. */
  source: 'owned' | 'community';
  /** Preenchido em `owned`. Ex.: "editado há 2 dias". */
  updatedLabel: string | null;
  /** Preenchido em `community`. */
  authorName: string | null;
}

/**
 * Um conjunto como a biblioteca o mostra (`GET /phase-sets/owned` e `GET /phase-sets/community`).
 *
 * É o `PhaseSetSummary` do seletor da sala mais o que só o card da biblioteca
 * usa: capa, disciplina, pasta e os números do rodapé. Ficou em outra rota
 * porque o seletor do lobby abre no meio de uma aula e não pode pagar por
 * agregações de acerto médio que ninguém vai ler ali.
 */
export interface PhaseSetLibraryEntry extends PhaseSetSummary {
  /** Fases por tipo. Tipo ausente significa nenhuma fase daquele tipo. */
  phaseKindCounts: Partial<Record<PhaseKind, number>>;
  /** 0..100, acerto médio de quem já jogou. `null` enquanto ninguém jogou. */
  accuracyRate: number | null;
  /** Já formatada pelo servidor. Ex.: "32 min". */
  durationLabel: string;
  /** Disciplina do conjunto. Ex.: "Matemática". */
  subject: string;
  /** Pasta em que o autor guardou. `null` em conjuntos da comunidade. */
  folder: string | null;
  /** Quantas partidas já usaram o conjunto — é o que ordena "Mais usados". */
  useCount: number;
  coverUrl: string | null;
  /** Última versão publicada na comunidade (`null`/ausente quando ainda não publicado). */
  version?: number | null;
}

export type PhaseSetVisibility = 'private' | 'public';

/**
 * Detalhe completo de um conjunto privado ou público (`GET /phase-sets/{setId}`).
 */
export interface PhaseSetDetail extends PhaseSetLibraryEntry {
  visibility: PhaseSetVisibility;
  isOwner: boolean;
  authorId: string | null;
  publishedSetId?: string | null;
  sourcePrivateSetId?: string | null;
  version?: number | null;
  publishedVersionsCount?: number | null;
  phases: DraftPhase[];
}

export type UnpublishScope = 'latest' | 'all';

export interface UnpublishPhaseSetResult {
  removedCount: number;
  activePublishedSetId: string | null;
  activePublishedVersion: number | null;
  remainingPublishedVersionsCount: number;
}

/**
 * O que a tela `/conjuntos` consome, montado a partir de `GET /phase-sets/owned`
 * e `GET /phase-sets/community`.
 *
 * As listas de disciplinas e pastas vêm do servidor em vez de saírem de `sets`:
 * uma pasta recém-esvaziada tem que continuar clicável, senão o filtro some
 * justamente quando a pessoa quer voltar para ela.
 */
export interface PhaseSetLibrary {
  sets: PhaseSetLibraryEntry[];
  subjects: string[];
  folders: string[];
  /** Capa do topo da tela. */
  coverUrl: string | null;
}

/** Payload de `GET /phase-sets/owned`. Todos os `sets` têm `source: 'owned'`. */
export type OwnedPhaseSetList = PhaseSetLibrary;

/** Payload de `GET /phase-sets/community`. Todos os `sets` têm `source: 'community'`. */
export interface CommunityPhaseSetSearch {
  sets: PhaseSetLibraryEntry[];
}

/** Query string de `GET /phase-sets/community`. */
export interface CommunityPhaseSetSearchParams {
  q?: string;
  subject?: string;
  kind?: PhaseKind;
  sort?: 'recent' | 'popular';
}

/** Resumo de um desafio avulso no catálogo `GET /community/phases`. */
export interface CommunityPhaseSummary {
  id: string;
  name: string;
  questionPreview: string;
  kind: PhaseKind;
  subject: string;
  difficulty: AiDifficulty | null;
  authorId: string;
  authorName: string;
  basePoints: number;
  pointsMultiplier: number;
  timeSeconds: number;
  useCount: number;
  accuracyRate: number | null;
  publishedAt: string;
}

/** Resposta paginada de `GET /community/phases`. */
export interface CommunityPhaseCatalog {
  items: CommunityPhaseSummary[];
  nextOffset: number | null;
  subjects?: string[];
}

/** Query string de `GET /community/phases`. */
export interface CommunityPhaseSearchParams {
  q?: string;
  subject?: string;
  kind?: PhaseKind;
  sort?: 'recent' | 'popular';
  limit?: number;
  cursor?: number;
}

export type PhaseTheme = 'default' | 'cyberpunk' | 'emerald' | 'sunset' | 'crimson';

interface PhaseBase {
  id: string;
  setId: string;
  name: string;
  basePoints: number;
  pointsMultiplier: number;
  timeSeconds: number;
  /** Identificador do tema visual da fase (ex.: 'default', 'cyberpunk', 'emerald', 'sunset', 'crimson'). */
  theme?: string;
  /** Se deve exibir animações e feedback visual dinâmico. */
  showFeedbackAnimation?: boolean;
  /** Duração em segundos da tela de introdução / pré-desafio. */
  introSeconds?: number;
  /** Mensagem / orientação exibida na tela de pré-desafio antes de começar. */
  introTip?: string;
  /** Se os efeitos sonoros da contagem regressiva ficam ativos no pré-desafio. */
  introSound?: boolean;
  /** Se exibe as formas geométricas animadas na tela de pré-desafio. */
  introShapes?: boolean;
}

export interface QuizOption {
  id: string;
  label: string;
}

export interface QuizPhase extends PhaseBase {
  kind: 'quiz';
  question: string;
  options: QuizOption[];
  /** Só é enviado ao líder ou depois do fim da fase. */
  correctOptionId?: string;
  explanation?: string;
}

export interface CodeExample {
  input: string;
  output: string;
}

export interface CodeLanguage {
  id: string;
  label: string;
  /** Linguagens ainda não suportadas aparecem desabilitadas ("Em breve"). */
  enabled: boolean;
  starterCode: string;
}

export interface CodePhase extends PhaseBase {
  kind: 'code';
  title: string;
  difficulty: 'easy' | 'medium' | 'hard';
  tags: string[];
  /** Enunciado em Markdown reduzido (só `código inline` é interpretado). */
  statement: string;
  examples: CodeExample[];
  languages: CodeLanguage[];
  fileName: string;
}

export interface TextPhase extends PhaseBase {
  kind: 'text';
  question: string;
  placeholder?: string;
  /** Visível apenas para o líder. */
  expectedAnswer?: string;
}

/** Um trecho da frase: texto fixo ou uma lacuna a preencher. */
export type FillSegment =
  | { type: 'text'; value: string }
  | { type: 'blank'; index: number };

export interface FillPhase extends PhaseBase {
  kind: 'fill';
  segments: FillSegment[];
  /** Banco de palavras oferecido ao aluno. */
  words: string[];
  /** Só é enviado ao líder ou depois do fim da fase. */
  correctWords?: string[];
  explanation?: string;
}

export type Phase = QuizPhase | CodePhase | TextPhase | FillPhase;

/* -------------------------------------------------------------------------- */
/* Autoria de conjuntos                                                        */
/* -------------------------------------------------------------------------- */

/**
 * O editor trabalha com uma forma diferente da que a partida consome.
 *
 * `Phase` é o que o jogador recebe: gabarito escondido, frase já quebrada em
 * segmentos, linguagens resolvidas. `DraftPhase` é o que o autor digita: o
 * gabarito é o próprio conteúdo, a frase é texto com `___`, e nada foi
 * normalizado ainda. O servidor converte um no outro ao salvar — misturar os
 * dois faria o editor ter que desmontar e remontar a fase a cada tecla.
 */
interface DraftPhaseBase {
  id: string;
  name: string;
  basePoints: number;
  pointsMultiplier: number;
  timeSeconds: number;
  /** Enunciado. Em `fill`, usa `___` (ou `PALAVRA`) para marcar cada lacuna. */
  question: string;
  /** `true` enquanto o texto veio da IA e o autor não revisou. */
  fromAI: boolean;
  /** Identificador do tema visual da fase (ex.: 'default', 'cyberpunk', 'emerald', 'sunset', 'crimson'). */
  theme?: string;
  /** Se deve exibir animações e feedback visual dinâmico. */
  showFeedbackAnimation?: boolean;
  /** Duração em segundos da tela de introdução / pré-desafio. */
  introSeconds?: number;
  /** Mensagem / orientação exibida na tela de pré-desafio antes de começar. */
  introTip?: string;
  /** Se os efeitos sonoros da contagem regressiva ficam ativos no pré-desafio. */
  introSound?: boolean;
  /** Se exibe as formas geométricas animadas na tela de pré-desafio. */
  introShapes?: boolean;
  /** Preferências de geração de variações por IA salvas junto da fase. */
  variationSettings?: AiVariationOptions;
  /** Identificador do desafio original em `community_phases` quando importado da comunidade. */
  originCommunityPhaseId?: string | null;
}

export interface QuizDraftPhase extends DraftPhaseBase {
  kind: 'quiz';
  options: string[];
  /** Índices em `options`. Nunca vazio e nunca todas as alternativas. */
  correctIndexes: number[];
}

export interface CodeDraftPhase extends DraftPhaseBase {
  kind: 'code';
  starterCode: string;
  /** Casos de teste em texto livre — o servidor é quem interpreta o formato. */
  testCases: string;
}

export interface TextDraftPhase extends DraftPhaseBase {
  kind: 'text';
  /** Referência para a correção por IA. */
  expectedAnswer: string;
}

export interface FillDraftPhase extends DraftPhaseBase {
  kind: 'fill';
  /** Banco de palavras oferecido ao aluno, incluindo as distratoras. */
  words: string[];
  /** Gabarito posicional: uma entrada por lacuna de `question`. */
  blanks: (string | null)[];
}

export type DraftPhase = QuizDraftPhase | CodeDraftPhase | TextDraftPhase | FillDraftPhase;

export interface PhaseLimits {
  maxQuestionLength: number;
  maxOptionLength: number;
  maxExpectedAnswerLength: number;
  maxStarterCodeLength: number;
  maxTestCasesLength: number;
}

export interface PhaseSetDraft {
  /** `null` num conjunto que ainda não foi salvo pela primeira vez. */
  id: string | null;
  title: string;
  phases: DraftPhase[];
  limits?: PhaseLimits;
  subject?: string;
  folder?: string | null;
  coverUrl?: string | null;
}

/** Dificuldade pedida na geração por IA. */
export type AiDifficulty = 'easy' | 'medium' | 'hard';

export interface AiPhaseRequest {
  kind: PhaseKind;
  topic: string;
  difficulty: AiDifficulty;
  /** Instruções adicionais do autor. Opcional. */
  notes?: string;
}

export interface AiUsage {
  plan: PlanId;
  creditsUsed: number;
  creditsLimit: number;
  suggestionsUsedToday: number;
  suggestionsDailyLimit: number;
  resetsAt: string;
  enabled: boolean;
}

export interface AiPhaseResult {
  generationId: string;
  phase: DraftPhase;
  usage: AiUsage;
}

export type AiVariationAspect = 'wording' | 'values' | 'context' | 'distractors';
export type AiDifficultyShift = 'same' | 'easier' | 'harder';

export interface AiVariationOptions {
  count: number;
  aspects: AiVariationAspect[];
  difficulty: AiDifficultyShift;
  keepSettings: boolean;
  notes?: string;
}

export interface AiVariationsResult {
  generationId: string;
  phases: DraftPhase[];
  discarded: number;
  usage: AiUsage;
}

export type QuizSuggestionMode = 'distractors' | 'correct' | 'any';

export interface QuizOptionSuggestion {
  label: string;
  isCorrect: boolean;
  rationale?: string;
}

export interface AiQuizOptionsResult {
  generationId: string;
  suggestions: QuizOptionSuggestion[];
  usage: AiUsage;
}

export type AiDecision = 'accepted' | 'partial' | 'discarded';

export interface PendingAiPhaseGeneration {
  kind: PhaseKind;
  topic: string;
  difficulty: AiDifficulty;
  notes: string;
  result: AiPhaseResult;
}

export interface PendingAiVariationsGeneration {
  sourcePhaseId: string;
  sourcePhaseName: string;
  result: AiVariationsResult;
  selectedIds: string[];
}

export interface PendingAiQuizSuggestions {
  generationId: string;
  suggestions: QuizOptionSuggestion[];
  acceptedCount: number;
}

/* -------------------------------------------------------------------------- */
/* Partida                                                                     */
/* -------------------------------------------------------------------------- */

export interface Match {
  id: string;
  roomId: string;
  mode: MatchMode;
  status: 'running' | 'paused' | 'finished';
  currentPhaseIndex: number;
  totalPhases: number;
  startedAt: string;
}

/** Estado da fase em andamento, do ponto de vista de quem pediu. */
export interface PhaseState {
  phase: Phase;
  /** Posição 1-based, usada em "Fase 3 de 8". */
  phaseNumber: number;
  totalPhases: number;
  /** Segundos restantes no instante da resposta; o cliente conta a partir daí. */
  secondsLeft: number;
  paused: boolean;
  submittedCount: number;
  totalPlayers: number;
  /** Submissão da própria pessoa, se já tiver enviado. */
  mySubmission: Submission | null;
  /** Instante absoluto (ms) em que a fase passa a aceitar respostas (fim da intro). */
  startsAt?: number | null;
}

/* -------------------------------------------------------------------------- */
/* Respostas                                                                   */
/* -------------------------------------------------------------------------- */

export type AnswerPayload =
  | { kind: 'quiz'; optionId: string }
  | { kind: 'code'; languageId: string; source: string }
  | { kind: 'text'; value: string }
  | { kind: 'fill'; blanks: (string | null)[] };

export type GradingStatus = 'pending' | 'graded';

export interface AiSuggestion {
  title: string;
  body: string;
}

export interface Submission {
  id: string;
  phaseId: string;
  participantId: string;
  answer: AnswerPayload;
  submittedAt: string;
  elapsedSeconds: number;
  grading: GradingStatus;
  /** Nulo enquanto `grading === 'pending'`. */
  correct: boolean | null;
  score: number | null;
  /** Texto de "Por que essa é a resposta certa" / feedback da IA. */
  explanation: string | null;
  /** Só em fases de código. */
  aiSuggestions: AiSuggestion[] | null;
  /** Só em fases de código. */
  testsPassed: { passed: number; total: number } | null;
}

export interface CodeRunResult {
  status: 'success' | 'error';
  output: string;
  testsPassed: { passed: number; total: number } | null;
}

/* -------------------------------------------------------------------------- */
/* Métricas do líder                                                           */
/* -------------------------------------------------------------------------- */

export interface AnswerDistributionEntry {
  optionId: string;
  label: string;
  count: number;
  correct: boolean;
}

export interface GradingDistributionEntry {
  status: 'correct' | 'incorrect' | 'awaiting';
  count: number;
}

export interface ResponseTimeBucket {
  /** Ex.: "0-15s". */
  label: string;
  count: number;
}

export interface LeaderPlayerRow {
  participantId: string;
  name: string;
  avatarIndex: AvatarIndex;
  status: 'submitted' | 'pending' | 'expired';
  elapsedSeconds: number | null;
  correct: boolean | null;
}

export interface PhaseStats {
  phaseId: string;
  submittedCount: number;
  totalPlayers: number;
  readyCount: number;
  accuracyRate: number;
  correctCount: number;
  gradedCount: number;
  avgResponseSeconds: number;
  fastestResponseSeconds: number;
  teamAvgScore: number;
  teamTopScore: number;
  answerDistribution: AnswerDistributionEntry[];
  gradingDistribution: GradingDistributionEntry[];
  responseTimeBuckets: ResponseTimeBucket[];
  players: LeaderPlayerRow[];
}

/* -------------------------------------------------------------------------- */
/* Comparação com a turma e pódio                                              */
/* -------------------------------------------------------------------------- */

export interface PhaseComparison {
  myScore: number;
  phaseScore: number;
  /** "Top 91%" — percentual de jogadores que a pessoa superou. */
  percentile: number;
  /** Histograma de pontuação da turma nesta fase, já ordenado. */
  histogram: { score: number; isMe: boolean }[];
  correctAnswerLabel: string | null;
  correct: boolean | null;
}

export interface PodiumEntry {
  participantId: string;
  name: string;
  score: number;
  avatarUrl: string | null;
  avatarIndex: AvatarIndex;
}

/* -------------------------------------------------------------------------- */
/* Escopo do jogador na barra superior                                         */
/* -------------------------------------------------------------------------- */

export interface PlayerScoreboard {
  myScore: number;
  avgScore: number;
}

/* -------------------------------------------------------------------------- */
/* Perfil                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Uma partida já encerrada, do ponto de vista de quem a conduziu.
 *
 * Traz os números do relatório resumido junto porque a tela mostra os dois no
 * mesmo lugar: a linha da lista e o diálogo "Ver relatório" leem deste objeto,
 * sem uma segunda ida ao servidor.
 */
export interface LeaderMatchSummary {
  id: string;
  setTitle: string;
  mode: MatchMode;
  /** Já formatado e localizado pelo servidor. Ex.: "28 jul 2026 · 14:32". */
  playedAtLabel: string;
  participantCount: number;
  avgScore: number;
  maxAvgScore: number;
  /** Maior pontuação possível na partida — o card mostra `avgScore / maxScore`. */
  maxScore: number;
  /** 0..100. */
  accuracyRate: number;
  /** 0..100, considerando não envios no denominador. */
  overallAccuracyRate?: number;
  /** Ex.: "32 min". */
  durationLabel: string;
  /**
   * Acerto médio da turma em cada fase, 0..100, na ordem em que foram jogadas.
   * Alimenta o mini-gráfico de barras do card do histórico.
   */
  phaseAccuracy: number[];
  phaseOverallAccuracy?: (number | null)[];
  phaseAvgScore: number[];
}

/** Payload de `GET /users/{id}/profile`. */
export interface LeaderProfile {
  user: User;
  /** Conjuntos de autoria da pessoa, mais recentes primeiro. */
  sets: PhaseSetSummary[];
  matches: LeaderMatchSummary[];
}

/* -------------------------------------------------------------------------- */
/* Relatórios de Partidas                                                      */
/* -------------------------------------------------------------------------- */

export interface ReportOptionDistribution {
  optionId: string;
  label: string;
  isCorrect: boolean;
  count: number;
  percentage: number;
}

export interface ReportRawAnswerPayload {
  kind: string;
  optionId?: string | null;
  blanks?: (string | null)[] | null;
  value?: string | null;
  languageId?: string | null;
  source?: string | null;
}

export interface ReportPhasePlaybackContent {
  options?: { id: string; label: string; isCorrect: boolean }[];
  segments?: ({ type: 'text'; value: string } | { type: 'blank'; index: number })[];
  words?: string[];
  correctWords?: string[];
  starterCode?: string;
  testCases?: string;
  examples?: { input: string; output: string }[];
  expectedAnswer?: string;
}

export interface ReportPhaseAnalysis {
  phaseId: string;
  orderIndex: number;
  phaseNumber: number;
  setTitle: string;
  kind: PhaseKind;
  name: string;
  question: string;
  basePoints: number;
  pointsMultiplier: number;
  maxScore: number;
  timeSeconds: number;
  correctAnswerText: string;
  submittedCount: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  pendingCount: number;
  accuracyRate: number;
  overallAccuracyRate?: number;
  avgScore: number;
  avgElapsedSeconds: number;
  mostCommonAnswerText: string | null;
  optionDistribution: ReportOptionDistribution[];
  playbackContent?: ReportPhasePlaybackContent;
}

export interface ReportParticipantAnswer {
  phaseId: string;
  phaseNumber: number;
  phaseName: string;
  kind: PhaseKind;
  question: string;
  submitted: boolean;
  grading: 'graded' | 'pending' | 'unanswered';
  correct: boolean | null;
  score: number;
  maxScore: number;
  classAvgScore: number;
  classAccuracyRate: number;
  classOverallAccuracyRate?: number;
  elapsedSeconds: number | null;
  timeSeconds: number;
  givenAnswerText: string;
  correctAnswerText: string;
  explanation: string | null;
  rawAnswer?: ReportRawAnswerPayload | null;
  submittedAt?: string | null;
  readyAt?: string | null;
  elapsedMs?: number | null;
  readyElapsedMs?: number | null;
  aiSuggestions?: { title: string; body: string }[] | null;
  testsPassed?: { passed: number; total: number } | null;
}

export interface ReportParticipantAnalysis {
  participantId: string;
  userId: string | null;
  displayName: string;
  avatarIndex: AvatarIndex;
  rank: number;
  percentile: number;
  accessToken: string;
  joinedAt: string;
  totalScore: number;
  maxPossibleScore: number;
  scorePercentage: number;
  gradedCount: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  pendingCount: number;
  accuracyRate: number;
  overallAccuracyRate?: number;
  totalElapsedSeconds: number;
  avgElapsedSeconds: number;
  answers: ReportParticipantAnswer[];
}

export interface ReportOverview {
  participantCount: number;
  phaseCount: number;
  avgScore: number;
  maxPossibleScore: number;
  maxAchievedScore: number;
  minAchievedScore: number;
  medianScore: number;
  accuracyRate: number;
  overallAccuracyRate?: number;
  totalSubmissions: number;
  totalGraded: number;
  totalCorrect: number;
  totalPending: number;
  avgResponseSeconds: number;
  durationSeconds: number;
}

export type InsightSeverity = 'low' | 'medium' | 'high';
export type DifficultyLevel =
  | 'very_easy'
  | 'easy'
  | 'medium'
  | 'hard'
  | 'very_hard'
  | 'insufficient';

export type QuestionFlag =
  | 'time_too_short'
  | 'time_too_long'
  | 'long_question'
  | 'long_options'
  | 'reading_exceeds_time'
  | 'low_discrimination'
  | 'negative_discrimination'
  | 'suspect_answer_key';

export interface QuestionInsight {
  phaseId: string;
  phaseNumber: number;
  difficulty: DifficultyLevel;
  accuracyRate: number;
  discriminationIndex: number | null;
  unansweredRate: number;
  lateSubmissionRate: number;
  lateWrongRate: number;
  avgTimeUsageRate: number;
  questionWordCount: number;
  questionCharCount: number;
  avgOptionCharCount: number | null;
  maxOptionCharCount: number | null;
  estimatedReadingSeconds: number;
  topDistractor: {
    label: string;
    percentage: number;
    upperGroupPercentage: number;
  } | null;
  flags: QuestionFlag[];
}

export interface GuessingEvent {
  phaseId: string;
  phaseNumber: number;
  phaseName: string;
  type: 'fast_wrong' | 'late_wrong';
  elapsedSeconds: number;
  timeSeconds: number;
  givenAnswerText: string;
}

export interface GuessingInsight {
  participantId: string;
  displayName: string;
  avatarIndex: AvatarIndex;
  gradedCount: number;
  fastWrongCount: number;
  lateWrongCount: number;
  guessRate: number;
  severity: InsightSeverity;
  events: GuessingEvent[];
}

export interface CollusionEvidence {
  phaseId: string;
  phaseNumber: number;
  phaseName: string;
  type: 'shared_wrong' | 'sequential_same';
  answerText: string;
  rarity: number | null;
  deltaMs: number | null;
  followerParticipantId: string | null;
}

export interface CollusionPair {
  participantAId: string;
  participantAName: string;
  participantBId: string;
  participantBName: string;
  commonPhases: number;
  identicalAnswers: number;
  agreementRate: number;
  sharedWrongCount: number;
  weightedRareSharedWrong: number;
  sequentialCount: number;
  dominantFollowerId: string | null;
  score: number;
  severity: InsightSeverity;
  evidence: CollusionEvidence[];
}

export interface CollusionGroup {
  participantIds: string[];
  displayNames: string[];
  maxSeverity: InsightSeverity;
}

export interface ReportInsights {
  thresholdsVersion: number;
  questions: QuestionInsight[];
  guessing: {
    eligible: boolean;
    reason: string | null;
    participants: GuessingInsight[];
  };
  collusion: {
    eligible: boolean;
    reason: string | null;
    pairs: CollusionPair[];
    groups: CollusionGroup[];
  };
  highlights: {
    easiest: string[];
    hardest: string[];
    flaggedQuestionCount: number;
    flaggedGuessers: number;
    flaggedPairs: number;
  };
}

export type AiVerdict = 'ok' | 'attention' | 'problem';

export interface AiPhaseReview {
  phaseId: string;
  phaseNumber: number;
  verdict: AiVerdict;
  spelling: { excerpt: string; suggestion: string }[];
  conceptual: { description: string; severity: InsightSeverity }[];
  clarity: { description: string; suggestion: string | null }[];
  answerKey: 'ok' | 'suspect' | 'wrong' | 'not_applicable';
  answerKeyNote: string | null;
  suggestedRewrite: string | null;
}

export interface ReportAiReview {
  generatedAt: string;
  requestedByUserId: string;
  provider: string;
  model: string;
  phases: AiPhaseReview[];
}

export interface AiReportReviewResponse {
  generationId: string;
  aiReview: ReportAiReview;
  usage: AiUsage;
}

export interface MatchReport {
  id: string;
  matchId: string;
  schemaVersion: number;
  status: 'processing' | 'ready' | 'failed';
  shareToken: string;
  roomCode: string;
  roomId: string;
  leaderUserId: string;
  mode: MatchMode;
  title: string;
  startedAt: string;
  finishedAt: string;
  generatedAt: string;
  durationSeconds: number;
  overview: ReportOverview;
  phases: ReportPhaseAnalysis[];
  participants: ReportParticipantAnalysis[];
  insights?: ReportInsights;
  aiReview?: ReportAiReview | null;
}

export interface IndividualReport {
  matchId: string;
  roomCode: string;
  mode: MatchMode;
  title: string;
  startedAt: string;
  finishedAt: string;
  generatedAt: string;
  durationSeconds: number;
  classOverview: {
    participantCount: number;
    phaseCount: number;
    avgScore: number;
    maxPossibleScore: number;
    maxAchievedScore: number;
    accuracyRate: number;
    avgResponseSeconds: number;
  };
  participant: ReportParticipantAnalysis;
}

export interface LeaderReportHistoryItem {
  matchId: string;
  shareToken: string;
  roomCode: string;
  title: string;
  mode: MatchMode;
  finishedAt: string;
  generatedAt: string;
  durationSeconds: number;
  participantCount: number;
  phaseCount: number;
  avgScore: number;
  maxPossibleScore: number;
  accuracyRate: number;
  phaseScores?: number[];
}

export interface ParticipantReportHistoryItem {
  matchId: string;
  accessToken: string;
  roomCode: string;
  title: string;
  mode: MatchMode;
  finishedAt: string;
  displayName: string;
  avatarIndex: AvatarIndex;
  rank: number;
  participantCount: number;
  totalScore: number;
  maxPossibleScore: number;
  accuracyRate: number;
  correctCount: number;
  phaseCount: number;
  phaseScores?: number[];
}

export interface UserReportsHistory {
  leaderReports: LeaderReportHistoryItem[];
  participantReports: ParticipantReportHistoryItem[];
}

export interface ReportStatusResponse {
  matchId: string;
  status: 'processing' | 'ready' | 'failed' | 'not_found';
  shareToken?: string;
  generatedAt?: string;
}

export interface RoomReportResolution {
  matchId: string;
  role: 'leader' | 'participant';
  shareToken: string | null;
  accessToken: string | null;

}
