import { MedusaError } from '@medusajs/framework/utils'
import { Migration } from '@medusajs/framework/mikro-orm/migrations'

export class Migration20261222000100 extends Migration {
  override async up() {
    // Only the runner-marked disposable proof database may receive these tables. A session setting cannot satisfy the
    // check: all three markers must be database-level entries (setrole 0) for the connected database, before any DDL.
    this.addSql(`do $$ begin
      if current_database() <> 'mq_c2_setup' or (
        select count(*) from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
        where d.datname = current_database() and s.setrole = 0
          and s.setconfig @> array['merqloom.c2_setup=enabled', 'merqloom.c2_presentation=enabled', 'merqloom.c2_publication=enabled']
      ) <> 1 then
        raise exception 'Publication migration requires the verified disposable proof database';
      end if;
    end $$`)
    // One pointer per assignment generation (the trusted triple plus assigned_at at database precision).
    this.addSql(`create table "merchant_publication_pointer" (
      "id" text primary key,
      "applicant_id" text not null,
      "store_id" text not null,
      "owner_id" text not null,
      "assigned_at" timestamptz not null,
      "live_number" integer check ("live_number" between 1 and 2147483647),
      "revision" integer not null default 0,
      "withdrawn_at" timestamptz,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      check ("revision" = coalesce("live_number", 0)),
      unique ("applicant_id", "store_id", "owner_id", "assigned_at")
    )`)
    // Immutable snapshots. The committed request (requestId plus canonical fields) is the receipt; no separate ledger.
    this.addSql(`create table "merchant_publication_snapshot" (
      "id" text primary key,
      "applicant_id" text not null,
      "store_id" text not null,
      "owner_id" text not null,
      "assigned_at" timestamptz not null,
      "number" integer not null check ("number" between 1 and 2147483647),
      "request_id" uuid not null,
      "action" text not null check ("action" in ('publish', 'restore')),
      "restored_from" integer check ("restored_from" >= 1 and "restored_from" < "number"),
      "name" text not null check (char_length("name") between 1 and 80),
      "tagline" text not null check (char_length("tagline") <= 120),
      "introduction" text not null check (char_length("introduction") <= 600),
      "preset" text not null check ("preset" = 'sage'),
      "name_revision" integer check ("name_revision" >= 0),
      "draft_revision" integer check ("draft_revision" >= 0),
      "live_revision" integer not null,
      "published_at" timestamptz not null default now(),
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      check ("live_revision" = "number" - 1),
      check (("action" = 'publish') = ("restored_from" is null)),
      check (("action" = 'publish') = ("name_revision" is not null and "draft_revision" is not null)),
      unique ("applicant_id", "store_id", "owner_id", "assigned_at", "number"),
      unique ("applicant_id", "store_id", "owner_id", "assigned_at", "request_id")
    )`)
    this.addSql(`create function "merchant_publication_snapshot_immutable"() returns trigger language plpgsql as $$
      begin raise exception 'Publication snapshots are immutable'; end $$`)
    this.addSql(`create trigger "merchant_publication_snapshot_immutable" before update or delete on "merchant_publication_snapshot"
      for each row execute function "merchant_publication_snapshot_immutable"()`)
    this.addSql(`create trigger "merchant_publication_snapshot_no_truncate" before truncate on "merchant_publication_snapshot"
      for each statement execute function "merchant_publication_snapshot_immutable"()`)
  }

  override async down() {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Preserve publication history when disabling the proof')
  }
}
