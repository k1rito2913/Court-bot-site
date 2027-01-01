-- Формы: конструктор вопросов, ответы и изображения из ответов.
CREATE TABLE "servers"."forms" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "fields" JSONB NOT NULL DEFAULT '[]',
    "notify_channel_id" TEXT,
    "notify_webhook_url" TEXT,
    "notify_text" TEXT,
    "notify_mentions" JSONB NOT NULL DEFAULT '[]',
    "forum_channel_id" TEXT,
    "forum_webhook_url" TEXT,
    "forum_text" TEXT,
    "forum_mentions" JSONB NOT NULL DEFAULT '[]',
    "allow_anonymous" BOOLEAN NOT NULL DEFAULT false,
    "blocked_discord_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "forms_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "servers"."form_responses" (
    "id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "user_id" UUID,
    "author_discord_id" TEXT,
    "author_name" TEXT,
    "answers" JSONB NOT NULL DEFAULT '[]',
    "delivery_status" TEXT NOT NULL DEFAULT 'NONE',
    "delivery" JSONB NOT NULL DEFAULT '{}',
    "ip_address" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "form_responses_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "servers"."form_uploads" (
    "id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "response_id" UUID,
    "mime_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "bytes" BYTEA NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "form_uploads_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "forms_slug_key" ON "servers"."forms"("slug");
CREATE INDEX "forms_server_id_created_at_idx" ON "servers"."forms"("server_id", "created_at");
CREATE INDEX "form_responses_form_id_created_at_idx" ON "servers"."form_responses"("form_id", "created_at");
CREATE INDEX "form_uploads_response_id_idx" ON "servers"."form_uploads"("response_id");
CREATE INDEX "form_uploads_form_id_created_at_idx" ON "servers"."form_uploads"("form_id", "created_at");

ALTER TABLE "servers"."forms" ADD CONSTRAINT "forms_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "servers"."form_responses" ADD CONSTRAINT "form_responses_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "servers"."forms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "servers"."form_responses" ADD CONSTRAINT "form_responses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "servers"."form_uploads" ADD CONSTRAINT "form_uploads_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "servers"."forms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "servers"."form_uploads" ADD CONSTRAINT "form_uploads_response_id_fkey" FOREIGN KEY ("response_id") REFERENCES "servers"."form_responses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
