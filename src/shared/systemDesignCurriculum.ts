export interface CurriculumPhase {
  id: string;
  roman: string;
  title: string;
}

export interface CurriculumModule {
  week: number;
  slug: string;
  phaseId: string;
  phaseLabel: string;
  title: string;
  objective: string;
  topics: string[];
  practice: string;
  deliverable: string;
  isCapstone?: boolean;
  functionalRequirements?: string[];
  nonFunctionalRequirements?: string[];
  capstoneDeliverables?: string[];
}

export interface RubricWeight {
  criterion: string;
  weightPercent: number;
  focus: string;
}

export const SYSTEM_DESIGN_PHASES: CurriculumPhase[] = [
  { id: 'phase-1', roman: 'Phase I', title: 'Fondamentaux de communication et réseaux' },
  { id: 'phase-2', roman: 'Phase II', title: 'Stockage et performance' },
  { id: 'phase-3', roman: 'Phase III', title: 'Scalabilité et traitement distribué' },
  { id: 'phase-4', roman: 'Phase IV', title: 'Architecture backend moderne' },
  { id: 'phase-5', roman: 'Phase V', title: 'Sécurité et opérations' },
  { id: 'phase-6', roman: 'Phase VI', title: 'Intégration' },
];

export const SYSTEM_DESIGN_OBJECTIVES: string[] = [
  'Analyser les exigences fonctionnelles et non fonctionnelles d’un système.',
  'Concevoir des architectures backend et distribuées.',
  'Identifier les goulots d’étranglement et anticiper les limites de scalabilité.',
  'Choisir les mécanismes de communication et de stockage adaptés.',
  'Gérer la concurrence, la cohérence, la disponibilité et la tolérance aux pannes.',
  'Concevoir des systèmes sécurisés et observables.',
  'Justifier chaque décision architecturale par ses avantages, compromis et coûts.',
  'Défendre une proposition d’architecture lors d’un entretien de System Design.',
];

export const SYSTEM_DESIGN_METHODOLOGY: Array<{ stage: string; description: string }> = [
  { stage: 'Concepts', description: 'Comprendre quel problème concret résout chaque technologie ou patron.' },
  { stage: 'Analyse', description: 'Étudier le fonctionnement interne et comparer les alternatives.' },
  { stage: 'Conception', description: 'Résoudre un problème architectural précis et chiffré.' },
  { stage: 'Pratique', description: 'Documenter une solution défendable ou réaliser une preuve de concept.' },
];

export const SYSTEM_DESIGN_RUBRIC_WEIGHTS: RubricWeight[] = [
  { criterion: 'Compréhension des concepts', weightPercent: 20, focus: 'Clarté des principes fondamentaux' },
  { criterion: 'Comparaison des alternatives', weightPercent: 20, focus: 'Compromis explicites et cas d’exclusion' },
  { criterion: 'Conception de la solution', weightPercent: 30, focus: 'Cohérence bout en bout et simplicité' },
  { criterion: 'Identification des risques et pannes', weightPercent: 20, focus: 'Résilience et modes de dégradation' },
  { criterion: 'Justification des décisions', weightPercent: 10, focus: 'Coûts, complexité et sobriété' },
];

export const SYSTEM_DESIGN_INTERVIEW_STEPS: string[] = [
  'Clarifier les exigences fonctionnelles.',
  'Définir les exigences non fonctionnelles.',
  'Estimer le trafic, le stockage et la capacité.',
  'Concevoir l’architecture de haut niveau.',
  'Définir les APIs et le modèle de données.',
  'Identifier les goulots d’étranglement.',
  'Concevoir la scalabilité et la tolérance aux pannes.',
  'Intégrer la sécurité et l’observabilité.',
  'Évaluer les coûts et les compromis.',
  'Défendre l’architecture et ses alternatives.',
];

export const SYSTEM_DESIGN_MODULES: CurriculumModule[] = [
  {
    week: 1,
    slug: 'networking-fundamentals',
    phaseId: 'phase-1',
    phaseLabel: 'Phase I · Réseaux',
    title: 'Networking Fundamentals',
    objective: 'Comprendre comment les composants d’un système communiquent sur le réseau.',
    topics: [
      'Modèle client-serveur',
      'IP, ports et DNS',
      'HTTP et HTTPS',
      'TCP face à UDP',
      'TLS et certificats',
      'Latence, throughput, bandwidth et packet loss',
      'Connexions persistantes et établissement de connexions',
    ],
    practice:
      'Représenter le parcours complet d’une requête depuis un navigateur jusqu’au serveur et identifier précisément où la latence est introduite.',
    deliverable: 'Diagramme du parcours d’une requête HTTP.',
  },
  {
    week: 2,
    slug: 'api-design-communication',
    phaseId: 'phase-1',
    phaseLabel: 'Phase I · Réseaux',
    title: 'API Design and Communication',
    objective: 'Maîtriser les différentes stratégies de communication entre composants.',
    topics: [
      'REST',
      'RPC (Remote Procedure Call)',
      'gRPC',
      'Polling et long polling',
      'Server-Sent Events (SSE)',
      'WebSockets',
      'Communication synchrone face à asynchrone',
      'JSON, Protocol Buffers et sérialisation',
      'Versionnement d’APIs',
    ],
    practice:
      'Concevoir une API permettant de consulter l’état d’un traitement long et comparer polling, SSE et WebSockets.',
    deliverable: 'Contrat d’API et justification du protocole choisi.',
  },
  {
    week: 3,
    slug: 'object-storage-cdn',
    phaseId: 'phase-2',
    phaseLabel: 'Phase II · Stockage',
    title: 'Object Storage and CDN',
    objective: 'Concevoir des systèmes capables de stocker et distribuer de grands volumes de fichiers.',
    topics: [
      'Object Storage face à File Storage et Block Storage',
      'Buckets, objets et métadonnées',
      'S3 et stockages compatibles',
      'Pre-signed URLs',
      'Multipart uploads',
      'CDN et edge locations',
      'Cache-Control et politiques d’expiration',
      'Distribution d’images, vidéos et fichiers',
      'Invalidation de contenu',
    ],
    practice:
      'Concevoir un système de téléversement et de distribution d’images basé sur un stockage objet et un CDN.',
    deliverable: 'Architecture de stockage et de distribution de contenu.',
  },
  {
    week: 4,
    slug: 'caching-strategies',
    phaseId: 'phase-2',
    phaseLabel: 'Phase II · Stockage',
    title: 'Caching Strategies',
    objective: 'Réduire la latence et la charge pesant sur les systèmes de stockage.',
    topics: [
      'Cache-aside',
      'Read-through et write-through',
      'Write-behind',
      'TTL et politiques d’éviction',
      'LRU et LFU',
      'Redis et Memcached',
      'Invalidation du cache',
      'Cache stampede',
      'Cache penetration',
      'Cohérence du cache',
      'Cache distribué',
    ],
    practice:
      'Concevoir une couche de cache pour un service absorbant des milliers de lectures par seconde.',
    deliverable: 'Stratégie de caching avec politiques d’invalidation et de reprise.',
  },
  {
    week: 5,
    slug: 'database-design-scaling',
    phaseId: 'phase-2',
    phaseLabel: 'Phase II · Stockage',
    title: 'Database Design and Scaling',
    objective: 'Concevoir des bases de données capables de croître sans compromettre l’intégrité des données.',
    topics: [
      'SQL face à NoSQL',
      'Bases relationnelles et orientées documents',
      'Indexation et optimisation de requêtes',
      'Réplication de base de données',
      'Architecture primary-replica',
      'Read replicas',
      'Scalabilité verticale et horizontale',
      'Sharding et partitionnement',
      'Modèles de cohérence',
      'ACID et BASE',
      'Transactions',
      'Cohérence éventuelle',
      'Database connection pooling',
    ],
    practice:
      'Concevoir la base de données d’une application passant de quelques milliers à plusieurs millions d’utilisateurs.',
    deliverable: 'Modèle de données et stratégie de scalabilité.',
  },
  {
    week: 6,
    slug: 'load-balancing-high-availability',
    phaseId: 'phase-3',
    phaseLabel: 'Phase III · Scalabilité',
    title: 'Load Balancing and High Availability',
    objective: 'Répartir le trafic et éliminer les points uniques de défaillance.',
    topics: [
      'Load balancers L4 et L7',
      'Reverse proxies',
      'Round Robin',
      'Least Connections',
      'Weighted Load Balancing',
      'Health checks',
      'Sticky sessions',
      'Active-active et active-passive',
      'Haute disponibilité',
      'Failover',
      'Scalabilité horizontale et verticale',
      'Auto-scaling',
    ],
    practice:
      'Concevoir une architecture multi-instances avec répartition automatique du trafic et bascule sur panne.',
    deliverable: 'Architecture de haute disponibilité.',
  },
  {
    week: 7,
    slug: 'queues-asynchronous-processing',
    phaseId: 'phase-3',
    phaseLabel: 'Phase III · Scalabilité',
    title: 'Queues and Asynchronous Processing',
    objective: 'Découpler les composants et traiter des tâches lourdes sans bloquer les requêtes utilisateur.',
    topics: [
      'Message queues et message brokers',
      'Producers et consumers',
      'RabbitMQ et Kafka',
      'Pub/Sub',
      'Architecture événementielle',
      'Sémantiques at-most-once, at-least-once et exactly-once',
      'Acquittement de messages (acknowledgment)',
      'Reprises et dead-letter queues (DLQ)',
      'Idempotence',
      'Ordonnancement et partitionnement',
      'Backpressure',
    ],
    practice:
      'Concevoir un pipeline de traitement d’images piloté par une file de tâches asynchrone.',
    deliverable: 'Architecture asynchrone avec gestion des erreurs et des reprises.',
  },
  {
    week: 8,
    slug: 'rate-limiting-resilience',
    phaseId: 'phase-3',
    phaseLabel: 'Phase III · Scalabilité',
    title: 'Rate Limiting and Resilience',
    objective: 'Protéger les systèmes face aux surcharges, aux abus et aux défaillances en cascade.',
    topics: [
      'Rate limiting',
      'Token Bucket',
      'Leaky Bucket',
      'Fixed Window',
      'Sliding Window',
      'Quotas',
      'Throttling',
      'Reprises avec exponential backoff',
      'Timeouts',
      'Circuit Breaker',
      'Bulkheads',
      'Dégradation gracieuse',
      'Idempotency keys',
    ],
    practice:
      'Mettre en place des limites de requêtes par utilisateur et analyser la réaction du système en situation de surcharge.',
    deliverable: 'Stratégie de protection et de résilience.',
  },
  {
    week: 9,
    slug: 'serverless-architecture',
    phaseId: 'phase-4',
    phaseLabel: 'Phase IV · Architecture',
    title: 'Serverless Architecture',
    objective: 'Savoir quand déléguer l’exécution et l’exploitation de l’infrastructure à une plateforme.',
    topics: [
      'Function as a Service (FaaS)',
      'Backend as a Service (BaaS)',
      'AWS Lambda et alternatives',
      'Exécution événementielle',
      'Cold starts',
      'Fonctions sans état (stateless)',
      'Limites d’exécution',
      'Bases de données serverless',
      'Workflows serverless',
      'Modèle de coûts',
      'Serverless face aux conteneurs',
    ],
    practice:
      'Concevoir un flux de traitement de fichiers reposant sur des fonctions serverless.',
    deliverable: 'Architecture serverless avec analyse des coûts et limites.',
  },
  {
    week: 10,
    slug: 'microservices-architecture',
    phaseId: 'phase-4',
    phaseLabel: 'Phase IV · Architecture',
    title: 'Microservices Architecture',
    objective: 'Découper une application en services indépendants sans introduire de complexité superflue.',
    topics: [
      'Monolithe face aux microservices',
      'Monolithe modulaire',
      'Domain-Driven Design (DDD)',
      'Bounded contexts',
      'Frontières de services',
      'Database per service',
      'Service discovery',
      'Communication synchrone et asynchrone',
      'Transactions distribuées',
      'Saga pattern',
      'Cohérence éventuelle',
      'Service mesh',
      'Compromis des microservices',
    ],
    practice:
      'Transformer un backend monolithe en une proposition de services délimités par domaine métier.',
    deliverable: 'Carte des services et de leurs relations.',
  },
  {
    week: 11,
    slug: 'api-gateway-service-communication',
    phaseId: 'phase-4',
    phaseLabel: 'Phase IV · Architecture',
    title: 'API Gateway and Service Communication',
    objective: 'Concevoir le point d’entrée unique et la communication interne d’une architecture distribuée.',
    topics: [
      'API Gateway',
      'Reverse proxy',
      'Routage de requêtes',
      'Composition d’APIs',
      'Authentification et autorisation au gateway',
      'Service discovery',
      'APIs internes',
      'gRPC',
      'Service mesh',
      'Load balancing inter-services',
      'Versionnement d’APIs',
      'Gateway face au BFF (Backend for Frontend)',
    ],
    practice:
      'Concevoir une API Gateway pour une architecture composée de plusieurs microservices.',
    deliverable: 'Architecture d’entrée et de communication interne.',
  },
  {
    week: 12,
    slug: 'authentication-authorization',
    phaseId: 'phase-5',
    phaseLabel: 'Phase V · Sécurité',
    title: 'Authentication and Authorization',
    objective: 'Protéger les ressources et les identités au sein d’une architecture distribuée.',
    topics: [
      'Authentification face à autorisation',
      'Sessions et cookies',
      'JWT',
      'OAuth 2.0',
      'OpenID Connect',
      'Access tokens et refresh tokens',
      'RBAC et ABAC',
      'Clés API',
      'Hachage des mots de passe',
      'Gestion des secrets',
      'Principe du moindre privilège',
      'Authentification service-à-service',
      'TLS et mTLS',
      'OWASP API Security',
    ],
    practice:
      'Concevoir l’authentification et l’autorisation pour les utilisateurs, administrateurs et services internes.',
    deliverable: 'Modèle d’identité, de permissions et de protection des APIs.',
  },
  {
    week: 13,
    slug: 'observability-monitoring',
    phaseId: 'phase-5',
    phaseLabel: 'Phase V · Sécurité',
    title: 'Observability and Monitoring',
    objective: 'Observer l’état interne d’un système distribué et détecter les anomalies avant l’impact utilisateur.',
    topics: [
      'Logs',
      'Métriques',
      'Traçage distribué',
      'OpenTelemetry',
      'Prometheus et Grafana',
      'Journalisation structurée',
      'Correlation IDs',
      'SLIs, SLOs et SLAs',
      'Error budgets',
      'Alerting',
      'Health checks',
      'Suivi de performance',
      'Gestion des incidents',
      'Analyse de cause racine (RCA)',
    ],
    practice:
      'Instrumenter une application distribuée et diagnostiquer un incident grâce aux logs, métriques et traces.',
    deliverable: 'Tableau de bord d’observabilité et définition des SLOs.',
  },
  {
    week: 14,
    slug: 'system-design-capstone',
    phaseId: 'phase-6',
    phaseLabel: 'Phase VI · Intégration',
    title: 'System Design Capstone',
    objective: 'Concevoir un système multimédia complet et justifier chacune de ses décisions architecturales.',
    topics: [
      'Clarification des exigences et estimation de capacité',
      'Architecture complète de stockage et distribution média',
      'Traitement asynchrone et notifications d’état',
      'Sécurité, permissions et API publique',
      'Résilience, scalabilité horizontale et contrôle des coûts',
      'Observabilité et décisions d’architecture (ADR)',
    ],
    practice:
      'Concevoir et défendre de bout en bout une plateforme de stockage et de distribution de contenu multimédia.',
    deliverable: 'Dossier complet d’architecture prêt pour un entretien System Design.',
    isCapstone: true,
    functionalRequirements: [
      'Inscription et authentification des utilisateurs',
      'Téléversement d’images et de vidéos',
      'Stockage et distribution via CDN',
      'Consultation des métadonnées',
      'Traitement asynchrone des fichiers',
      'Notifications sur l’état de traitement',
      'Gestion des permissions',
      'API publique',
    ],
    nonFunctionalRequirements: [
      'Scalabilité horizontale',
      'Haute disponibilité',
      'Faible latence',
      'Sécurité',
      'Tolérance aux pannes',
      'Observabilité',
      'Maîtrise des coûts',
    ],
    capstoneDeliverables: [
      'Diagramme général d’architecture',
      'Diagrammes de composants et de séquence',
      'Contrats d’API',
      'Modèle de données',
      'Stratégie de caching',
      'Stratégie de scalabilité',
      'Conception des files et du traitement asynchrone',
      'Modèle de sécurité',
      'Plan d’observabilité',
      'Analyse des pannes et décisions d’architecture (ADR)',
    ],
  },
];

export function getCurriculumModuleByWeek(week: number): CurriculumModule | undefined {
  return SYSTEM_DESIGN_MODULES.find((m) => m.week === week);
}
