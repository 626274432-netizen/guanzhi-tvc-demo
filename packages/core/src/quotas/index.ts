import { pool } from "../db";

export async function invitationSummary() {
  const {
    rows: [s],
  } = await pool()
    .query(`SELECT count(*) FILTER(WHERE role='user')::int AS total,
 count(*) FILTER(WHERE role='user' AND status='active')::int AS active,
 count(*) FILTER(WHERE role='user' AND status='suspended')::int AS suspended,
 count(*) FILTER(WHERE role='user' AND real_generation_enabled AND status='active')::int AS enabled,
 (SELECT max_accounts FROM invitation_settings WHERE id=1) AS max_accounts FROM users`);
  return {
    ...s,
    remaining:
      s.max_accounts === null ? null : Math.max(0, s.max_accounts - s.total),
  };
}
