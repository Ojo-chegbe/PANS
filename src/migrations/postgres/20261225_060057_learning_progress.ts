import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "learning_state" (
    "id" serial PRIMARY KEY NOT NULL,
    "owner_id" integer,
    "key" varchar NOT NULL,
    "course_id" integer NOT NULL,
    "preview" boolean DEFAULT false NOT NULL,
    "snapshot" jsonb NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "assessment_attempts" (
    "id" serial PRIMARY KEY NOT NULL,
    "owner_id" integer,
    "key" varchar NOT NULL,
    "course_id" integer NOT NULL,
    "preview" boolean DEFAULT false NOT NULL,
    "week" numeric NOT NULL,
    "score" numeric NOT NULL,
    "total" numeric NOT NULL,
    "answers" jsonb NOT NULL,
    "imported" boolean DEFAULT false,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "learning_state" ADD CONSTRAINT "learning_state_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "learning_state" ADD CONSTRAINT "learning_state_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "assessment_attempts" ADD CONSTRAINT "assessment_attempts_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "assessment_attempts" ADD CONSTRAINT "assessment_attempts_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "learning_state_owner_idx" ON "learning_state" USING btree ("owner_id");
  CREATE UNIQUE INDEX "learning_state_key_idx" ON "learning_state" USING btree ("key");
  CREATE INDEX "learning_state_course_idx" ON "learning_state" USING btree ("course_id");
  CREATE INDEX "learning_state_preview_idx" ON "learning_state" USING btree ("preview");
  CREATE INDEX "learning_state_updated_at_idx" ON "learning_state" USING btree ("updated_at");
  CREATE INDEX "learning_state_created_at_idx" ON "learning_state" USING btree ("created_at");
  CREATE INDEX "assessment_attempts_owner_idx" ON "assessment_attempts" USING btree ("owner_id");
  CREATE UNIQUE INDEX "assessment_attempts_key_idx" ON "assessment_attempts" USING btree ("key");
  CREATE INDEX "assessment_attempts_course_idx" ON "assessment_attempts" USING btree ("course_id");
  CREATE INDEX "assessment_attempts_preview_idx" ON "assessment_attempts" USING btree ("preview");
  CREATE INDEX "assessment_attempts_updated_at_idx" ON "assessment_attempts" USING btree ("updated_at");
  CREATE INDEX "assessment_attempts_created_at_idx" ON "assessment_attempts" USING btree ("created_at");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "learning_state" CASCADE;
  DROP TABLE "assessment_attempts" CASCADE;`)
}
