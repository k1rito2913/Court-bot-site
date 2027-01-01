-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "admin";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "discord";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "moderation";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "payments";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "servers";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "site";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "users";

-- CreateEnum
CREATE TYPE "ChannelKind" AS ENUM ('TEXT', 'FORUM');

-- CreateEnum
CREATE TYPE "StatKind" AS ENUM ('NEUTRAL', 'ACCEPTED', 'RETURNED', 'RESOLVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ApprovalState" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AccessRole" AS ENUM ('DEVELOPER', 'LEADER', 'DEPUTY_LEADER');

-- CreateEnum
CREATE TYPE "CaseProcessingState" AS ENUM ('DISCOVERED', 'PROCESSED', 'UPDATED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AssignmentRole" AS ENUM ('JUDGE', 'SECRETARY', 'ASSISTANT', 'OBSERVER');

-- CreateEnum
CREATE TYPE "DeadlineState" AS ENUM ('PENDING', 'COMPLETED', 'OVERDUE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'PROCESSING', 'SENT', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "ParserRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED', 'SKIPPED_LOCKED');

-- CreateEnum
CREATE TYPE "ParticipantSide" AS ENUM ('PLAINTIFF', 'DEFENDANT', 'PROSECUTOR', 'THIRD_PARTY', 'REPRESENTATIVE', 'OTHER');

-- CreateEnum
CREATE TYPE "FinancialOperationType" AS ENUM ('LEGAL_REHABILITATION', 'PAROLE', 'CLAIM', 'BONUS', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "FinancialOperationStatus" AS ENUM ('POSTED', 'REVERSED');

-- CreateTable
CREATE TABLE "servers"."servers" (
    "id" UUID NOT NULL,
    "discord_guild_id" TEXT NOT NULL,
    "owner_discord_id" TEXT,
    "name" TEXT NOT NULL,
    "icon_url" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'ru',
    "timezone" TEXT NOT NULL DEFAULT 'Europe/Moscow',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "default_deadline_hours" INTEGER NOT NULL DEFAULT 72,
    "deadline_warning_hours" INTEGER NOT NULL DEFAULT 12,
    "deadline_escalation_hours" INTEGER NOT NULL DEFAULT 24,
    "stale_reminder_hours" INTEGER NOT NULL DEFAULT 72,
    "stale_repeat_hours" INTEGER NOT NULL DEFAULT 24,
    "allow_assign_outside_staff" BOOLEAN NOT NULL DEFAULT false,
    "channel_move_lock" BOOLEAN NOT NULL DEFAULT false,
    "locked_category_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "settings" JSONB NOT NULL DEFAULT '{}',
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "servers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users"."users" (
    "id" UUID NOT NULL,
    "discord_user_id" TEXT NOT NULL,
    "is_local_only" BOOLEAN NOT NULL DEFAULT false,
    "username" TEXT NOT NULL,
    "global_name" TEXT,
    "avatar_url" TEXT,
    "is_developer" BOOLEAN NOT NULL DEFAULT false,
    "last_login_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "servers"."server_members" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "display_name" TEXT,
    "forum_username" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_dismissed" BOOLEAN NOT NULL DEFAULT false,
    "deleted_at" TIMESTAMP(3),
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "left_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "passport_number" TEXT,

    CONSTRAINT "server_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "servers"."positions" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "display_options" JSONB NOT NULL DEFAULT '{}',
    "discord_role_id" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "positions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "servers"."position_members" (
    "id" UUID NOT NULL,
    "position_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "assigned_by_id" UUID,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMP(3),

    CONSTRAINT "position_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation"."case_statuses" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '5865F2',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_terminal" BOOLEAN NOT NULL DEFAULT false,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "requires_approval" BOOLEAN NOT NULL DEFAULT false,
    "stat_kind" "StatKind" NOT NULL DEFAULT 'NEUTRAL',
    "ping_role_ids" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "case_statuses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation"."document_types" (
    "id" UUID NOT NULL,
    "server_id" UUID,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '99AAB5',
    "patterns" JSONB NOT NULL DEFAULT '[]',
    "priority" INTEGER NOT NULL DEFAULT 100,
    "starts_deadline" BOOLEAN NOT NULL DEFAULT false,
    "closes_deadline" BOOLEAN NOT NULL DEFAULT false,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "document_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation"."status_approvals" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "status_id" UUID NOT NULL,
    "state" "ApprovalState" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID NOT NULL,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "channel_id" TEXT,
    "message_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "status_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "discord"."role_bindings" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "role_ids" TEXT[],
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "role_bindings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation"."stats_reports" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "period_from" TIMESTAMP(3) NOT NULL,
    "period_to" TIMESTAMP(3) NOT NULL,
    "payload" JSONB NOT NULL,
    "published_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_by_id" UUID NOT NULL,
    "unpublished_at" TIMESTAMP(3),

    CONSTRAINT "stats_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation"."cases" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "external_id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status_id" UUID,
    "parser_config_id" UUID,
    "listed_as_case" BOOLEAN NOT NULL DEFAULT true,
    "author_external_name" TEXT,
    "source_created_at" TIMESTAMP(3),
    "discovered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" TIMESTAMP(3),
    "last_judge_reply_at" TIMESTAMP(3),
    "last_party_message_at" TIMESTAMP(3),
    "processing_state" "CaseProcessingState" NOT NULL DEFAULT 'DISCOVERED',
    "last_seen_message_external_id" TEXT,
    "last_seen_page" INTEGER,
    "replies_count" INTEGER NOT NULL DEFAULT 0,
    "is_overdue" BOOLEAN NOT NULL DEFAULT false,
    "status_changed_at" TIMESTAMP(3),
    "stale_reminded_at" TIMESTAMP(3),
    "reminders_muted_until" TIMESTAMP(3),
    "reminders_muted_at" TIMESTAMP(3),
    "reminders_mute_minutes" INTEGER,
    "reminders_muted_by_id" UUID,
    "embed_channel_id" TEXT,
    "embed_message_id" TEXT,
    "is_collegial" BOOLEAN NOT NULL DEFAULT false,
    "hearing_at" TIMESTAMP(3),
    "hearing_place" TEXT,
    "hearing_is_open" BOOLEAN NOT NULL DEFAULT true,
    "hearing_card_channel_id" TEXT,
    "hearing_card_message_id" TEXT,
    "hearing_notice_channel_id" TEXT,
    "hearing_notice_message_id" TEXT,
    "assignment_channel_id" TEXT,
    "assignment_message_id" TEXT,
    "card_suppressed" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation"."case_assignments" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "role" "AssignmentRole" NOT NULL DEFAULT 'JUDGE',
    "is_presiding" BOOLEAN NOT NULL DEFAULT false,
    "active_flag" BOOLEAN DEFAULT true,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unassigned_at" TIMESTAMP(3),
    "assigned_by_id" UUID,
    "reason" TEXT,

    CONSTRAINT "case_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation"."case_participants" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "external_name" TEXT NOT NULL,
    "external_id" TEXT,
    "discord_user_id" TEXT,
    "side" "ParticipantSide" NOT NULL DEFAULT 'OTHER',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "case_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation"."case_messages" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "external_id" TEXT NOT NULL,
    "url" TEXT,
    "author_external_id" TEXT,
    "author_external_name" TEXT NOT NULL,
    "participant_id" UUID,
    "author_member_id" UUID,
    "document_type_id" UUID,
    "content" TEXT NOT NULL,
    "has_attachment" BOOLEAN NOT NULL DEFAULT false,
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "posted_at" TIMESTAMP(3) NOT NULL,
    "discovered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "page_number" INTEGER,

    CONSTRAINT "case_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation"."case_events" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "actor_user_id" UUID,
    "source_message_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "case_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation"."deadlines" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "trigger_event_id" UUID,
    "responsible_member_id" UUID,
    "expected_action" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL,
    "due_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3),
    "completed_by_message_id" UUID,
    "state" "DeadlineState" NOT NULL DEFAULT 'PENDING',
    "escalation_level" INTEGER NOT NULL DEFAULT 0,
    "notified_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deadlines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "discord"."notification_settings" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "channel_id" TEXT,
    "channel_kind" "ChannelKind" NOT NULL DEFAULT 'TEXT',
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "mentions" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "discord"."channel_bindings" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "channel_id" TEXT NOT NULL,
    "channel_kind" "ChannelKind" NOT NULL DEFAULT 'TEXT',
    "message_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "channel_bindings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "discord"."notifications" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "channel_id" TEXT,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "discord_message_id" TEXT,
    "scheduled_for" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processing_at" TIMESTAMP(3),
    "sent_at" TIMESTAMP(3),
    "failed_at" TIMESTAMP(3),
    "correlation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation"."parser_configs" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "adapter" TEXT NOT NULL DEFAULT 'xenforo-html',
    "base_url" TEXT NOT NULL,
    "section_url" TEXT NOT NULL,
    "interval_seconds" INTEGER NOT NULL DEFAULT 300,
    "is_enabled" BOOLEAN NOT NULL DEFAULT false,
    "selectors" JSONB NOT NULL DEFAULT '{}',
    "request_timeout_ms" INTEGER NOT NULL DEFAULT 15000,
    "max_pages" INTEGER NOT NULL DEFAULT 3,
    "include_sticky" BOOLEAN NOT NULL DEFAULT true,
    "add_to_cases" BOOLEAN NOT NULL DEFAULT true,
    "notify_channel_id" TEXT,
    "notify_mentions" JSONB NOT NULL DEFAULT '[]',
    "display_name" TEXT,
    "thread_max_pages" INTEGER NOT NULL DEFAULT 3,
    "user_agent" TEXT,
    "last_run_at" TIMESTAMP(3),
    "last_success_at" TIMESTAMP(3),
    "last_error_at" TIMESTAMP(3),
    "last_error" TEXT,
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "parser_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation"."parser_runs" (
    "id" UUID NOT NULL,
    "parser_config_id" UUID NOT NULL,
    "status" "ParserRunStatus" NOT NULL DEFAULT 'RUNNING',
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "duration_ms" INTEGER,
    "topics_found" INTEGER NOT NULL DEFAULT 0,
    "topics_new" INTEGER NOT NULL DEFAULT 0,
    "topics_skipped" INTEGER NOT NULL DEFAULT 0,
    "messages_new" INTEGER NOT NULL DEFAULT 0,
    "error_text" TEXT,
    "is_manual" BOOLEAN NOT NULL DEFAULT false,
    "triggered_by_id" UUID,

    CONSTRAINT "parser_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin"."permissions" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "AccessRole" NOT NULL,
    "scopes" JSONB NOT NULL DEFAULT '[]',
    "granted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users"."sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "user_agent" TEXT,
    "ip_address" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin"."job_locks" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "locked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_locks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin"."service_heartbeats" (
    "service" TEXT NOT NULL,
    "instance" TEXT NOT NULL DEFAULT '',
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stopped_at" TIMESTAMPTZ(3),
    "details" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "service_heartbeats_pkey" PRIMARY KEY ("service")
);

-- CreateTable
CREATE TABLE "admin"."system_logs" (
    "id" UUID NOT NULL,
    "server_id" UUID,
    "level" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "context" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "system_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin"."audit_logs" (
    "id" UUID NOT NULL,
    "server_id" UUID,
    "actor_id" UUID,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entity_id" TEXT,
    "summary" TEXT,
    "actor_role" TEXT,
    "origin" TEXT NOT NULL DEFAULT 'panel',
    "before" JSONB,
    "after" JSONB,
    "ip_address" TEXT,
    "edited_at" TIMESTAMP(3),
    "edited_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments"."financial_operations" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "type" "FinancialOperationType" NOT NULL,
    "status" "FinancialOperationStatus" NOT NULL DEFAULT 'POSTED',
    "member_id" UUID,
    "amount_total" DECIMAL(14,2) NOT NULL,
    "amount_organization" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "amount_employee" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "organization_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "source" TEXT NOT NULL DEFAULT 'discord',
    "idempotency_key" TEXT NOT NULL,
    "case_id" UUID,
    "rehabilitation_id" UUID,
    "parole_id" UUID,
    "bonus_payout_id" UUID,
    "discord_channel_id" TEXT,
    "discord_message_id" TEXT,
    "comment" TEXT,
    "created_by_id" UUID,
    "reversed_at" TIMESTAMP(3),
    "reversed_by_id" UUID,
    "reversed_reason" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "financial_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation"."legal_rehabilitations" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "employee_nickname" TEXT NOT NULL,
    "subject_nickname" TEXT NOT NULL,
    "subject_passport" TEXT,
    "application_number" TEXT,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "document_url" TEXT,
    "submitted_by_discord_id" TEXT,
    "submitted_by_username" TEXT,
    "interaction_id" TEXT NOT NULL,
    "discord_channel_id" TEXT,
    "discord_thread_id" TEXT,
    "discord_message_id" TEXT,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "legal_rehabilitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation"."paroles" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "employee_nickname" TEXT NOT NULL,
    "subject_nickname" TEXT NOT NULL,
    "subject_passport" TEXT,
    "articles" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "evidence_text" TEXT,
    "evidence_attachments" JSONB NOT NULL DEFAULT '[]',
    "document_url" TEXT,
    "submitted_by_discord_id" TEXT,
    "submitted_by_username" TEXT,
    "interaction_id" TEXT NOT NULL,
    "discord_channel_id" TEXT,
    "discord_thread_id" TEXT,
    "discord_message_id" TEXT,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "paroles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments"."service_prices" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "effective_from" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments"."bonus_payouts" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "fund_amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "comment" TEXT,
    "period_from" TIMESTAMP(3),
    "period_to" TIMESTAMP(3),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unpublished_at" TIMESTAMP(3),

    CONSTRAINT "bonus_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments"."bonus_shares" (
    "id" UUID NOT NULL,
    "payout_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "comment" TEXT,
    "member_nickname" TEXT,
    "member_passport" TEXT,
    "position_name" TEXT,
    "issued_at" TIMESTAMP(3),
    "issued_by_id" UUID,

    CONSTRAINT "bonus_shares_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments"."economy_settings" (
    "server_id" UUID NOT NULL,
    "organization_percent" DECIMAL(5,2) NOT NULL DEFAULT 20,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "rehabilitation_channel_id" TEXT,
    "rehabilitation_forum_id" TEXT,
    "parole_channel_id" TEXT,
    "parole_forum_id" TEXT,
    "rehabilitation_thread_id" TEXT,
    "parole_thread_id" TEXT,
    "kpi_weight_load" DECIMAL(4,3) NOT NULL DEFAULT 0.30,
    "kpi_weight_accept" DECIMAL(4,3) NOT NULL DEFAULT 0.40,
    "kpi_weight_time" DECIMAL(4,3) NOT NULL DEFAULT 0.30,
    "kpi_norm_days" INTEGER NOT NULL DEFAULT 60,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "economy_settings_pkey" PRIMARY KEY ("server_id")
);

-- CreateTable
CREATE TABLE "discord"."discord_artifacts" (
    "id" UUID NOT NULL,
    "server_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "case_id" UUID,
    "entity_id" TEXT,
    "channel_id" TEXT NOT NULL,
    "parent_channel_id" TEXT,
    "message_id" TEXT,
    "thread_id" TEXT,
    "body" JSONB NOT NULL DEFAULT '{}',
    "state" TEXT NOT NULL DEFAULT 'ACTIVE',
    "checked_at" TIMESTAMP(3),
    "restored_from_id" UUID,
    "superseded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "discord_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin"."app_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL DEFAULT '{}',
    "updated_by_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "site"."Profile" (
    "userId" TEXT NOT NULL,
    "position" TEXT NOT NULL DEFAULT '',
    "documentStyle" TEXT NOT NULL DEFAULT 'SUPREME',
    "signatureImage" TEXT,
    "honorable" BOOLEAN NOT NULL DEFAULT false,
    "honorableSeal" TEXT,
    "signerName" TEXT,
    "signerPosition" TEXT,
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Profile_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "site"."Template" (
    "id" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "documentType" TEXT NOT NULL DEFAULT 'Решение суда',
    "style" TEXT NOT NULL DEFAULT 'SUPREME',
    "content" TEXT NOT NULL,
    "posX" DOUBLE PRECISION,
    "posY" DOUBLE PRECISION,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."FlowNode" (
    "id" TEXT NOT NULL,
    "parentId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'GROUP',
    "title" TEXT NOT NULL,
    "color" TEXT,
    "templateId" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "posX" DOUBLE PRECISION,
    "posY" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FlowNode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."FlowEdge" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "sourceHandle" TEXT,
    "targetId" TEXT NOT NULL,
    "targetHandle" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FlowEdge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."Bookmark" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "templateId" TEXT,
    "title" TEXT NOT NULL,
    "style" TEXT NOT NULL DEFAULT 'SUPREME',
    "content" TEXT NOT NULL,
    "documentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Bookmark_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."Document" (
    "id" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "serverId" TEXT,
    "title" TEXT NOT NULL,
    "documentType" TEXT NOT NULL,
    "content" TEXT,
    "style" TEXT NOT NULL DEFAULT 'SUPREME',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "approvalStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "version" INTEGER NOT NULL DEFAULT 1,
    "ownerId" TEXT NOT NULL,
    "ownerName" TEXT NOT NULL DEFAULT '',
    "caseId" TEXT,
    "caseTitle" TEXT,
    "templateId" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "approvedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "documentNumber" TEXT,
    "documentCode" TEXT,
    "shortCode" TEXT,
    "verificationCode" TEXT,
    "filedAt" TIMESTAMP(3),
    "filedBy" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "confidential" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."DocumentRevision" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "style" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."DocumentHistory" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "comment" TEXT,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."Signature" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "signatureText" TEXT NOT NULL DEFAULT '',
    "position" TEXT NOT NULL,
    "signedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "imageUrl" TEXT,
    "hash" TEXT NOT NULL,
    "userId" TEXT,
    "userSignatureId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Signature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."UserSignature" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "mimeType" TEXT NOT NULL,
    "data" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "UserSignature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."Warrant" (
    "id" TEXT NOT NULL,
    "serverId" TEXT,
    "number" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "reason" TEXT NOT NULL DEFAULT '',
    "location" TEXT NOT NULL DEFAULT '',
    "radius" TEXT NOT NULL DEFAULT '',
    "scope" TEXT NOT NULL DEFAULT '',
    "executors" TEXT NOT NULL DEFAULT 'Все силовые органы государственной власти',
    "issuerBody" TEXT NOT NULL DEFAULT 'SC',
    "issuerPosition" TEXT NOT NULL DEFAULT '',
    "expiresAt" TIMESTAMP(3),
    "executedAt" TIMESTAMP(3),
    "issuedBy" TEXT NOT NULL DEFAULT '',
    "issuedById" TEXT,
    "agency" TEXT NOT NULL DEFAULT '',
    "executedBy" TEXT NOT NULL DEFAULT '',
    "executionReport" TEXT NOT NULL DEFAULT '',
    "seizedItems" TEXT NOT NULL DEFAULT '',
    "subjectOffice" TEXT NOT NULL DEFAULT '',
    "duplicateOf" TEXT,
    "extendedUntil" TIMESTAMP(3),
    "caseId" TEXT,
    "caseTitle" TEXT,
    "issuerSignature" TEXT,
    "shortCode" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Warrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."Person" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "aka" TEXT NOT NULL DEFAULT '',
    "photo" TEXT,
    "office" TEXT NOT NULL DEFAULT '',
    "immune" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT NOT NULL DEFAULT '',
    "passport" TEXT NOT NULL DEFAULT '',
    "discordUserId" TEXT,
    "discordName" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."CaseNote" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CaseNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."EvidenceItem" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "exhibit" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "link" TEXT NOT NULL DEFAULT '',
    "heldBy" TEXT NOT NULL DEFAULT 'Канцелярия',
    "status" TEXT NOT NULL DEFAULT 'На хранении',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EvidenceItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."Motion" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "authorId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'FILED',
    "resolution" TEXT NOT NULL DEFAULT '',
    "decidedBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Motion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."CaseParty" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'OTHER',
    "name" TEXT NOT NULL,
    "passport" TEXT NOT NULL DEFAULT '',
    "position" TEXT NOT NULL DEFAULT '',
    "userId" TEXT,
    "discordUserId" TEXT,
    "discordName" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CaseParty_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."CaseBoard" (
    "caseId" TEXT NOT NULL,
    "presidingUserId" TEXT,
    "presidingName" TEXT NOT NULL DEFAULT '',
    "presidingPosition" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CaseBoard_pkey" PRIMARY KEY ("caseId")
);

-- CreateTable
CREATE TABLE "site"."Setting" (
    "id" TEXT NOT NULL DEFAULT 'main',
    "courtName" TEXT NOT NULL DEFAULT 'ВЕРХОВНЫЙ СУД ШТАТА',
    "stateName" TEXT NOT NULL DEFAULT 'ШТАТ САН-АНДРЕАС',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."UploadedImage" (
    "id" TEXT NOT NULL,
    "dir" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "userId" TEXT,
    "mimeType" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UploadedImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."RenderedImage" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "page" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "bytes" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RenderedImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site"."RenderFeed" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "shortCode" TEXT NOT NULL,
    "userName" TEXT NOT NULL DEFAULT '',
    "userDiscordId" TEXT,
    "imageIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "RenderFeed_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "servers_discord_guild_id_key" ON "servers"."servers"("discord_guild_id");

-- CreateIndex
CREATE INDEX "servers_is_active_idx" ON "servers"."servers"("is_active");

-- CreateIndex
CREATE UNIQUE INDEX "users_discord_user_id_key" ON "users"."users"("discord_user_id");

-- CreateIndex
CREATE INDEX "users_username_idx" ON "users"."users"("username");

-- CreateIndex
CREATE INDEX "server_members_server_id_is_active_idx" ON "servers"."server_members"("server_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "server_members_server_id_user_id_key" ON "servers"."server_members"("server_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "server_members_server_id_forum_username_key" ON "servers"."server_members"("server_id", "forum_username");

-- CreateIndex
CREATE INDEX "positions_server_id_sort_order_idx" ON "servers"."positions"("server_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "positions_server_id_name_key" ON "servers"."positions"("server_id", "name");

-- CreateIndex
CREATE INDEX "position_members_member_id_removed_at_idx" ON "servers"."position_members"("member_id", "removed_at");

-- CreateIndex
CREATE UNIQUE INDEX "position_members_position_id_member_id_key" ON "servers"."position_members"("position_id", "member_id");

-- CreateIndex
CREATE INDEX "case_statuses_server_id_sort_order_idx" ON "moderation"."case_statuses"("server_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "case_statuses_server_id_name_key" ON "moderation"."case_statuses"("server_id", "name");

-- CreateIndex
CREATE INDEX "document_types_priority_idx" ON "moderation"."document_types"("priority");

-- CreateIndex
CREATE UNIQUE INDEX "document_types_server_id_key_key" ON "moderation"."document_types"("server_id", "key");

-- CreateIndex
CREATE INDEX "status_approvals_server_id_state_idx" ON "moderation"."status_approvals"("server_id", "state");

-- CreateIndex
CREATE INDEX "status_approvals_case_id_state_idx" ON "moderation"."status_approvals"("case_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "role_bindings_server_id_key_key" ON "discord"."role_bindings"("server_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "stats_reports_slug_key" ON "moderation"."stats_reports"("slug");

-- CreateIndex
CREATE INDEX "stats_reports_server_id_published_at_idx" ON "moderation"."stats_reports"("server_id", "published_at");

-- CreateIndex
CREATE INDEX "cases_assignment_channel_id_idx" ON "moderation"."cases"("assignment_channel_id");

-- CreateIndex
CREATE INDEX "cases_server_id_status_id_idx" ON "moderation"."cases"("server_id", "status_id");

-- CreateIndex
CREATE INDEX "cases_server_id_processing_state_idx" ON "moderation"."cases"("server_id", "processing_state");

-- CreateIndex
CREATE INDEX "cases_server_id_is_overdue_idx" ON "moderation"."cases"("server_id", "is_overdue");

-- CreateIndex
CREATE INDEX "cases_server_id_last_activity_at_idx" ON "moderation"."cases"("server_id", "last_activity_at");

-- CreateIndex
CREATE INDEX "cases_server_id_discovered_at_idx" ON "moderation"."cases"("server_id", "discovered_at");

-- CreateIndex
CREATE UNIQUE INDEX "cases_server_id_external_id_key" ON "moderation"."cases"("server_id", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "cases_server_id_url_key" ON "moderation"."cases"("server_id", "url");

-- CreateIndex
CREATE INDEX "case_assignments_case_id_idx" ON "moderation"."case_assignments"("case_id");

-- CreateIndex
CREATE INDEX "case_assignments_member_id_active_flag_idx" ON "moderation"."case_assignments"("member_id", "active_flag");

-- CreateIndex
CREATE UNIQUE INDEX "case_assignments_case_id_member_id_role_active_flag_key" ON "moderation"."case_assignments"("case_id", "member_id", "role", "active_flag");

-- CreateIndex
CREATE INDEX "case_participants_case_id_idx" ON "moderation"."case_participants"("case_id");

-- CreateIndex
CREATE UNIQUE INDEX "case_participants_case_id_external_name_side_key" ON "moderation"."case_participants"("case_id", "external_name", "side");

-- CreateIndex
CREATE INDEX "case_messages_case_id_posted_at_idx" ON "moderation"."case_messages"("case_id", "posted_at");

-- CreateIndex
CREATE INDEX "case_messages_document_type_id_idx" ON "moderation"."case_messages"("document_type_id");

-- CreateIndex
CREATE INDEX "case_messages_author_member_id_idx" ON "moderation"."case_messages"("author_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "case_messages_case_id_external_id_key" ON "moderation"."case_messages"("case_id", "external_id");

-- CreateIndex
CREATE INDEX "case_events_case_id_created_at_idx" ON "moderation"."case_events"("case_id", "created_at");

-- CreateIndex
CREATE INDEX "case_events_server_id_type_created_at_idx" ON "moderation"."case_events"("server_id", "type", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "case_events_server_id_idempotency_key_key" ON "moderation"."case_events"("server_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "deadlines_state_due_at_idx" ON "moderation"."deadlines"("state", "due_at");

-- CreateIndex
CREATE INDEX "deadlines_server_id_state_idx" ON "moderation"."deadlines"("server_id", "state");

-- CreateIndex
CREATE INDEX "deadlines_responsible_member_id_state_idx" ON "moderation"."deadlines"("responsible_member_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "deadlines_case_id_trigger_event_id_expected_action_key" ON "moderation"."deadlines"("case_id", "trigger_event_id", "expected_action");

-- CreateIndex
CREATE UNIQUE INDEX "notification_settings_server_id_event_type_key" ON "discord"."notification_settings"("server_id", "event_type");

-- CreateIndex
CREATE UNIQUE INDEX "channel_bindings_server_id_key_key" ON "discord"."channel_bindings"("server_id", "key");

-- CreateIndex
CREATE INDEX "notifications_status_scheduled_for_idx" ON "discord"."notifications"("status", "scheduled_for");

-- CreateIndex
CREATE INDEX "notifications_status_processing_at_idx" ON "discord"."notifications"("status", "processing_at");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_server_id_dedupe_key_key" ON "discord"."notifications"("server_id", "dedupe_key");

-- CreateIndex
CREATE INDEX "parser_configs_is_enabled_idx" ON "moderation"."parser_configs"("is_enabled");

-- CreateIndex
CREATE UNIQUE INDEX "parser_configs_server_id_name_key" ON "moderation"."parser_configs"("server_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "parser_configs_server_id_section_url_key" ON "moderation"."parser_configs"("server_id", "section_url");

-- CreateIndex
CREATE INDEX "parser_runs_parser_config_id_started_at_idx" ON "moderation"."parser_runs"("parser_config_id", "started_at");

-- CreateIndex
CREATE INDEX "parser_runs_status_idx" ON "moderation"."parser_runs"("status");

-- CreateIndex
CREATE INDEX "permissions_user_id_idx" ON "admin"."permissions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "permissions_server_id_user_id_key" ON "admin"."permissions"("server_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "users"."sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "users"."sessions"("user_id");

-- CreateIndex
CREATE INDEX "sessions_expires_at_idx" ON "users"."sessions"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "job_locks_key_key" ON "admin"."job_locks"("key");

-- CreateIndex
CREATE INDEX "job_locks_expires_at_idx" ON "admin"."job_locks"("expires_at");

-- CreateIndex
CREATE INDEX "system_logs_created_at_idx" ON "admin"."system_logs"("created_at");

-- CreateIndex
CREATE INDEX "system_logs_level_created_at_idx" ON "admin"."system_logs"("level", "created_at");

-- CreateIndex
CREATE INDEX "system_logs_server_id_created_at_idx" ON "admin"."system_logs"("server_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_server_id_created_at_idx" ON "admin"."audit_logs"("server_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_entity_entity_id_idx" ON "admin"."audit_logs"("entity", "entity_id");

-- CreateIndex
CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "admin"."audit_logs"("actor_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "admin"."audit_logs"("created_at");

-- CreateIndex
CREATE INDEX "financial_operations_server_id_occurred_at_idx" ON "payments"."financial_operations"("server_id", "occurred_at");

-- CreateIndex
CREATE INDEX "financial_operations_server_id_type_occurred_at_idx" ON "payments"."financial_operations"("server_id", "type", "occurred_at");

-- CreateIndex
CREATE INDEX "financial_operations_member_id_occurred_at_idx" ON "payments"."financial_operations"("member_id", "occurred_at");

-- CreateIndex
CREATE INDEX "financial_operations_case_id_idx" ON "payments"."financial_operations"("case_id");

-- CreateIndex
CREATE UNIQUE INDEX "financial_operations_server_id_idempotency_key_key" ON "payments"."financial_operations"("server_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "legal_rehabilitations_server_id_created_at_idx" ON "moderation"."legal_rehabilitations"("server_id", "created_at");

-- CreateIndex
CREATE INDEX "legal_rehabilitations_member_id_created_at_idx" ON "moderation"."legal_rehabilitations"("member_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "legal_rehabilitations_server_id_interaction_id_key" ON "moderation"."legal_rehabilitations"("server_id", "interaction_id");

-- CreateIndex
CREATE INDEX "paroles_server_id_created_at_idx" ON "moderation"."paroles"("server_id", "created_at");

-- CreateIndex
CREATE INDEX "paroles_member_id_created_at_idx" ON "moderation"."paroles"("member_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "paroles_server_id_interaction_id_key" ON "moderation"."paroles"("server_id", "interaction_id");

-- CreateIndex
CREATE INDEX "service_prices_server_id_key_effective_from_idx" ON "payments"."service_prices"("server_id", "key", "effective_from");

-- CreateIndex
CREATE INDEX "bonus_payouts_server_id_created_at_idx" ON "payments"."bonus_payouts"("server_id", "created_at");

-- CreateIndex
CREATE INDEX "bonus_shares_member_id_idx" ON "payments"."bonus_shares"("member_id");

-- CreateIndex
CREATE UNIQUE INDEX "bonus_shares_payout_id_member_id_key" ON "payments"."bonus_shares"("payout_id", "member_id");

-- CreateIndex
CREATE INDEX "discord_artifacts_server_id_created_at_idx" ON "discord"."discord_artifacts"("server_id", "created_at");

-- CreateIndex
CREATE INDEX "discord_artifacts_server_id_slot_idx" ON "discord"."discord_artifacts"("server_id", "slot");

-- CreateIndex
CREATE INDEX "discord_artifacts_case_id_idx" ON "discord"."discord_artifacts"("case_id");

-- CreateIndex
CREATE INDEX "discord_artifacts_message_id_idx" ON "discord"."discord_artifacts"("message_id");

-- CreateIndex
CREATE UNIQUE INDEX "Template_seq_key" ON "site"."Template"("seq");

-- CreateIndex
CREATE INDEX "FlowNode_parentId_idx" ON "site"."FlowNode"("parentId");

-- CreateIndex
CREATE INDEX "FlowEdge_targetId_idx" ON "site"."FlowEdge"("targetId");

-- CreateIndex
CREATE UNIQUE INDEX "FlowEdge_sourceId_sourceHandle_targetId_targetHandle_key" ON "site"."FlowEdge"("sourceId", "sourceHandle", "targetId", "targetHandle");

-- CreateIndex
CREATE INDEX "Bookmark_userId_templateId_idx" ON "site"."Bookmark"("userId", "templateId");

-- CreateIndex
CREATE UNIQUE INDEX "Document_seq_key" ON "site"."Document"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "Document_documentNumber_key" ON "site"."Document"("documentNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Document_shortCode_key" ON "site"."Document"("shortCode");

-- CreateIndex
CREATE UNIQUE INDEX "Document_verificationCode_key" ON "site"."Document"("verificationCode");

-- CreateIndex
CREATE INDEX "Document_ownerId_idx" ON "site"."Document"("ownerId");

-- CreateIndex
CREATE INDEX "Document_caseId_idx" ON "site"."Document"("caseId");

-- CreateIndex
CREATE INDEX "Document_templateId_idx" ON "site"."Document"("templateId");

-- CreateIndex
CREATE INDEX "Document_documentCode_idx" ON "site"."Document"("documentCode");

-- CreateIndex
CREATE INDEX "DocumentRevision_documentId_version_idx" ON "site"."DocumentRevision"("documentId", "version");

-- CreateIndex
CREATE INDEX "Signature_userId_idx" ON "site"."Signature"("userId");

-- CreateIndex
CREATE INDEX "UserSignature_userId_deletedAt_idx" ON "site"."UserSignature"("userId", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Warrant_number_key" ON "site"."Warrant"("number");

-- CreateIndex
CREATE UNIQUE INDEX "Warrant_shortCode_key" ON "site"."Warrant"("shortCode");

-- CreateIndex
CREATE INDEX "Warrant_createdAt_idx" ON "site"."Warrant"("createdAt");

-- CreateIndex
CREATE INDEX "Warrant_status_idx" ON "site"."Warrant"("status");

-- CreateIndex
CREATE INDEX "Person_name_idx" ON "site"."Person"("name");

-- CreateIndex
CREATE INDEX "Person_passport_idx" ON "site"."Person"("passport");

-- CreateIndex
CREATE INDEX "Person_discordUserId_idx" ON "site"."Person"("discordUserId");

-- CreateIndex
CREATE INDEX "CaseNote_caseId_idx" ON "site"."CaseNote"("caseId");

-- CreateIndex
CREATE INDEX "EvidenceItem_caseId_idx" ON "site"."EvidenceItem"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "EvidenceItem_caseId_exhibit_key" ON "site"."EvidenceItem"("caseId", "exhibit");

-- CreateIndex
CREATE INDEX "Motion_caseId_idx" ON "site"."Motion"("caseId");

-- CreateIndex
CREATE INDEX "CaseParty_caseId_idx" ON "site"."CaseParty"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "UploadedImage_dir_name_key" ON "site"."UploadedImage"("dir", "name");

-- CreateIndex
CREATE INDEX "RenderedImage_entity_idx" ON "site"."RenderedImage"("entityType", "entityId", "version", "page");

-- CreateIndex
CREATE INDEX "RenderFeed_pending_idx" ON "site"."RenderFeed"("status", "nextAttemptAt");

-- AddForeignKey
ALTER TABLE "servers"."server_members" ADD CONSTRAINT "server_members_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "servers"."server_members" ADD CONSTRAINT "server_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "servers"."positions" ADD CONSTRAINT "positions_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "servers"."position_members" ADD CONSTRAINT "position_members_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "servers"."positions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "servers"."position_members" ADD CONSTRAINT "position_members_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "servers"."server_members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "servers"."position_members" ADD CONSTRAINT "position_members_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "users"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."case_statuses" ADD CONSTRAINT "case_statuses_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."document_types" ADD CONSTRAINT "document_types_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."status_approvals" ADD CONSTRAINT "status_approvals_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."status_approvals" ADD CONSTRAINT "status_approvals_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "moderation"."cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."status_approvals" ADD CONSTRAINT "status_approvals_status_id_fkey" FOREIGN KEY ("status_id") REFERENCES "moderation"."case_statuses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."status_approvals" ADD CONSTRAINT "status_approvals_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."status_approvals" ADD CONSTRAINT "status_approvals_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discord"."role_bindings" ADD CONSTRAINT "role_bindings_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."stats_reports" ADD CONSTRAINT "stats_reports_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."stats_reports" ADD CONSTRAINT "stats_reports_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "users"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."cases" ADD CONSTRAINT "cases_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."cases" ADD CONSTRAINT "cases_status_id_fkey" FOREIGN KEY ("status_id") REFERENCES "moderation"."case_statuses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."cases" ADD CONSTRAINT "cases_parser_config_id_fkey" FOREIGN KEY ("parser_config_id") REFERENCES "moderation"."parser_configs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."cases" ADD CONSTRAINT "cases_reminders_muted_by_id_fkey" FOREIGN KEY ("reminders_muted_by_id") REFERENCES "users"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."case_assignments" ADD CONSTRAINT "case_assignments_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "moderation"."cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."case_assignments" ADD CONSTRAINT "case_assignments_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "servers"."server_members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."case_assignments" ADD CONSTRAINT "case_assignments_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "users"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."case_participants" ADD CONSTRAINT "case_participants_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "moderation"."cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."case_messages" ADD CONSTRAINT "case_messages_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "moderation"."cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."case_messages" ADD CONSTRAINT "case_messages_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "moderation"."case_participants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."case_messages" ADD CONSTRAINT "case_messages_author_member_id_fkey" FOREIGN KEY ("author_member_id") REFERENCES "servers"."server_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."case_messages" ADD CONSTRAINT "case_messages_document_type_id_fkey" FOREIGN KEY ("document_type_id") REFERENCES "moderation"."document_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."case_events" ADD CONSTRAINT "case_events_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."case_events" ADD CONSTRAINT "case_events_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "moderation"."cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."case_events" ADD CONSTRAINT "case_events_source_message_id_fkey" FOREIGN KEY ("source_message_id") REFERENCES "moderation"."case_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."deadlines" ADD CONSTRAINT "deadlines_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."deadlines" ADD CONSTRAINT "deadlines_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "moderation"."cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."deadlines" ADD CONSTRAINT "deadlines_trigger_event_id_fkey" FOREIGN KEY ("trigger_event_id") REFERENCES "moderation"."case_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."deadlines" ADD CONSTRAINT "deadlines_responsible_member_id_fkey" FOREIGN KEY ("responsible_member_id") REFERENCES "servers"."server_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."deadlines" ADD CONSTRAINT "deadlines_completed_by_message_id_fkey" FOREIGN KEY ("completed_by_message_id") REFERENCES "moderation"."case_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discord"."notification_settings" ADD CONSTRAINT "notification_settings_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discord"."channel_bindings" ADD CONSTRAINT "channel_bindings_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discord"."notifications" ADD CONSTRAINT "notifications_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."parser_configs" ADD CONSTRAINT "parser_configs_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."parser_runs" ADD CONSTRAINT "parser_runs_parser_config_id_fkey" FOREIGN KEY ("parser_config_id") REFERENCES "moderation"."parser_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin"."permissions" ADD CONSTRAINT "permissions_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin"."permissions" ADD CONSTRAINT "permissions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users"."sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin"."system_logs" ADD CONSTRAINT "system_logs_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin"."audit_logs" ADD CONSTRAINT "audit_logs_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin"."audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."financial_operations" ADD CONSTRAINT "financial_operations_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."financial_operations" ADD CONSTRAINT "financial_operations_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "servers"."server_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."financial_operations" ADD CONSTRAINT "financial_operations_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "moderation"."cases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."financial_operations" ADD CONSTRAINT "financial_operations_rehabilitation_id_fkey" FOREIGN KEY ("rehabilitation_id") REFERENCES "moderation"."legal_rehabilitations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."financial_operations" ADD CONSTRAINT "financial_operations_parole_id_fkey" FOREIGN KEY ("parole_id") REFERENCES "moderation"."paroles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."financial_operations" ADD CONSTRAINT "financial_operations_bonus_payout_id_fkey" FOREIGN KEY ("bonus_payout_id") REFERENCES "payments"."bonus_payouts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."financial_operations" ADD CONSTRAINT "financial_operations_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."financial_operations" ADD CONSTRAINT "financial_operations_reversed_by_id_fkey" FOREIGN KEY ("reversed_by_id") REFERENCES "users"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."legal_rehabilitations" ADD CONSTRAINT "legal_rehabilitations_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."legal_rehabilitations" ADD CONSTRAINT "legal_rehabilitations_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "servers"."server_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."paroles" ADD CONSTRAINT "paroles_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation"."paroles" ADD CONSTRAINT "paroles_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "servers"."server_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."service_prices" ADD CONSTRAINT "service_prices_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."service_prices" ADD CONSTRAINT "service_prices_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."bonus_payouts" ADD CONSTRAINT "bonus_payouts_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."bonus_payouts" ADD CONSTRAINT "bonus_payouts_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."bonus_shares" ADD CONSTRAINT "bonus_shares_payout_id_fkey" FOREIGN KEY ("payout_id") REFERENCES "payments"."bonus_payouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."bonus_shares" ADD CONSTRAINT "bonus_shares_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "servers"."server_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."bonus_shares" ADD CONSTRAINT "bonus_shares_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "users"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."economy_settings" ADD CONSTRAINT "economy_settings_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments"."economy_settings" ADD CONSTRAINT "economy_settings_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discord"."discord_artifacts" ADD CONSTRAINT "discord_artifacts_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"."servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site"."FlowNode" ADD CONSTRAINT "FlowNode_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "site"."FlowNode"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site"."FlowNode" ADD CONSTRAINT "FlowNode_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "site"."Template"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site"."FlowEdge" ADD CONSTRAINT "FlowEdge_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "site"."FlowNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site"."FlowEdge" ADD CONSTRAINT "FlowEdge_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "site"."FlowNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site"."Bookmark" ADD CONSTRAINT "Bookmark_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "site"."Template"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site"."Document" ADD CONSTRAINT "Document_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "site"."Template"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site"."DocumentRevision" ADD CONSTRAINT "DocumentRevision_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "site"."Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site"."DocumentHistory" ADD CONSTRAINT "DocumentHistory_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "site"."Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site"."Signature" ADD CONSTRAINT "Signature_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "site"."Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site"."Signature" ADD CONSTRAINT "Signature_userSignatureId_fkey" FOREIGN KEY ("userSignatureId") REFERENCES "site"."UserSignature"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Защиты, которых нет в schema.prisma.

-- Один глобальный тип документа с таким ключом (NULL в UNIQUE не участвует).
CREATE UNIQUE INDEX "document_types_global_key_key" ON "moderation"."document_types" ("key") WHERE "server_id" IS NULL;

-- Один лидер на сервер.
CREATE UNIQUE INDEX "permissions_single_leader_key" ON "admin"."permissions" ("server_id") WHERE "role" = 'LEADER';

-- Одна открытая заявка на обращение.
CREATE UNIQUE INDEX "status_approvals_one_pending_key" ON "moderation"."status_approvals" ("case_id") WHERE "state" = 'PENDING';

-- Одна действующая цена услуги.
CREATE UNIQUE INDEX "service_prices_one_active_key" ON "payments"."service_prices" ("server_id", "key") WHERE "effective_to" IS NULL;

-- Карточка в досье уникальна по имени без регистра и пробелов.
CREATE UNIQUE INDEX "Person_name_normalized_key" ON "site"."Person" (lower(btrim("name")));

-- Поиск восстановлений в журнале.
CREATE INDEX "audit_logs_revert_of_idx" ON "admin"."audit_logs" (("after" ->> 'revertOf')) WHERE "after" ? 'revertOf';

-- Деньги.
ALTER TABLE "payments"."financial_operations"
  ADD CONSTRAINT "financial_operations_amounts_balance" CHECK ("amount_total" = "amount_organization" + "amount_employee"),
  ADD CONSTRAINT "financial_operations_amounts_non_negative" CHECK ("type" = 'ADJUSTMENT' OR ("amount_total" >= 0 AND "amount_organization" >= 0 AND "amount_employee" >= 0)),
  ADD CONSTRAINT "financial_operations_percent_range" CHECK ("organization_percent" BETWEEN 0 AND 100);

ALTER TABLE "payments"."economy_settings"
  ADD CONSTRAINT "economy_settings_percent_range" CHECK ("organization_percent" BETWEEN 0 AND 100);

ALTER TABLE "payments"."bonus_shares"
  ADD CONSTRAINT "bonus_shares_issued_consistent" CHECK (("issued_at" IS NULL) = ("issued_by_id" IS NULL));

-- Сырые запросы пишут таблицы без схемы.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET search_path TO public, users, servers, discord, payments, moderation, admin, site', current_database());
END
$$;
SET search_path TO public, users, servers, discord, payments, moderation, admin, site;
