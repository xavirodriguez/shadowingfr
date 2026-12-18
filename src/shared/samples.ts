export interface SamplePassage {
  id: string;
  title: string;
  category: string;
  sourceText: string;
}

export const SAMPLE_PASSAGES: SamplePassage[] = [
  {
    id: 'cafe-parisien',
    title: 'Un matin au café parisien',
    category: 'Everyday dialogue',
    sourceText: `À 8 h 30, Mme Martin pousse la porte du petit café de la rue Mouffetard. La salle sent déjà le croissant chaud et le café fraîchement moulu.
« Bonjour Monsieur ! Prenez-vous votre espresso habituel ? » demande le serveur avec un grand sourire.
« Oui, merci beaucoup, et je prendrai aussi une tartine avec un peu de confiture d'abricots » répond-elle en s'installant près de la fenêtre.
Dehors, les habitants du quartier avancent vite sous le ciel clair d'automne. Elle ouvre son journal, tourne les pages doucement et savoure ce moment tranquille avant le début de sa journée de travail.`,
  },
  {
    id: 'bulletin-chiffres',
    title: 'Bulletin météo et vie pratique',
    category: 'Numbers & dates',
    sourceText: `Voici les prévisions pour le 03/05/2024 à Lyon et dans toute la région. Ce matin, les températures restent fraîches, avec env. 12,5 °C au lever du jour ; toutefois, le soleil reviendra vers 14 h 00.
La mairie rappelle que le marché du bd. Saint-Germain ouvrira ses portes à 9 h 15. Le prix moyen des fruits locaux baisse de 15 %, soit environ 4,50 € le kilo pour les pommes de saison.
Pour plus d'informations, consultez le chap. 2 du guide municipal ou appelez le standard au N° 18, disponible toute la journée pour les habitants.`,
  },
  {
    id: 'promenade-seine',
    title: 'Promenade le long de la Seine',
    category: 'Literary prose',
    sourceText: `En fin d'après-midi, la lumière dorée descend lentement sur les quais de la Seine, transformant les façades anciennes en un décor paisible et chaleureux. Les bouquinistes referment leurs boîtes vertes l'une après l'autre ; certains passants s'arrêtent encore pour feuilleter un roman oublié, tandis que les péniches glissent sans bruit sous les arches de pierre.
Plus loin, près du pont Neuf, un musicien accorde sa guitare et joue une mélodie douce qui accompagne les conversations du soir. On prend le temps de respirer, d'observer la ville et d'écouter la langue vivante autour de soi.`,
  },
];
