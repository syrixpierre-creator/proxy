'use strict';
const config = require('../config');

// Jour virtuel n° = floor(temps / durée d'un jour virtuel). Semaine = 7 jours virtuels.
function dayIndex(now = Date.now()) {
  return Math.floor(now / config.virtualDayMs);
}
function dayKey(now = Date.now()) {
  return `D${dayIndex(now)}`;
}
function weekKey(now = Date.now()) {
  return `W${Math.floor(dayIndex(now) / 7)}`;
}
function periodKey(cadence, now = Date.now()) {
  return cadence === 'weekly' ? weekKey(now) : dayKey(now);
}
function dayStart(now = Date.now()) {
  return new Date(dayIndex(now) * config.virtualDayMs);
}
function nextDayStart(now = Date.now()) {
  return new Date((dayIndex(now) + 1) * config.virtualDayMs);
}
function nextWeekStart(now = Date.now()) {
  return new Date((Math.floor(dayIndex(now) / 7) + 1) * 7 * config.virtualDayMs);
}
// 1 année virtuelle = 30 jours virtuels ; tout citoyen arrive à 18 ans.
const START_AGE = 18;
const VIRTUAL_DAYS_PER_YEAR = 30;
function virtualAge(createdAt, now = Date.now()) {
  const days = Math.floor((now - new Date(createdAt).getTime()) / config.virtualDayMs);
  return START_AGE + Math.floor(Math.max(0, days) / VIRTUAL_DAYS_PER_YEAR);
}

module.exports = { dayIndex, dayKey, weekKey, periodKey, dayStart, nextDayStart, nextWeekStart, virtualAge };
