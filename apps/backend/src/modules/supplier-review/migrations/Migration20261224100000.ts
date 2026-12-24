import { MedusaError } from '@medusajs/framework/utils'
import { Migration } from '@medusajs/framework/mikro-orm/migrations'

export class Migration20261224100000 extends Migration {
  override async up() {
    // Only the runner-marked disposable C5 database may receive these tables. A session setting cannot satisfy the check: the
    // marker must be a database-level entry (setrole 0) for the connected database, checked before any DDL.
    this.addSql(`do $$ begin
      if current_database() <> 'mq_c5' or not exists (
        select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
        where d.datname = current_database() and s.setrole = 0 and 'merqloom.c5_mapping=enabled' = any(s.setconfig)
      ) then
        raise exception 'Supplier mapping review migration requires the verified disposable proof database';
      end if;
    end $$`)
    this.addSql(`create table "supplier_mapping_review" (
      "id" text primary key,
      "supplier_id" text not null,
      "external_sku" text not null check ("external_sku" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
      "variant_id" text not null,
      "mapping_id" text,
      "status" text not null check ("status" in ('draft', 'approved', 'retired')),
      "origin" text not null check ("origin" in ('review', 'legacy-import')),
      "cost_amount" bigint check ("cost_amount" between 0 and 9007199254740991),
      "cost_currency" text check ("cost_currency" ~ '^[A-Z]{3}$'),
      "cost_updated_at" timestamptz,
      "drafted_by" text not null,
      "approved_by" text,
      "retired_by" text,
      "approved_at" timestamptz,
      "retired_at" timestamptz,
      "retire_reason" text check ("retire_reason" in ('supplier-discontinued', 'wrong-sku', 'replaced', 'merchant-request')),
      "revision" integer not null default 1 check ("revision" between 1 and 2147483647),
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      check (("cost_amount" is null) = ("cost_currency" is null)),
      check ("status" <> 'approved' or ("mapping_id" is not null and "cost_amount" is not null and "approved_by" is not null and "approved_at" is not null)),
      check (("status" = 'retired') = ("retired_at" is not null and "retired_by" is not null and "retire_reason" is not null))
    )`)
    // A variant, and a (supplier, SKU) pair, each have at most one draft or approved row, under any concurrency.
    this.addSql(`create unique index "supplier_mapping_review_variant_active" on "supplier_mapping_review" ("variant_id")
      where "status" in ('draft', 'approved') and "deleted_at" is null`)
    this.addSql(`create unique index "supplier_mapping_review_sku_active" on "supplier_mapping_review" ("supplier_id", "external_sku")
      where "status" in ('draft', 'approved') and "deleted_at" is null`)
    // A base mapping row is referenced by at most one review, ever.
    this.addSql(`create unique index "supplier_mapping_review_mapping_once" on "supplier_mapping_review" ("mapping_id")
      where "mapping_id" is not null and "deleted_at" is null`)
    this.addSql(`create index "supplier_mapping_review_listing" on "supplier_mapping_review" ("supplier_id", "created_at", "id")`)

    this.addSql(`create table "supplier_mapping_request" (
      "id" text primary key,
      "owner_id" text not null,
      "idempotency_key" text not null check ("idempotency_key" ~ '^[A-Za-z0-9_-]{1,128}$'),
      "action" text not null check ("action" in ('draft', 'adopt')),
      "digest" text not null check ("digest" ~ '^[0-9a-f]{64}$'),
      "review_id" text not null references "supplier_mapping_review" ("id"),
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz
    )`)
    this.addSql(`create unique index "supplier_mapping_request_owner_key" on "supplier_mapping_request" ("owner_id", "idempotency_key")`)

    // The audit holds who did what and between which revisions: no cost values, SKUs or request bodies.
    this.addSql(`create table "supplier_mapping_audit" (
      "id" text primary key,
      "review_id" text not null references "supplier_mapping_review" ("id"),
      "actor_id" text not null,
      "action" text not null check ("action" in ('draft', 'adopt', 'cost', 'approve', 'retire')),
      "from_revision" integer,
      "to_revision" integer not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz
    )`)
    this.addSql(`create index "supplier_mapping_audit_review" on "supplier_mapping_audit" ("review_id", "created_at")`)

    // Rows an import skipped under the gate, stored with the run so an idempotent replay returns the same list.
    this.addSql(`create table "supplier_import_skipped" (
      "id" text primary key,
      "run_id" text not null references "supplier_import_run" ("id"),
      "row" integer not null check ("row" between 2 and 102),
      "code" text not null check ("code" in ('UNMAPPED', 'NOT_APPROVED')),
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz
    )`)
    this.addSql(`create unique index "supplier_import_skipped_run_row" on "supplier_import_skipped" ("run_id", "row")`)
  }

  override async down() {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Preserve mapping reviews and their audit when disabling the proof')
  }
}
