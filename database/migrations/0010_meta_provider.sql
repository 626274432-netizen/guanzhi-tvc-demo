ALTER TABLE generation_tasks DROP CONSTRAINT generation_tasks_provider_check;
ALTER TABLE generation_tasks ADD CONSTRAINT generation_tasks_provider_check CHECK(provider IN ('mock','minimax-official','guanzhi-meta'));
