import type { SimulationPhaseInput } from '@/components/challenge/simulation';
import type { PhaseKind } from '@/lib/types';

/**
 * Mini-partida demonstrativa de 3 fases exibida no Hero da Landing Page.
 * Combina diferentes tipos de desafio e temas visuais, finalizando no Pódio.
 */
export const HERO_DEMO_PHASES: SimulationPhaseInput[] = [
  {
    id: 'landing-hero-quiz',
    kind: 'quiz',
    name: 'Aquecimento · Lógica',
    basePoints: 100,
    pointsMultiplier: 1,
    timeSeconds: 45,
    theme: 'default',
    showFeedbackAnimation: true,
    fromAI: false,
    question:
      'Em uma busca binária sobre uma lista ordenada com 1.024 itens, no máximo quantas comparações são necessárias?',
    options: ['10 comparações', '32 comparações', '128 comparações', '512 comparações'],
    correctIndexes: [0],
    explanation:
      'A cada passo a busca binária divide a lista pela metade: log₂(1024) = 10 comparações no pior caso.',
  },
  {
    id: 'landing-hero-fill',
    kind: 'fill',
    name: 'Conceito-chave · Web & APIs',
    basePoints: 150,
    pointsMultiplier: 1,
    timeSeconds: 45,
    theme: 'emerald',
    showFeedbackAnimation: true,
    fromAI: false,
    question:
      'Em APIs REST, o método ___ atualiza um recurso de forma idempotente, enquanto o status ___ confirma um novo recurso criado.',
    blanks: ['PUT', '201'],
    words: ['PUT', 'POST', '201', '404', 'DELETE'],
    explanation:
      'PUT substitui o estado do recurso de modo idempotente, e 201 Created indica criação concluída com sucesso.',
  },
  {
    id: 'landing-hero-code',
    kind: 'code',
    name: 'Entrevista Técnica · JavaScript',
    basePoints: 200,
    pointsMultiplier: 1.5,
    timeSeconds: 60,
    theme: 'cyberpunk',
    showFeedbackAnimation: true,
    fromAI: false,
    difficulty: 'easy',
    tags: ['Arrays', 'Lógica'],
    question:
      'Implemente `solucao(numeros)` retornando a soma apenas dos números pares presentes na lista.',
    starterCode: [
      'function solucao(numeros) {',
      '  return numeros',
      '    .filter((n) => n % 2 === 0)',
      '    .reduce((soma, n) => soma + n, 0);',
      '}',
      '',
    ].join('\n'),
    testCases: [
      'Entrada: [1, 2, 3, 4, 6]',
      'Saída: 12',
      '',
      'Entrada: [7, 9, 11]',
      'Saída: 0',
    ].join('\n'),
  },
];

/**
 * Fases individuais dedicadas a cada um dos 4 slides da seção "Conheça os tipos de fase".
 */
export const CAROUSEL_DEMO_PHASES: Record<PhaseKind, SimulationPhaseInput> = {
  quiz: {
    id: 'landing-slide-quiz',
    kind: 'quiz',
    name: 'Revisão Rápida · Frações',
    basePoints: 100,
    pointsMultiplier: 1,
    timeSeconds: 30,
    theme: 'default',
    showFeedbackAnimation: true,
    fromAI: false,
    question: 'Qual das frações abaixo é equivalente a 3/4?',
    options: ['6/12', '9/12', '12/20', '15/24'],
    correctIndexes: [1],
    explanation:
      'Multiplicando o numerador e o denominador de 3/4 por 3 obtemos 9/12, preservando a mesma proporção (0,75).',
  },
  code: {
    id: 'landing-slide-code',
    kind: 'code',
    name: 'Desafio de Programação · Palíndromo',
    basePoints: 150,
    pointsMultiplier: 1.5,
    timeSeconds: 60,
    theme: 'cyberpunk',
    showFeedbackAnimation: true,
    fromAI: false,
    difficulty: 'easy',
    tags: ['Strings', 'JS'],
    question:
      'Implemente `solucao(texto)` para retornar `true` quando a palavra lida ao contrário for igual à original.',
    starterCode: [
      'function solucao(texto) {',
      '  const limpo = texto.toLowerCase();',
      "  return limpo === limpo.split('').reverse().join('');",
      '}',
      '',
    ].join('\n'),
    testCases: [
      'Entrada: "radar"',
      'Saída: true',
      '',
      'Entrada: "codex"',
      'Saída: false',
    ].join('\n'),
  },
  text: {
    id: 'landing-slide-text',
    kind: 'text',
    name: 'Raciocínio Aberto · Banco de Dados',
    basePoints: 150,
    pointsMultiplier: 1,
    timeSeconds: 60,
    theme: 'sunset',
    showFeedbackAnimation: true,
    fromAI: false,
    question:
      'Por que um índice acelera consultas de leitura em uma tabela, mas pode deixar inserções mais custosas?',
    placeholder:
      'Ex: O índice evita varrer toda a tabela na busca, porém precisa ser atualizado ao inserir dados...',
    expectedAnswer:
      'O índice cria uma estrutura auxiliar de busca rápida que evita varrer toda a tabela na leitura, mas exige atualização adicional a cada inserção ou escrita.',
    keywords: ['busca', 'tabela', 'leitura', 'atualiz', 'inser', 'escrita', 'varrer', 'estrutura'],
    explanation:
      'A IA avalia se a resposta conecta o ganho de busca direta na leitura ao custo de manutenção do índice nas operações de escrita.',
  },
  fill: {
    id: 'landing-slide-fill',
    kind: 'fill',
    name: 'Fixação de Conceitos · Biologia',
    basePoints: 100,
    pointsMultiplier: 1,
    timeSeconds: 45,
    theme: 'emerald',
    showFeedbackAnimation: true,
    fromAI: false,
    question:
      'Nas células vegetais, a ___ converte energia luminosa em glicose no interior dos ___.',
    blanks: ['fotossíntese', 'cloroplastos'],
    words: ['fotossíntese', 'cloroplastos', 'respiração', 'ribossomos', 'mitocôndrias'],
    explanation:
      'Os cloroplastos abrigam a clorofila, responsável por absorver a luz que impulsiona as reações da fotossíntese.',
  },
};
