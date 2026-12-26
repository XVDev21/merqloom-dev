import { MedusaError } from '@medusajs/framework/utils'
import { Migration } from '@medusajs/framework/mikro-orm/migrations'

export class Migration20261226000100 extends Migration {
  override async up() {
    // Only a runner-marked disposable proof database may receive this table. A session setting cannot satisfy the check:
    // the marker must be a database-level entry (setrole 0) for the connected database, checked before any DDL.
    this.addSql(`do $$ begin
      if current_database() <> 'mq_dxp' or not exists (
        select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
        where d.datname = current_database() and s.setrole = 0 and 'merqloom.dxp_supplier=enabled' = any(s.setconfig)
      ) then
        raise exception 'Supplier application migration requires the verified disposable proof database';
      end if;
    end $$`)
    this.addSql(`create table "supplier_application" (
      "id" text primary key,
      "request_key" uuid not null unique,
      "body_digest" text not null check ("body_digest" ~ '^[0-9a-f]{64}$'),
      "status" text not null check ("status" in ('received', 'contacted', 'accepted', 'declined')),
      "business_name" text not null check (char_length("business_name") between 2 and 80),
      "contact_name" text not null check (char_length("contact_name") between 2 and 80),
      "contact_email" text not null check (char_length("contact_email") <= 254),
      "country" text not null check (char_length("country") between 2 and 56),
      "categories" text not null check (char_length("categories") between 2 and 200),
      "fulfilment" text not null check (char_length("fulfilment") between 10 and 280),
      "message" text not null default '' check (char_length("message") <= 1000),
      "revision" integer not null default 1 check ("revision" >= 1),
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz
    )`)
    this.addSql(`create index "supplier_application_created" on "supplier_application" ("created_at")`)
  }

  override async down() {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Preserve supplier applications when disabling the proof')
  }
}
