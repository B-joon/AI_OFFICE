CREATE TABLE "budget_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"daily_limit_usd" numeric(10, 2) NOT NULL,
	"warning_threshold" integer DEFAULT 80 NOT NULL,
	"block_threshold" integer DEFAULT 100 NOT NULL,
	"allow_over_budget" boolean DEFAULT false NOT NULL,
	"reset_hour" integer DEFAULT 0 NOT NULL,
	"timezone" varchar(50) DEFAULT 'Asia/Seoul' NOT NULL,
	"scope" varchar(10) DEFAULT 'total' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_daily_limit" CHECK ("budget_settings"."daily_limit_usd" > 0),
	CONSTRAINT "chk_warning_threshold" CHECK ("budget_settings"."warning_threshold" >= 1 AND "budget_settings"."warning_threshold" <= 100),
	CONSTRAINT "chk_block_threshold" CHECK ("budget_settings"."block_threshold" >= 1 AND "budget_settings"."block_threshold" <= 100),
	CONSTRAINT "chk_warning_le_block" CHECK ("budget_settings"."warning_threshold" <= "budget_settings"."block_threshold"),
	CONSTRAINT "chk_reset_hour" CHECK ("budget_settings"."reset_hour" >= 0 AND "budget_settings"."reset_hour" <= 23)
);
--> statement-breakpoint
CREATE TABLE "model_pricing" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"model" varchar(100) NOT NULL,
	"provider" varchar(50) NOT NULL,
	"input_cost_per_million" numeric(10, 4) NOT NULL,
	"output_cost_per_million" numeric(10, 4) NOT NULL,
	"is_local" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_pricing_model_unique" UNIQUE("model")
);
--> statement-breakpoint
CREATE TABLE "project_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"filename" varchar(500) NOT NULL,
	"filepath" varchar(1000) NOT NULL,
	"mime_type" varchar(200) NOT NULL,
	"size_bytes" bigint NOT NULL,
	"uploaded_by" varchar(10) DEFAULT 'user' NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" varchar(50) NOT NULL,
	"rpm_limit" integer,
	"tpm_limit" integer,
	"internal_ratio" integer DEFAULT 80 NOT NULL,
	"max_concurrent" integer DEFAULT 3 NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_settings_provider_unique" UNIQUE("provider"),
	CONSTRAINT "chk_internal_ratio" CHECK ("provider_settings"."internal_ratio" >= 1 AND "provider_settings"."internal_ratio" <= 100),
	CONSTRAINT "chk_max_concurrent" CHECK ("provider_settings"."max_concurrent" >= 1)
);
--> statement-breakpoint
ALTER TABLE "project_files" ADD CONSTRAINT "project_files_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_budget_settings_scope" ON "budget_settings" USING btree ("scope");--> statement-breakpoint
CREATE INDEX "idx_files_project" ON "project_files" USING btree ("project_id");