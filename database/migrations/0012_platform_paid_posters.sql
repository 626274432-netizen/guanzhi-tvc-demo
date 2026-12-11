-- Image 2 海报任务由平台承担上游费用。旧任务的预留和结算记录保持原样。
ALTER TABLE poster_tasks DROP CONSTRAINT poster_tasks_reserved_units_check;
ALTER TABLE poster_tasks ADD CONSTRAINT poster_tasks_reserved_units_check
  CHECK (reserved_units >= 0);
