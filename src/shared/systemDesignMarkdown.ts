import type { SystemDesignDocument } from './types.ts';

function escapeTableCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

export function getSystemDesignMarkdownFilename(doc: SystemDesignDocument): string {
  const padded = String(doc.week).padStart(2, '0');
  const safeSlug = doc.slug.replace(/[^a-z0-9-]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
  return `system-design-semaine-${padded}-${safeSlug || 'module'}.md`;
}

export function formatSystemDesignMarkdown(doc: SystemDesignDocument): string {
  const lines: string[] = [];
  const createdDate = new Date(doc.createdAt).toISOString().slice(0, 10);

  lines.push(`# Semaine ${doc.week} — ${doc.title}`);
  lines.push('');
  lines.push(`> ${doc.subtitle}`);
  lines.push('');
  lines.push(
    `**Phase :** ${doc.phase} · **Lecture estimée :** ${doc.estimatedReadMinutes} min · **Généré le :** ${createdDate}`,
  );
  if (doc.focusNote && doc.focusNote.trim().length > 0) {
    lines.push(`**Angle choisi :** ${doc.focusNote.trim()}`);
  }
  lines.push('');
  lines.push(doc.summary);
  lines.push('');

  lines.push('## 01. Concepts fondamentaux');
  lines.push('');
  for (const concept of doc.concepts) {
    lines.push(`### ${concept.name}`);
    lines.push('');
    lines.push(`**Problème résolu :** ${concept.problemSolved}`);
    lines.push('');
    lines.push(concept.explanation);
    lines.push('');
    lines.push(`*Point clé :* ${concept.keyTakeaway}`);
    lines.push('');
  }

  lines.push('## 02. Analyse et comparaison des alternatives');
  lines.push('');
  lines.push('| Option | Forces | Compromis | Quand ne PAS l’utiliser | Impact coût |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const alt of doc.alternatives) {
    lines.push(
      `| ${escapeTableCell(alt.option)} | ${escapeTableCell(alt.strengths)} | ${escapeTableCell(alt.tradeOffs)} | ${escapeTableCell(alt.whenNotToUse)} | ${escapeTableCell(alt.costImpact)} |`,
    );
  }
  lines.push('');

  lines.push('## 03. Architecture et diagrammes ASCII');
  lines.push('');
  for (const diagram of doc.diagrams) {
    lines.push(`### ${diagram.title}`);
    lines.push('');
    lines.push('```text');
    lines.push(diagram.ascii.trimEnd());
    lines.push('```');
    lines.push('');
    lines.push(`*${diagram.caption}*`);
    lines.push('');
  }

  lines.push(`## 04. Conception de la solution — ${doc.designWalkthrough.scenarioTitle}`);
  lines.push('');
  lines.push('### Exigences fonctionnelles');
  for (const item of doc.designWalkthrough.functionalRequirements) {
    lines.push(`- ${item}`);
  }
  lines.push('');

  lines.push('### Exigences non fonctionnelles');
  for (const item of doc.designWalkthrough.nonFunctionalRequirements) {
    lines.push(`- ${item}`);
  }
  lines.push('');

  lines.push('### Estimations de capacité');
  for (const item of doc.designWalkthrough.capacityEstimation) {
    lines.push(`- ${item}`);
  }
  lines.push('');

  lines.push('### Étapes d’architecture');
  doc.designWalkthrough.architectureSteps.forEach((step, idx) => {
    lines.push(`${idx + 1}. ${step}`);
  });
  lines.push('');

  lines.push('### Contrats d’API et modèle de données');
  for (const item of doc.designWalkthrough.apiAndDataModel) {
    lines.push(`- ${item}`);
  }
  lines.push('');

  lines.push('## 05. Exercice pratique et livrable');
  lines.push('');
  lines.push(doc.practiceAndDeliverable.exercisePrompt);
  lines.push('');
  lines.push(`**Livrable attendu :** ${doc.practiceAndDeliverable.deliverableSummary}`);
  lines.push('');
  for (const item of doc.practiceAndDeliverable.deliverableItems) {
    lines.push(`- ${item}`);
  }
  lines.push('');
  lines.push('### Checklist de validation');
  for (const check of doc.practiceAndDeliverable.checklist) {
    lines.push(`- [ ] ${check}`);
  }
  lines.push('');

  lines.push('## 06. Risques, pannes et résilience');
  lines.push('');
  for (const risk of doc.risksAndFailures) {
    lines.push(`### ${risk.scenario}`);
    lines.push(`- **Impact :** ${risk.impact}`);
    lines.push(`- **Mitigation :** ${risk.mitigation}`);
    lines.push('');
  }

  lines.push('## 07. Grille d’évaluation');
  lines.push('');
  lines.push('| Critère | Poids | Questions d’auto-évaluation | Signal d’alerte |');
  lines.push('| --- | ---: | --- | --- |');
  for (const row of doc.rubric) {
    const questions = row.selfCheckQuestions.join(' / ');
    lines.push(
      `| ${escapeTableCell(row.criterion)} | ${row.weightPercent} % | ${escapeTableCell(questions)} | ${escapeTableCell(row.redFlag)} |`,
    );
  }
  lines.push('');

  if (doc.interviewProcess.length > 0) {
    lines.push('## 08. Défense en entretien (10 étapes)');
    lines.push('');
    doc.interviewProcess.forEach((step, idx) => {
      lines.push(`${idx + 1}. ${step}`);
    });
    lines.push('');
  }

  return lines.join('\n');
}
