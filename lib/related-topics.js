"use strict";
// Related topics (growth plan L15, 2026-12-06): every topic page and picture page links
// to 4–6 topics from the same theme instead of the full list of ~70 topics. The hub
// keeps the full list. Within a theme each topic links to the next six (wrapping), so
// every topic receives the same number of related links.

// Theme groups, in link order. A topic may appear in only one group.
const GROUPS = [
  ["cat", "dog", "bunny", "horse", "hedgehog", "farmanimals", "cow", "pig"],
  ["lion", "tiger", "elephant", "giraffe", "monkey", "panda", "bear", "koala", "fox", "dinosaur"],
  ["fish", "dolphin", "shark", "turtle", "octopus", "seaanimals", "penguin", "frog"],
  ["butterfly", "ladybug", "bird", "owl", "flowers", "rainbow", "spring", "easter", "childrensday"],
  ["car", "truck", "firetruck", "policecar", "tractor", "excavator", "train", "motorcycle", "airplane", "helicopter", "ship", "rocket"],
  ["dragon", "unicorn", "princess", "mermaid", "fairy", "castle", "pirate", "robot", "ballerina", "carnival", "ramadan"],
  ["mandala", "heart", "valentine", "cake", "icecream", "house", "soccer"],
  ["weihnachten", "christmastree", "santa", "reindeer", "nikolaus", "adventskalender", "christmasangel", "christmasstar", "gingerbread", "winter", "schneemann", "winteranimals"],
  ["schultuete", "einschulung"],
];
// Where to top up when a theme has fewer than MIN topics in a language.
const FALLBACK = [[1, 3], [0, 3], [3, 0], [2, 0], [5, 0], [4, 6], [3, 5], [1, 6], [6, 5]];
const MIN = 4, MAX = 6;

const groupOf = new Map();
GROUPS.forEach((g, i) => g.forEach((id) => groupOf.set(id, i)));

/**
 * Related topic ids for `topic` among `available` (ids that have a page in this
 * language, in any order). Unknown topics fall back to the first 6 available.
 */
function relatedTopics(topic, available) {
  const ok = new Set(available);
  ok.delete(topic);
  const gi = groupOf.get(topic);
  if (gi === undefined) return [...ok].slice(0, MAX);
  const g = GROUPS[gi];
  const at = g.indexOf(topic);
  const out = [];
  for (let k = 1; k < g.length && out.length < MAX; k++) {
    const id = g[(at + k) % g.length];
    if (ok.has(id)) out.push(id);
  }
  for (const fi of FALLBACK[gi]) {
    if (out.length >= MIN) break;
    for (const id of GROUPS[fi]) {
      if (out.length >= MIN) break;
      if (ok.has(id) && !out.includes(id)) out.push(id);
    }
  }
  return out;
}

module.exports = { GROUPS, relatedTopics, MIN, MAX };
