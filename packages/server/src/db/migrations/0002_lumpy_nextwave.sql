CREATE TABLE "daily_usage_summary" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date" date NOT NULL,
	"agent_id" uuid,
	"model" varchar(100) NOT NULL,
	"provider" varchar(50) NOT NULL,
	"scope" varchar(10) DEFAULT 'runtime' NOT NULL,
	"total_calls" integer DEFAULT 0 NOT NULL,
	"tokens_input" bigint DEFAULT 0 NOT NULL,
	"tokens_output" bigint DEFAULT 0 NOT NULL,
	"cost_usd" numeric(10, 4) DEFAULT '0' NOT NULL,
	"avg_latency_ms" integer,
	"error_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "llm_call_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid,
	"task_id" uuid,
	"model" varchar(100) NOT NULL,
	"provider" varchar(50) NOT NULL,
	"scope" varchar(10) DEFAULT 'runtime' NOT NULL,
	"tokens_input" integer,
	"tokens_output" integer,
	"cost_usd" numeric(10, 6),
	"latency_ms" integer,
	"status_code" integer,
	"prompt" text,
	"response" text,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meeting_participants" (
	"meeting_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	CONSTRAINT "meeting_participants_meeting_id_agent_id_pk" PRIMARY KEY("meeting_id","agent_id")
);
--> statement-breakpoint
CREATE TABLE "meeting_transcripts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"agent_id" uuid,
	"round" integer NOT NULL,
	"content" text NOT NULL,
	"reply_to" uuid,
	"utterance_type" varchar(20) NOT NULL,
	"token_count" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_round" CHECK ("meeting_transcripts"."round" >= 1)
);
--> statement-breakpoint
CREATE TABLE "meetings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" varchar(20) NOT NULL,
	"project_id" uuid NOT NULL,
	"team_id" uuid,
	"facilitator_id" uuid,
	"room_id" varchar(20),
	"agenda" text,
	"status" varchar(20) DEFAULT 'scheduled' NOT NULL,
	"scheduled_at" timestamp with time zone,
	"max_rounds" integer DEFAULT 4 NOT NULL,
	"actual_rounds" integer DEFAULT 0 NOT NULL,
	"summary" text,
	"summary_model" varchar(100),
	"decisions" jsonb,
	"action_items" jsonb,
	"token_usage" jsonb,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_max_rounds" CHECK ("meetings"."max_rounds" >= 1)
);
--> statement-breakpoint
CREATE TABLE "task_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"event_type" varchar(30) NOT NULL,
	"agent_id" uuid,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "daily_usage_summary" ADD CONSTRAINT "daily_usage_summary_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "llm_call_logs" ADD CONSTRAINT "llm_call_logs_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "llm_call_logs" ADD CONSTRAINT "llm_call_logs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_participants" ADD CONSTRAINT "meeting_participants_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_participants" ADD CONSTRAINT "meeting_participants_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_transcripts" ADD CONSTRAINT "meeting_transcripts_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_transcripts" ADD CONSTRAINT "meeting_transcripts_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_transcripts" ADD CONSTRAINT "meeting_transcripts_reply_to_meeting_transcripts_id_fk" FOREIGN KEY ("reply_to") REFERENCES "public"."meeting_transcripts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_facilitator_id_agents_id_fk" FOREIGN KEY ("facilitator_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_daily_usage_agent" ON "daily_usage_summary" USING btree ("date","agent_id","model","provider","scope") WHERE "daily_usage_summary"."agent_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_daily_usage_total" ON "daily_usage_summary" USING btree ("date","model","provider","scope") WHERE "daily_usage_summary"."agent_id" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_llm_logs_created" ON "llm_call_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_llm_logs_agent" ON "llm_call_logs" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "idx_llm_logs_task" ON "llm_call_logs" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "idx_transcript_meeting" ON "meeting_transcripts" USING btree ("meeting_id","round");--> statement-breakpoint
CREATE INDEX "idx_meetings_project" ON "meetings" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_meetings_room" ON "meetings" USING btree ("room_id") WHERE "meetings"."status" IN ('scheduled', 'in_progress');--> statement-breakpoint
CREATE INDEX "idx_meetings_team" ON "meetings" USING btree ("team_id") WHERE "meetings"."team_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_task_events" ON "task_events" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_task_events_agent" ON "task_events" USING btree ("agent_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_task_events_type" ON "task_events" USING btree ("event_type","created_at");