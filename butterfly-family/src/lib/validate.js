'use strict';
const { z } = require('zod');
const { AppError } = require('./errors');

const name = z.string().trim().min(1).max(32)
  .regex(/^[\p{L}][\p{L}\p{M}' -]*$/u, 'Lettres, espaces, tirets et apostrophes uniquement');
const pseudonym = z.string().trim().min(3).max(20)
  .regex(/^[\p{L}\p{N}_.-]+$/u, 'Lettres, chiffres, « _ », « . » et « - » uniquement');
const amount = z.coerce.number().int().positive().max(1_000_000_000);

function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) {
    const issue = r.error.issues[0];
    throw new AppError('VALIDATION', `${issue.path.join('.') || 'champ'} : ${issue.message}`, 400);
  }
  return r.data;
}

module.exports = { z, name, pseudonym, amount, parse };
