'use strict';
/**
 * Commission Butterfly Family : 20 % des transactions internes éligibles.
 * Règle d'arrondi explicite : arrondi au Star entier le plus proche, les demis arrondis vers le haut.
 *   10 ⭐ -> 2 · 25 ⭐ -> 5 · 13 ⭐ -> 3 (2,6) · 12 ⭐ -> 2 (2,4) · 1 ⭐ -> 0 (0,2)
 * Calcul en entiers uniquement (points de base), jamais en flottants.
 */
function computeCommission(grossStars, rateBps = 2000) {
  if (!Number.isSafeInteger(grossStars) || grossStars < 0) throw new Error('montant invalide');
  if (!Number.isSafeInteger(rateBps) || rateBps < 0 || rateBps > 10000) throw new Error('taux invalide');
  const commission = Math.floor((grossStars * rateBps + 5000) / 10000);
  return { gross: grossStars, rateBps, commission, net: grossStars - commission };
}
module.exports = { computeCommission };
