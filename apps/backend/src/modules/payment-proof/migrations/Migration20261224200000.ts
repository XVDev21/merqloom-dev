import { MedusaError } from '@medusajs/framework/utils'
import { Migration } from '@medusajs/framework/mikro-orm/migrations'

export class Migration20261224200000 extends Migration {
  override async up() {
    // Only the runner-marked disposable C4 database may receive these tables. The marker must be a database-level entry
    // (setrole 0) for the connected database, checked before any DDL.
    this.addSql(`do $$ begin
      if current_database() <> 'mq_c4' or not exists (
        select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
        where d.datname = current_database() and s.setrole = 0 and 'merqloom.c4_payment=enabled' = any(s.setconfig)
      ) then
        raise exception 'Payment proof migration requires the verified disposable proof database';
      end if;
    end $$`)
    // The event id is the primary key, so an id is claimed once (after the signature passes, A3).
    this.addSql(`create table "payment_proof_event" (
      "id" text primary key check (length("id") between 1 and 128),
      "session_id" text not null,
      "type" text not null check ("type" in ('payment.authorized', 'payment.captured', 'payment.failed')),
      "digest" text not null check ("digest" ~ '^[0-9a-f]{64}$'),
      "decision" text not null check ("decision" in ('accepted', 'refused')),
      "code" text check ("code" in ('UNKNOWN_SESSION', 'AMOUNT_MISMATCH', 'CURRENCY_MISMATCH', 'INVALID_TRANSITION', 'IDEMPOTENCY_CONFLICT')),
      "amount" text not null,
      "currency" text not null,
      "deliveries" integer not null default 1 check ("deliveries" >= 1),
      "first_received_at" timestamptz not null default now(),
      "last_received_at" timestamptz not null default now(),
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      check (("decision" = 'refused') = ("code" is not null))
    )`)
    this.addSql(`create index "payment_proof_event_session" on "payment_proof_event" ("session_id", "decision", "type")`)
    this.addSql(`create table "payment_proof_refusal" (
      "id" text primary key,
      "code" text not null check ("code" in ('BAD_SIGNATURE', 'STALE_SIGNATURE', 'IDEMPOTENCY_CONFLICT')),
      "received_at" timestamptz not null default now(),
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz
    )`)
  }

  override async down() {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Preserve the payment proof ledger when disabling the proof')
  }
}
