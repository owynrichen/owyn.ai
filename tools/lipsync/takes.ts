// Owyn's expressions video: when he performs what.
/** what he called each one, and when he held it (s): after the name, before the next one */
export const TAKES: Array<[string, number, number, string?]> = [
  ['warm smile', 2.4, 5.7], ['polite smile', 7.2, 10], ['amused', 12.6, 15.4, 'laughing before it'], ['big grin', 16.8, 19.5],
  ['interested', 21.4, 24.7], ['thinking', 28.9, 30.3, 'take interrupted: only its end counts, timing unknown'], ['considering', 31.4, 34.9],
  ['skeptical', 35.8, 38.4], ['confused', 40, 42.5], ['sad', 43.3, 46.6], ['sheepish', 47.7, 51.4], ['proud', 52.5, 55.8],
  ['determined', 58.5, 61.1], ['encouraging listener', 64.8, 68.6], ['nostalgic', 70, 75], ['agreement', 77.3, 78.8], ['gentle disagreement', 82.6, 86.3],
];

/** his names for them -> src/expressions.json */
export const TAKE_IDS: Record<string, string> = {
  'warm smile': 'warm', 'polite smile': 'polite', amused: 'amused', 'big grin': 'grin', interested: 'interested', thinking: 'thinking', considering: 'considering',
  skeptical: 'skeptical', confused: 'confused', sad: 'sad', sheepish: 'sheepish', proud: 'proud', determined: 'determined', 'encouraging listener': 'listener',
  nostalgic: 'nostalgic', agreement: 'agree', 'gentle disagreement': 'disagree',
};
