CREATE TABLE advisor_chats (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id),
 title text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX advisor_chats_owner ON advisor_chats(owner_id,updated_at DESC);
CREATE TABLE advisor_turns (
 id uuid PRIMARY KEY, chat_id uuid NOT NULL REFERENCES advisor_chats(id) ON DELETE CASCADE,
 request_key text NOT NULL, request_hash text NOT NULL, input jsonb NOT NULL,
 state text NOT NULL CHECK(state IN ('running','succeeded','failed')), result jsonb,
 model text NOT NULL, usage jsonb, estimated_cost_yuan numeric(14,8), error_code text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(chat_id,request_key)
);
CREATE INDEX advisor_turns_chat ON advisor_turns(chat_id,created_at);
