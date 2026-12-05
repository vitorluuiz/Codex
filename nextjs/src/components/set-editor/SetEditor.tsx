'use client';

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';

import { Button, Dialog, Toast, ToastViewport, Tooltip } from '@/components/ds';
import { Icon } from '@/components/icons/Icons';
import { PREVIOUS_PAGE_KEY } from '@/components/nav/NavigationTracker';
import { clearLastVisitedSetIfMatches } from '@/components/nav/sidebarSubmenus';
import { decideGenerationAction, generatePhaseAction } from '@/lib/actions/ai';
import { deletePhaseSetAction, savePhaseSetAction } from '@/lib/actions/phaseSets';
import { cssVars } from '@/lib/cssVars';
import { cx } from '@/lib/cx';
import type { PhaseLimits } from '@/lib/types';
import { DEFAULT_PHASE_LIMITS, validatePhase, type SetValidationErrors } from './validation';
import type {
  AiPhaseRequest,
  AiUsage,
  DraftPhase,
  PendingAiPhaseGeneration,
  PendingAiQuizSuggestions,
  PendingAiVariationsGeneration,
  PhaseSetDraft,
} from '@/lib/types';
import { AddPhaseModal } from './AddPhaseModal';
import { BrowseCommunityPhasesModal } from './BrowseCommunityPhasesModal';
import { VariationsReviewModal } from './ai/VariationsReviewModal';
import { KIND_META, draftPhaseId, type ChallengeDefaults } from './phaseKinds';
import { PhaseForm } from './PhaseForm';
import { PhaseRail } from './PhaseRail';
import { PhaseSettings, type ChallengeSettingKey, type ChallengeSettingMap } from './PhaseSettings';
import styles from './SetEditor.module.css';

const PhaseSimulationModal = dynamic(
  () =>
    import('@/components/challenge/simulation/PhaseSimulationModal').then(
      (mod) => mod.PhaseSimulationModal,
    ),
  { ssr: false },
);

const CONTENT_KEYS = new Set([
  'question',
  'options',
  'correctIndexes',
  'words',
  'blanks',
  'starterCode',
  'testCases',
  'expectedAnswer',
]);

interface StoredPhaseSetDraft {
  title: string;
  phases: DraftPhase[];
  activeId: string | null;
  pendingPhaseGen?: PendingAiPhaseGeneration | null;
  pendingVariationsGen?: PendingAiVariationsGeneration | null;
  pendingQuizSuggestions?: Record<string, PendingAiQuizSuggestions>;
  challengeDefaults?: ChallengeDefaults;
  updatedAt: number;
}

function getDraftStorageKey(setId: string | null): string {
  return setId ? `codex:set-editor-draft:${setId}` : 'codex:set-editor-draft:new';
}

interface SetEditorProps {
  initialDraft: PhaseSetDraft;
  initialAiUsage?: AiUsage | null;
  limits?: PhaseLimits;
}

export function SetEditor({
  initialDraft,
  initialAiUsage = null,
  limits = DEFAULT_PHASE_LIMITS,
}: SetEditorProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const storageKey = getDraftStorageKey(initialDraft.id);
  const skipStorageWriteRef = useRef(false);

  const [title, setTitle] = useState(initialDraft.title);
  const [phases, setPhases] = useState(initialDraft.phases);
  const [activeId, setActiveId] = useState(initialDraft.phases[0]?.id ?? null);
  const [pendingPhaseGen, setPendingPhaseGen] = useState<PendingAiPhaseGeneration | null>(null);
  const [pendingVariationsGen, setPendingVariationsGen] =
    useState<PendingAiVariationsGeneration | null>(null);
  const [pendingQuizSuggestions, setPendingQuizSuggestions] = useState<
    Record<string, PendingAiQuizSuggestions>
  >({});
  const [isStorageHydrated, setIsStorageHydrated] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [simulateOpen, setSimulateOpen] = useState(false);
  const addOpenRef = useRef(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<SetValidationErrors>({});
  const [nameHighlight, setNameHighlight] = useState(false);
  const [aiUsage, setAiUsage] = useState<AiUsage | null>(initialAiUsage);
  const [challengeDefaults, setChallengeDefaults] = useState<ChallengeDefaults>(() => ({
    basePoints: initialDraft.phases[0]?.basePoints ?? 100,
    pointsMultiplier: initialDraft.phases[0]?.pointsMultiplier ?? 1,
    timeSeconds: initialDraft.phases[0]?.timeSeconds ?? 45,
    theme: initialDraft.phases[0]?.theme ?? 'default',
    introSeconds: initialDraft.phases[0]?.introSeconds ?? 5,
  }));

  useEffect(() => {
    addOpenRef.current = addOpen;
  }, [addOpen]);

  useEffect(() => {
    skipStorageWriteRef.current = false;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoredPhaseSetDraft>;
        const pendingGeneratedPhase = parsed.pendingPhaseGen?.result?.phase ?? null;
        if (typeof parsed.title === 'string' && Array.isArray(parsed.phases)) {
          const restoredPhases =
            pendingGeneratedPhase &&
            !parsed.phases.some((phase) => phase.id === pendingGeneratedPhase.id)
              ? [...parsed.phases, pendingGeneratedPhase]
              : parsed.phases;
          const restoredActiveId =
            typeof parsed.activeId === 'string' &&
            restoredPhases.some((phase) => phase.id === parsed.activeId)
              ? parsed.activeId
              : (restoredPhases[0]?.id ?? null);
          setTitle(parsed.title);
          setPhases(restoredPhases);
          setActiveId(restoredActiveId);
        }
        if (parsed.pendingPhaseGen && pendingGeneratedPhase) {
          setPendingPhaseGen(parsed.pendingPhaseGen);
          setAddOpen(true);
          addOpenRef.current = true;
        }
        if (parsed.pendingVariationsGen && Array.isArray(parsed.pendingVariationsGen.result?.phases)) {
          setPendingVariationsGen(parsed.pendingVariationsGen);
        }
        if (parsed.pendingQuizSuggestions && typeof parsed.pendingQuizSuggestions === 'object') {
          setPendingQuizSuggestions(parsed.pendingQuizSuggestions);
        }
        if (parsed.challengeDefaults) {
          setChallengeDefaults(parsed.challengeDefaults);
        }
      }
    } catch {
      // Ignora rascunho malformado ou localStorage indisponível
    } finally {
      setIsStorageHydrated(true);
    }
  }, [storageKey]);

  useEffect(() => {
    if (!isStorageHydrated || skipStorageWriteRef.current) return;
    try {
      const payload: StoredPhaseSetDraft = {
        title,
        phases,
        activeId,
        pendingPhaseGen,
        pendingVariationsGen,
        pendingQuizSuggestions,
        challengeDefaults,
        updatedAt: Date.now(),
      };
      localStorage.setItem(storageKey, JSON.stringify(payload));
    } catch {
      // Ignora erro de quota ou modo privado sem escrita em localStorage
    }
  }, [
    storageKey,
    isStorageHydrated,
    title,
    phases,
    activeId,
    pendingPhaseGen,
    pendingVariationsGen,
    pendingQuizSuggestions,
    challengeDefaults,
  ]);

  const isNew = initialDraft.id === null;
  const active = phases.find((phase) => phase.id === activeId) ?? null;
  const activeIndex = active ? phases.findIndex((phase) => phase.id === active.id) + 1 : 0;

  /* --- Mutações do rascunho ---------------------------------------------- */

  function patchActive(patch: Partial<DraftPhase>) {
    const editedContent = Object.keys(patch).some((key) => CONTENT_KEYS.has(key));
    setPhases((list) => {
      const nextList = list.map((phase) => {
        if (phase.id !== activeId) return phase;
        const nextFromAI =
          patch.fromAI !== undefined
            ? patch.fromAI
            : editedContent
              ? false
              : phase.fromAI;
        return { ...phase, ...patch, fromAI: nextFromAI } as DraftPhase;
      });

      if (activeId && validationErrors[activeId]) {
        const activePhase = nextList.find((p) => p.id === activeId);
        if (activePhase) {
          const errs = validatePhase(activePhase, limits);
          setValidationErrors((prev) => {
            const next = { ...prev };
            if (errs) {
              next[activeId] = errs;
            } else {
              delete next[activeId];
            }
            return next;
          });
        }
      }

      return nextList;
    });
  }

  function handleApplySettingToAll<K extends ChallengeSettingKey>(
    key: K,
    value: ChallengeSettingMap[K],
  ) {
    setChallengeDefaults((prev) => ({
      ...prev,
      [key]: value,
    }));
    setPhases((list) =>
      list.map((phase) => ({
        ...phase,
        [key]: value,
      }) as DraftPhase),
    );
  }

  function addPhase(phase: DraftPhase) {
    setPhases((list) => (list.some((item) => item.id === phase.id) ? list : [...list, phase]));
    setActiveId(phase.id);
    setAddOpen(false);
  }

  function addCommunityPhases(newPhases: DraftPhase[]) {
    if (newPhases.length === 0) return;
    setPhases((list) => {
      const existing = new Set(list.map((item) => item.id));
      const unique = newPhases.filter((item) => !existing.has(item.id));
      return unique.length > 0 ? [...list, ...unique] : list;
    });
    setActiveId(newPhases[newPhases.length - 1].id);
  }

  async function handleGeneratePhase(request: AiPhaseRequest) {
    const result = await generatePhaseAction(request);
    if (!result.ok) {
      if (result.usage) {
        setAiUsage(result.usage);
      }
      return result;
    }

    const phaseWithDefaults: DraftPhase = {
      ...result.data.phase,
      basePoints: challengeDefaults.basePoints,
      pointsMultiplier: challengeDefaults.pointsMultiplier,
      timeSeconds: challengeDefaults.timeSeconds,
      theme: challengeDefaults.theme ?? 'default',
      introSeconds: challengeDefaults.introSeconds ?? 5,
    };

    const dataWithDefaults = {
      ...result.data,
      phase: phaseWithDefaults,
    };

    setAiUsage(result.data.usage);
    setPhases((list) =>
      list.some((item) => item.id === phaseWithDefaults.id)
        ? list
        : [...list, phaseWithDefaults],
    );
    setActiveId(phaseWithDefaults.id);

    if (addOpenRef.current) {
      setPendingPhaseGen({
        kind: request.kind,
        topic: request.topic,
        difficulty: request.difficulty,
        notes: request.notes ?? '',
        result: dataWithDefaults,
      });
    } else {
      void decideGenerationAction(result.data.generationId, 'accepted', 1);
      setPendingPhaseGen(null);
    }

    return { ok: true, data: dataWithDefaults } as const;
  }

  function insertPhasesAfter(afterId: string, newPhases: DraftPhase[]) {
    if (newPhases.length === 0) return;
    setPhases((list) => {
      const index = list.findIndex((phase) => phase.id === afterId);
      if (index === -1) return [...list, ...newPhases];
      const next = list.slice();
      next.splice(index + 1, 0, ...newPhases);
      return next;
    });
    setActiveId(newPhases[0].id);
  }

  function duplicatePhase(id: string) {
    setPhases((list) => {
      const index = list.findIndex((phase) => phase.id === id);
      if (index === -1) return list;
      const clone = { ...list[index], id: draftPhaseId(), name: `${list[index].name} (cópia)` };
      const next = list.slice();
      next.splice(index + 1, 0, clone);
      setActiveId(clone.id);
      return next;
    });
  }

  function setPhaseQuizSuggestions(phaseId: string, pending: PendingAiQuizSuggestions | null) {
    setPendingQuizSuggestions((prev) => {
      if (!pending) {
        if (!(phaseId in prev)) return prev;
        const next = { ...prev };
        delete next[phaseId];
        return next;
      }
      return { ...prev, [phaseId]: pending };
    });
  }

  function removePhase(id: string) {
    const pendingQuiz = pendingQuizSuggestions[id];
    if (pendingQuiz) {
      void decideGenerationAction(
        pendingQuiz.generationId,
        pendingQuiz.acceptedCount > 0 ? 'partial' : 'discarded',
        pendingQuiz.acceptedCount,
      );
      setPhaseQuizSuggestions(id, null);
    }

    setPhases((list) => {
      const next = list.filter((phase) => phase.id !== id);
      if (id === activeId) setActiveId(next[0]?.id ?? null);
      return next;
    });
  }

  function reorder(from: number, to: number) {
    setPhases((list) => {
      const next = list.slice();
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }

  /* --- Persistência ------------------------------------------------------- */

  function preparePhasesForSave(draftPhases: DraftPhase[]): DraftPhase[] {
    return draftPhases.map((phase) => {
      if (phase.kind !== 'quiz') return phase;
      return {
        ...phase,
        options: phase.options.map((opt) => opt.trim()),
      };
    });
  }

  function clearStoredDraft() {
    skipStorageWriteRef.current = true;
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // Ignora indisponibilidade de localStorage
    }
  }

  function handleBack() {
    const fallback = initialDraft.id ? `/conjunto/${initialDraft.id}` : '/conjuntos';

    try {
      const currentUrl = window.location.pathname + window.location.search;
      const previousPage = sessionStorage.getItem(PREVIOUS_PAGE_KEY);

      if (previousPage && previousPage !== currentUrl) {
        if (window.history.length > 1) {
          router.back();
          return;
        }
        router.push(previousPage);
        return;
      }

      if (document.referrer) {
        const refUrl = new URL(document.referrer);
        const refPath = refUrl.pathname + refUrl.search;
        if (refUrl.origin === window.location.origin && refPath !== currentUrl) {
          router.push(refPath);
          return;
        }
      }
    } catch {
      // Ignora indisponibilidade de storage/referrer e usa o fallback
    }

    router.push(fallback);
  }

  function cancel() {
    clearStoredDraft();
    router.push(initialDraft.id ? `/conjunto/${initialDraft.id}` : '/conjuntos');
  }

  function handleDelete() {
    if (!initialDraft.id) return;
    setIsDeleting(true);
    setDeleteError(null);

    startTransition(async () => {
      try {
        await deletePhaseSetAction(initialDraft.id!);
        clearLastVisitedSetIfMatches([initialDraft.id!]);
        clearStoredDraft();
        setDeleteDialogOpen(false);
        router.push('/perfil');
      } catch {
        setIsDeleting(false);
        setDeleteError('Não foi possível excluir o conjunto. Tente novamente.');
      }
    });
  }

  function save() {
    if (isDeleting) return;
    setSaveError(null);

    // Validação cruzada para a criação e manipulação de desafios
    const newErrors: SetValidationErrors = {};
    let firstErrorPhaseId: string | null = null;

    for (const phase of phases) {
      const errs = validatePhase(phase, limits);
      if (errs) {
        newErrors[phase.id] = errs;
        if (!firstErrorPhaseId) {
          firstErrorPhaseId = phase.id;
        }
      }
    }

    if (Object.keys(newErrors).length > 0) {
      setValidationErrors(newErrors);
      if (firstErrorPhaseId && firstErrorPhaseId !== activeId) {
        setActiveId(firstErrorPhaseId);
      }
      setSaveError('Existem problemas no desafio. Corrija os campos destacados antes de salvar.');
      return;
    }

    setValidationErrors({});
    const preparedPhases = preparePhasesForSave(phases);
    startTransition(async () => {
      try {
        const saved = await savePhaseSetAction({
          id: initialDraft.id,
          title: title.trim(),
          phases: preparedPhases,
        });
        clearStoredDraft();
        const targetId = saved.id ?? initialDraft.id;
        router.push(targetId ? `/conjunto/${targetId}` : '/conjuntos');
      } catch {
        setSaveError('Não foi possível salvar o conjunto. Tente novamente.');
      }
    });
  }

  const nameMissing = !title.trim();
  const saveDisabled = nameMissing || phases.length === 0;

  return (
    <div className={styles.layout}>
      <PhaseRail
        phases={phases}
        activeId={activeId}
        onSelect={setActiveId}
        onReorder={reorder}
        onDuplicate={duplicatePhase}
        onRemove={removePhase}
        onAdd={() => setAddOpen(true)}
        onBrowseCommunity={() => setBrowseOpen(true)}
      />

      <div className={styles.main}>
        <header className={styles.topBar}>
          <div className={styles.topLeft}>
            <button
              type="button"
              className={styles.backButton}
              onClick={handleBack}
              title="Voltar"
              aria-label="Voltar para a tela anterior"
            >
              <Icon.ArrowLeft size={17} />
            </button>
            <div className={styles.titleField}>
              <span className={styles.mode}>{isNew ? 'Novo conjunto' : 'Editando conjunto'}</span>
              <input
                className={cx(styles.titleInput, nameHighlight && styles.titleInputShake)}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Nome do conjunto"
                aria-label="Nome do conjunto"
              />
            </div>
          </div>

          <div className={styles.topActions}>
            {!isNew && (
              <Button
                variant="danger"
                onClick={() => setDeleteDialogOpen(true)}
                disabled={isDeleting}
              >
                Excluir conjunto
              </Button>
            )}
            {phases.length === 0 ? (
              <Tooltip label="Adicione ao menos um desafio para simular.">
                <Button variant="secondary" disabled>
                  Simular
                </Button>
              </Tooltip>
            ) : (
              <Button
                variant="secondary"
                onClick={() => setSimulateOpen(true)}
                disabled={isDeleting}
              >
                Simular
              </Button>
            )}
            <Button variant="secondary" onClick={cancel} disabled={isDeleting}>
              Cancelar
            </Button>
            {saveDisabled ? (
              <span
                onMouseEnter={() => nameMissing && setNameHighlight(true)}
                onMouseLeave={() => setNameHighlight(false)}
              >
                <Tooltip
                  label={
                    nameMissing
                      ? 'O conjunto precisa ter um nome para ser salvo.'
                      : 'Adicione ao menos um desafio para salvar o conjunto.'
                  }
                >
                  <Button onClick={save} disabled={saveDisabled || isDeleting}>
                    Salvar conjunto
                  </Button>
                </Tooltip>
              </span>
            ) : (
              <Button onClick={save} disabled={isDeleting}>
                Salvar conjunto
              </Button>
            )}
          </div>
        </header>

        {active ? (
          <div className={styles.workspace}>
            <div className={styles.editorColumn}>
              <div className={styles.phaseMeta}>
                <span
                  className={styles.kindChip}
                  style={cssVars({ '--kind-color': KIND_META[active.kind].color })}
                >
                  {KIND_META[active.kind].label}
                </span>
                <span className={styles.position}>
                  Fase {activeIndex} de {phases.length}
                </span>
                {active.fromAI && (
                  <span className={styles.aiChip}>
                    <Icon.Sparkle size={13} />
                    Gerada com IA
                  </span>
                )}
                {active.originCommunityPhaseId && (
                  <span className={styles.communityChip}>
                    <Icon.Globe size={13} />
                    Comunidade
                  </span>
                )}
              </div>

              <PhaseForm
                phase={active}
                onChange={patchActive}
                aiUsage={aiUsage}
                onUsageChange={setAiUsage}
                pendingQuizSuggestions={pendingQuizSuggestions[active.id] ?? null}
                onPendingQuizSuggestionsChange={(pending) =>
                  setPhaseQuizSuggestions(active.id, pending)
                }
                limits={limits}
                errors={active ? validationErrors[active.id] : null}
              />
            </div>

            <button
              type="button"
              className={styles.settingsToggle}
              onClick={() => setSettingsOpen((open) => !open)}
              title={settingsOpen ? 'Fechar configurações' : 'Abrir configurações'}
              aria-expanded={settingsOpen}
            >
              <Icon.ChevronRight
                size={14}
                className={cx(styles.toggleArrow, settingsOpen && styles.toggleArrowOpen)}
              />
            </button>

            {settingsOpen && (
              <PhaseSettings
                phase={active}
                onChange={patchActive}
                onApplyToAll={handleApplySettingToAll}
                aiUsage={aiUsage}
                onUsageChange={setAiUsage}
                onPendingVariationsChange={setPendingVariationsGen}
              />
            )}
          </div>
        ) : (
          <div className={styles.emptyState}>
            <span className={styles.emptyIcon}>
              <Icon.Grid size={28} />
            </span>
            <h2 className={styles.emptyTitle}>Comece adicionando a primeira fase</h2>
            <p className={styles.emptyText}>
              Escolha o tipo de desafio e crie manualmente, com aceleração de IA ou importe da
              comunidade.
            </p>
            <div className={styles.emptyActions}>
              <Button size="lg" onClick={() => setAddOpen(true)}>
                Adicionar fase
              </Button>
              <Button
                size="lg"
                variant="secondary"
                icon={<Icon.Globe size={18} />}
                onClick={() => setBrowseOpen(true)}
              >
                Procurar fases
              </Button>
            </div>
          </div>
        )}
      </div>

      {addOpen && (
        <AddPhaseModal
          onAdd={addPhase}
          onDiscardPhase={removePhase}
          onGeneratePhase={handleGeneratePhase}
          onClose={() => setAddOpen(false)}
          challengeDefaults={challengeDefaults}
          aiUsage={aiUsage}
          onUsageChange={setAiUsage}
          initialPendingGeneration={pendingPhaseGen}
          onPendingGenerationChange={setPendingPhaseGen}
        />
      )}

      {browseOpen && (
        <BrowseCommunityPhasesModal
          existingOriginIds={
            new Set(
              phases
                .map((phase) => phase.originCommunityPhaseId)
                .filter((id): id is string => Boolean(id)),
            )
          }
          onAddPhases={addCommunityPhases}
          onClose={() => setBrowseOpen(false)}
        />
      )}

      {pendingVariationsGen && (
        <VariationsReviewModal
          result={pendingVariationsGen.result}
          sourcePhaseName={pendingVariationsGen.sourcePhaseName}
          initialSelectedIds={pendingVariationsGen.selectedIds}
          onSelectedIdsChange={(selectedIds) =>
            setPendingVariationsGen((prev) => (prev ? { ...prev, selectedIds } : null))
          }
          onAccept={(selected) => {
            insertPhasesAfter(pendingVariationsGen.sourcePhaseId, selected);
            setPendingVariationsGen(null);
          }}
          onClose={() => setPendingVariationsGen(null)}
        />
      )}

      {simulateOpen && (
        <PhaseSimulationModal
          open={simulateOpen}
          phases={phases}
          activePhaseId={activeId}
          onClose={() => setSimulateOpen(false)}
        />
      )}

      {deleteDialogOpen && (
        <Dialog
          open
          title="Excluir conjunto"
          onClose={() => {
            if (!isDeleting) setDeleteDialogOpen(false);
          }}
          actions={
            <>
              <Button
                variant="secondary"
                onClick={() => setDeleteDialogOpen(false)}
                disabled={isDeleting}
              >
                Cancelar
              </Button>
              <Button
                variant="danger"
                onClick={handleDelete}
                disabled={isDeleting}
              >
                {isDeleting ? 'Excluindo...' : 'Excluir'}
              </Button>
            </>
          }
        >
          <p className={styles.dialogText}>
            O conjunto sai da sua biblioteca e não pode ser recuperado. As partidas já jogadas não mudam — a fila guarda uma cópia das fases.
          </p>
        </Dialog>
      )}

      {deleteError && (
        <ToastViewport>
          <Toast
            tone="danger"
            title="Erro ao excluir"
            message={deleteError}
            onClose={() => setDeleteError(null)}
          />
        </ToastViewport>
      )}

      {saveError && (
        <ToastViewport>
          <Toast
            tone="danger"
            title="Erro ao salvar"
            message={saveError}
            onClose={() => setSaveError(null)}
          />
        </ToastViewport>
      )}
    </div>
  );
}
