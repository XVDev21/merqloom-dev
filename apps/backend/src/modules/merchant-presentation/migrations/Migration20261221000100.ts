import { MedusaError } from '@medusajs/framework/utils'
import { Migration } from '@medusajs/framework/mikro-orm/migrations'

export class Migration20261221000100 extends Migration {
  override async up() {
    // Only the runner-marked disposable proof database may receive this table. A session setting cannot satisfy
    // the check: both markers must be database-level entries (setrole 0) for the connected database.
    this.addSql(`do $$ begin
      if current_database() <> 'mq_c2_setup' or (
        select count(*) from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
        where d.datname = current_database() and s.setrole = 0
          and s.setconfig @> array['merqloom.c2_setup=enabled', 'merqloom.c2_presentation=enabled']
      ) <> 1 then
        raise exception 'Presentation draft migration requires the verified disposable proof database';
      end if;
    end $$`)
    this.addSql(`create table "merchant_presentation_draft" (
      "id" text primary key,
      "applicant_id" text not null,
      "store_id" text not null,
      "owner_id" text not null,
      "revision" integer not null check ("revision" between 1 and 2147483647),
      "tagline" text not null check (char_length("tagline") <= 120),
      "introduction" text not null check (char_length("introduction") <= 600),
      "preset" text not null check ("preset" = 'sage'),
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      unique ("applicant_id", "store_id", "owner_id")
    )`)
  }

  override async down() {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Preserve presentation drafts when disabling the proof')
  }
}
