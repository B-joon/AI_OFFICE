CREATE TABLE "agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(100) NOT NULL,
	"role" varchar(50) DEFAULT 'custom' NOT NULL,
	"personality" text,
	"character_config" jsonb,
	"status" varchar(20) DEFAULT 'idle' NOT NULL,
	"team_id" uuid,
	"current_task_id" uuid,
	"llm_model" varchar(100),
	"is_deleting" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(200) NOT NULL,
	"description" text,
	"status" varchar(20) DEFAULT 'planning' NOT NULL,
	"pipeline_step" integer,
	"pipeline_step_status" varchar(20),
	"revision_count" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_pipeline_step" CHECK ("projects"."pipeline_step" >= 1 AND "projects"."pipeline_step" <= 9)
);
--> statement-breakpoint
CREATE TABLE "task_dependencies" (
	"task_id" uuid NOT NULL,
	"depends_on_id" uuid NOT NULL,
	CONSTRAINT "task_dependencies_task_id_depends_on_id_pk" PRIMARY KEY("task_id","depends_on_id"),
	CONSTRAINT "chk_no_self_dep" CHECK ("task_dependencies"."task_id" != "task_dependencies"."depends_on_id")
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"title" varchar(500) NOT NULL,
	"description" text,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"assigned_agent_id" uuid,
	"created_by" varchar(10) DEFAULT 'user' NOT NULL,
	"parent_task_id" uuid,
	"depth" integer DEFAULT 0 NOT NULL,
	"priority" integer DEFAULT 3 NOT NULL,
	"started_at" timestamp with time zone,
	"pipeline_step" integer,
	"complexity" varchar(10) DEFAULT 'simple' NOT NULL,
	"result" jsonb,
	"metadata" jsonb,
	"error_count" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "chk_depth" CHECK ("tasks"."depth" >= 0 AND "tasks"."depth" <= 3),
	CONSTRAINT "chk_priority" CHECK ("tasks"."priority" >= 1 AND "tasks"."priority" <= 4)
);
--> statement-breakpoint
ALTER TABLE "task_dependencies" ADD CONSTRAINT "task_dependencies_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_dependencies" ADD CONSTRAINT "task_dependencies_depends_on_id_tasks_id_fk" FOREIGN KEY ("depends_on_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assigned_agent_id_agents_id_fk" FOREIGN KEY ("assigned_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_parent_task_id_tasks_id_fk" FOREIGN KEY ("parent_task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_agents_team" ON "agents" USING btree ("team_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_agents_secretary_unique" ON "agents" USING btree ("role") WHERE "agents"."role" = 'secretary';--> statement-breakpoint
CREATE INDEX "idx_projects_active" ON "projects" USING btree ("status") WHERE "projects"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_task_deps_depends" ON "task_dependencies" USING btree ("depends_on_id");--> statement-breakpoint
CREATE INDEX "idx_tasks_project" ON "tasks" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_tasks_parent" ON "tasks" USING btree ("parent_task_id");--> statement-breakpoint
CREATE INDEX "idx_tasks_agent" ON "tasks" USING btree ("assigned_agent_id");--> statement-breakpoint
CREATE INDEX "idx_tasks_status" ON "tasks" USING btree ("status") WHERE "tasks"."status" IN ('pending', 'assigned', 'in_progress');--> statement-breakpoint
CREATE INDEX "idx_tasks_priority" ON "tasks" USING btree ("priority","created_at") WHERE "tasks"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "idx_tasks_pipeline" ON "tasks" USING btree ("pipeline_step") WHERE "tasks"."pipeline_step" IS NOT NULL;