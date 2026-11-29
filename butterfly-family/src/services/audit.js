'use strict';
async function log(client, { actorType, actorId = null, action, targetType = null, targetId = null,
  before = null, after = null, reason = null, ledgerTxId = null }) {
  await client.query(
    `INSERT INTO audit_logs(actor_type, actor_id, action, target_type, target_id, before_value, after_value, reason, ledger_tx_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [actorType, actorId, action, targetType, targetId === null ? null : String(targetId),
      before === null ? null : JSON.stringify(before), after === null ? null : JSON.stringify(after), reason, ledgerTxId]);
}
module.exports = { log };
