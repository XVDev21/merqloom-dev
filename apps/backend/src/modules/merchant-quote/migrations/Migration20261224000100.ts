import { MedusaError } from '@medusajs/framework/utils'
import { Migration } from '@medusajs/framework/mikro-orm/migrations'

export class Migration20261224000100 extends Migration {
  override async up() {
    // Only a runner-marked disposable proof database may receive this table. A session setting cannot satisfy the check:
    // the marker must be a database-level entry (setrole 0) for the connected database, checked before any DDL.
    this.addSql(`do $$ begin
      if current_database() <> 'mq_c2_setup' or not exists (
        select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
        where d.datname = current_database() and s.setrole = 0 and 'merqloom.c3_quote=enabled' = any(s.setconfig)
      ) then
        raise exception 'Quote request migration requires the verified disposable proof database';
      end if;
    end $$`)
    this.addSql(`create table "merchant_quote_request" (
      "id" text primary key,
      "applicant_id" text not null,
      "request_key" uuid not null unique,
      "body_digest" text not null check ("body_digest" ~ '^[0-9a-f]{64}$'),
      "status" text not null check ("status" in ('open', 'contacted', 'closed')),
      "close_reason" text check ("close_reason" in ('quoted', 'declined', 'withdrawn', 'no-response')),
      "business_name" text not null check (char_length("business_name") between 2 and 80),
      "product_summary" text not null check (char_length("product_summary") between 10 and 280),
      "catalog_size" text not null check ("catalog_size" in ('1-10', '11-50', '51-200', 'over-200')),
      "stock_source" text not null check ("stock_source" in ('held', 'supplier', 'both', 'unsure')),
      "launch_window" text not null check ("launch_window" in ('within-1-month', '1-3-months', 'later', 'unsure')),
      "note" text not null default '' check (char_length("note") <= 1000),
      "revision" integer not null default 1 check ("revision" between 1 and 2147483647),
      "contacted_at" timestamptz,
      "closed_at" timestamptz,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      check (("status" = 'closed') = ("close_reason" is not null)),
      check (("status" = 'closed') = ("closed_at" is not null)),
      check ("status" <> 'contacted' or "contacted_at" is not null)
    )`)
    // One active request per applicant, under any concurrency.
    this.addSql(`create unique index "merchant_quote_request_one_active" on "merchant_quote_request" ("applicant_id")
      where "status" in ('open', 'contacted') and "deleted_at" is null`)
    this.addSql(`create index "merchant_quote_request_window" on "merchant_quote_request" ("applicant_id", "created_at")`)
  }

  override async down() {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Preserve quote requests when disabling the proof')
  }
}
