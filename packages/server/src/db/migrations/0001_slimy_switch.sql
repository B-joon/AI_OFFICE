CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"agent_id" uuid,
	"sender_type" varchar(10) NOT NULL,
	"channel" varchar(10) DEFAULT 'general' NOT NULL,
	"target_agent_id" uuid,
	"content" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"skill_type" varchar(50) NOT NULL,
	"level" varchar(20) DEFAULT 'beginner' NOT NULL,
	"proficiency" integer DEFAULT 0 NOT NULL,
	"total_tasks" integer DEFAULT 0 NOT NULL,
	"approved_tasks" integer DEFAULT 0 NOT NULL,
	"rejected_tasks" integer DEFAULT 0 NOT NULL,
	"level_up_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_proficiency" CHECK ("skills"."proficiency" >= 0 AND "skills"."proficiency" <= 100)
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(200) NOT NULL,
	"project_id" uuid NOT NULL,
	"lead_agent_id" uuid,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"meeting_schedule" jsonb,
	"succession_depth" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_succession_depth" CHECK ("teams"."succession_depth" >= 0 AND "teams"."succession_depth" <= 3)
);
--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_target_agent_id_agents_id_fk" FOREIGN KEY ("target_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skills" ADD CONSTRAINT "skills_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_lead_agent_id_agents_id_fk" FOREIGN KEY ("lead_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_chat_project" ON "chat_messages" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_chat_direct" ON "chat_messages" USING btree ("project_id","target_agent_id","created_at") WHERE "chat_messages"."channel" = 'direct';--> statement-breakpoint
CREATE UNIQUE INDEX "idx_skills_agent_skill_type" ON "skills" USING btree ("agent_id","skill_type");--> statement-breakpoint
CREATE INDEX "idx_skills_agent_id" ON "skills" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "idx_teams_project_id" ON "teams" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_teams_lead_agent_id" ON "teams" USING btree ("lead_agent_id");--> statement-breakpoint
CREATE INDEX "idx_chat_search" ON "chat_messages" USING gin ("content" gin_trgm_ops);