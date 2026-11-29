'use strict';
// XP nécessaire pour atteindre le niveau n : 50·n·(n-1)  (niv.2 = 100, niv.3 = 300, niv.4 = 600…)
function xpForLevel(n) {
  return 50 * n * (n - 1);
}
function levelForXp(xp) {
  let n = 1;
  while (xpForLevel(n + 1) <= xp) n++;
  return n;
}
module.exports = { xpForLevel, levelForXp };
